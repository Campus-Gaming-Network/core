import { GameArt } from "../../components/game-art";

/**
 * A small portrait cover for a picker row, or the game placeholder. It is
 * decoration: the row's text names the game.
 */
export function GameTile({ coverURL }: { coverURL?: string }) {
  return (
    <GameArt
      className="game-tile"
      coverURL={coverURL}
      height={48}
      iconSize={16}
      width={36}
    />
  );
}
