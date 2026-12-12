import type { ReactNode } from "react";
import { GameCoverImage } from "./game-cover-image";
import { SchoolLogo } from "./school-logo";

/**
 * The header of an event, school, club, or team page: a white band that opens
 * with the page's `breadcrumbs`, then the page's picture, its own heading and supporting lines (`children`, which
 * hold the one `h1`), and the page's actions at the right. The picture is a
 * game's portrait cover at its own 3:4 size when there is one (an event),
 * else the identity tile: a school logo, an initial, or a custom tile on the
 * school's tone. A cover that fails to load gives way to the tile. The
 * heading lives here and nowhere else on the page, so nothing is said twice.
 * Styles live in components.css.
 */
export function DetailHero({
  actions,
  breadcrumbs,
  children,
  coverURL,
  initial,
  logoURL,
  tile,
  tone,
}: {
  actions?: ReactNode;
  breadcrumbs?: ReactNode;
  children: ReactNode;
  /** A game's portrait cover, shown in place of the identity tile. */
  coverURL?: string;
  initial?: string;
  logoURL?: string;
  tile?: ReactNode;
  tone?: number;
}) {
  const identity = (
    <span
      aria-hidden="true"
      className="detail-hero__tile"
      data-school-tone={tone}
    >
      {tile ?? initial?.trim().charAt(0).toUpperCase()}
      {logoURL ? <SchoolLogo eager logoURL={logoURL} size={88} /> : null}
    </span>
  );
  return (
    <header className="detail-hero">
      {breadcrumbs}
      <div className="detail-hero__row">
        {coverURL ? (
          <GameCoverImage
            className="detail-hero__cover"
            fallback={identity}
            url={coverURL}
          />
        ) : (
          identity
        )}
        <div className="detail-hero__body">{children}</div>
        {actions ? <div className="detail-hero__actions">{actions}</div> : null}
      </div>
    </header>
  );
}
