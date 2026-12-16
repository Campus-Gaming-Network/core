import * as z from "zod";
import { type ApiClient } from "../../server/api.server.js";
import { apiErrorReporter } from "../../server/api-error-reporter.server.js";
import { listedGameDtoSchema } from "../profile-games/contracts.js";

const catalogResponseSchema = z.object({
  games: z.array(listedGameDtoSchema),
});

const preferredSlugs = ["rocket-league", "minecraft", "fortnite"];

export type HeroGame = { slug: string; coverURL: string };

/**
 * The three games on the signed-out home page's hero: the preferred games
 * that have a stored cover, then other covered games by name. A game the
 * catalog lacks, or one without a cover, is left out, so the hero never shows
 * a broken image; with no covers at all it shows none.
 */
export async function heroGamesOperation({
  api,
  reportError = defaultErrorReporter,
}: {
  api: ApiClient;
  reportError?: (error: unknown) => void;
}): Promise<HeroGame[]> {
  try {
    const { data } = await api({
      path: "/games",
      responseSchema: catalogResponseSchema,
    });
    const covered = data.games.filter((game) => game.cover_url);
    const preferred = preferredSlugs.flatMap((slug) =>
      covered.filter((game) => game.slug === slug),
    );
    const others = covered.filter(
      (game) => !preferredSlugs.includes(game.slug),
    );
    return [...preferred, ...others].slice(0, 3).map((game) => ({
      slug: game.slug,
      coverURL: `/api/games/${encodeURIComponent(game.slug)}/cover`,
    }));
  } catch (error) {
    reportError(error);
    return [];
  }
}

const defaultErrorReporter = apiErrorReporter("Home hero games");
