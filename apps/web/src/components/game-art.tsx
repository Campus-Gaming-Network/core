import { Gamepad2 } from "lucide-react";
import { useImageFailure } from "./use-image-failure";

/**
 * A game's portrait cover at a fixed 3:4 size, or, when there is none or it
 * fails to load, the one placeholder every game picture on the site uses: a
 * tinted tile with a controller. The cover sits on the same tint, so a cover
 * still loading, or one that failed before hydration, never shows as a bare
 * grey square. `label` names the games for a screen reader where the
 * surrounding text does not; without it the picture is decoration.
 */
export function GameArt({
  className,
  coverURL,
  height,
  iconSize,
  label = "",
  width,
}: {
  className: string;
  coverURL?: string;
  height: number;
  iconSize: number;
  label?: string;
  width: number;
}) {
  const { failed, onError, ref } = useImageFailure(coverURL);
  if (coverURL && !failed) {
    return (
      <img
        alt={label}
        className={`${className} game-art`}
        decoding="async"
        height={height}
        loading="lazy"
        onError={onError}
        ref={ref}
        src={coverURL}
        width={width}
      />
    );
  }
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label || undefined}
      className={`${className} game-art game-art--fallback`}
      role={label ? "img" : undefined}
    >
      <Gamepad2 aria-hidden="true" size={iconSize} strokeWidth={1.75} />
    </span>
  );
}
