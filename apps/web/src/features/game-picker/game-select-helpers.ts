import type { GameSearchMatch } from "./contracts.js";
import { gameMatchCoverURL, maximumPickedGames } from "./picker-helpers.js";

export type CatalogGame = { id: string; name: string; coverURL?: string };

export type ChosenGame =
  | { kind: "catalog"; game: CatalogGame }
  | { kind: "igdb"; match: GameSearchMatch };

/**
 * Catalog games for the game field, from the catalog list (`cover_url` set
 * when the site serves a cover) or an event's games (`has_cover`). The cover
 * is always requested from this site's own route.
 */
export function catalogGamesFromSummaries(
  games: ReadonlyArray<{
    id: string;
    name: string;
    slug: string;
    cover_url?: string;
    has_cover?: boolean;
  }>,
): CatalogGame[] {
  return games.map((game) => ({
    id: game.id,
    name: game.name,
    ...(game.cover_url || game.has_cover
      ? { coverURL: `/api/games/${encodeURIComponent(game.slug)}/cover` }
      : {}),
  }));
}

/**
 * The games to offer for a query, catalog games first and each game once. An
 * IGDB result the catalog already holds is offered as that catalog game, so
 * it is submitted by its catalog id and cannot be chosen twice.
 */
export function gameOptions({
  catalog,
  igdb,
  excludeIDs = [],
}: {
  catalog: readonly CatalogGame[];
  igdb: readonly GameSearchMatch[];
  excludeIDs?: readonly string[];
}): ChosenGame[] {
  const held = igdb.flatMap((match): CatalogGame[] => {
    if (!match.game_id) return [];
    const coverURL = gameMatchCoverURL(match);
    return [
      {
        id: match.game_id,
        name: match.name,
        ...(coverURL ? { coverURL } : {}),
      },
    ];
  });
  const catalogGames = mergeGames(catalog, held).filter(
    (game) => !excludeIDs.includes(game.id),
  );
  return [
    ...catalogGames.map((game) => ({ kind: "catalog" as const, game })),
    ...igdb
      .filter((match) => !match.game_id)
      .map((match) => ({ kind: "igdb" as const, match })),
  ];
}

/**
 * Two lists of games as one, each game once. A no-JavaScript control lists
 * the chosen games first this way: saving replaces the whole list, so a
 * chosen game it left out would be removed.
 */
export function mergeGames<Game extends { id: string }>(
  first: readonly Game[],
  second: readonly Game[],
): Game[] {
  const byID = new Map<string, Game>();
  for (const game of [...first, ...second]) {
    if (!byID.has(game.id)) byID.set(game.id, game);
  }
  return [...byID.values()];
}

export function gameKey(game: ChosenGame): string {
  return game.kind === "catalog"
    ? `catalog-${game.game.id}`
    : `igdb-${game.match.igdb_id}`;
}

export function chosenGameName(game: ChosenGame): string {
  return game.kind === "catalog" ? game.game.name : game.match.name;
}

/**
 * The hidden field a chosen game is submitted in: a catalog game by its
 * catalog id in `game_ids`, an IGDB game by its IGDB id in `igdb_game_ids`.
 */
export function chosenGameFields(game: ChosenGame): {
  name: "game_ids" | "igdb_game_ids";
  value: string;
} {
  return game.kind === "catalog"
    ? { name: "game_ids", value: game.game.id }
    : { name: "igdb_game_ids", value: String(game.match.igdb_id) };
}

export type GameSearchState = "idle" | "loading" | "done" | "error" | "limited";

/**
 * What the game field announces. `catalogOnly` fields have no IGDB search and
 * no field to type a missing game's name in.
 */
export function gameSelectMessage({
  query,
  catalogState,
  catalogCount,
  igdbState,
  igdbCount,
  igdbChosen,
  catalogOnly = false,
}: {
  query: string;
  catalogState: GameSearchState;
  catalogCount: number;
  igdbState: GameSearchState;
  igdbCount: number;
  igdbChosen: number;
  catalogOnly?: boolean;
}): string {
  if (igdbChosen >= maximumPickedGames)
    return `You have added ${maximumPickedGames} games new to CGN, the most for one save. Games already on CGN can still be added.`;
  // The placeholder asks for a game; the field says nothing more until a
  // search runs.
  if (!query) return "";
  const total = catalogCount + igdbCount;
  if (catalogState === "loading") return "Searching…";
  if (catalogState === "error" && total === 0 && igdbState !== "loading")
    return catalogOnly
      ? "We can't search for games right now. Please try again later."
      : "We can't search for games right now; type the game's name below instead.";
  if (igdbState === "loading")
    return `${catalogCount} on CGN. Searching for more…`;
  if (igdbState === "error")
    return `${catalogCount} on CGN. We can't search for more games right now; type the game's name below instead.`;
  if (igdbState === "limited")
    return `${catalogCount} on CGN. Too many searches. Please try again later.`;
  if (total === 0) {
    if (catalogOnly) return `No games match “${query}”.`;
    // One letter searches only CGN, so more may match once IGDB is searched.
    if (query.length < 2) return "Keep typing to search for more games.";
    return `No games match “${query}”. Type the game's name below instead.`;
  }
  return `${total} game${total === 1 ? "" : "s"} found.`;
}
