import { GameArt } from "../../components/game-art";

/**
 * The picture on an event row: the first game's cover or the game
 * placeholder. The row lists no game names, so this picture names the
 * event's games for screen readers. An event with no games gets a decorative
 * tile. A row that already names its games as tags (a team row) passes
 * `decorative`, so screen readers do not hear the names twice.
 */
export function EventGameThumb({
  decorative = false,
  games,
}: {
  decorative?: boolean;
  games: ReadonlyArray<{ has_cover?: boolean; slug?: string; name?: string }>;
}) {
  const game = games[0];
  const names = decorative
    ? ""
    : games
        .map((each) => each.name)
        .filter(Boolean)
        .join(", ");
  return (
    <GameArt
      className="event-game-thumb"
      coverURL={
        game?.slug && game.has_cover
          ? `/api/games/${encodeURIComponent(game.slug)}/cover`
          : undefined
      }
      height={64}
      iconSize={20}
      label={names}
      width={48}
    />
  );
}
