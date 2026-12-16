import { GameArt } from "../../components/game-art";

export function EventGameCover({
  hasCover,
  slug,
}: {
  hasCover: boolean;
  slug: string;
}) {
  return (
    <GameArt
      className="event-game-cover"
      coverURL={
        hasCover ? `/api/games/${encodeURIComponent(slug)}/cover` : undefined
      }
      height={64}
      iconSize={18}
      width={48}
    />
  );
}
