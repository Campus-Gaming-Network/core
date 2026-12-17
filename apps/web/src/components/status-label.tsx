import type { ReactNode } from "react";

const lifecycleTones: Record<string, Tone> = {
  upcoming: "info",
  happening_now: "success",
  full: "strong",
  ended: "neutral",
};

type Tone =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "strong"
  | "mint"
  | "admin";

/**
 * A pale color for a fact tag that sorts things by kind (an event's type). It
 * stays a fact: sentence case on a pale pill, from the same quiet palette as
 * school monograms, with no red or green.
 */
export type TagTint =
  | "blue"
  | "teal"
  | "slate"
  | "plum"
  | "rose"
  | "indigo"
  | "brown";

/**
 * A short tag. Without `status` or `tone` it is the gray pill for plain facts
 * (event type, audience, a game). `status` picks the badge for an event
 * lifecycle (`upcoming`, `happening_now`, `full`, or `ended`) and `tone` picks
 * one directly: a badge is small capitals on a filled pill. `mint` is only for
 * the viewer's own connection (Going), `strong` is navy (Full), and `admin`
 * is the brand's blue-to-teal gradient, kept for a site
 * administrator. `tint` colors a fact without making it a badge.
 * The words always carry the meaning, so nothing rests on color alone. Styles
 * live under "Tags" in styles.css.
 */
export function StatusLabel({
  children,
  status,
  tint,
  tone,
}: {
  children: ReactNode;
  status?: string;
  tint?: TagTint;
  tone?: Tone;
}) {
  const resolved = tone ?? (status ? lifecycleTones[status] : undefined);
  const modifier =
    resolved && resolved !== "neutral"
      ? `tag--${resolved}`
      : tint
        ? `tag--tint-${tint}`
        : undefined;
  return (
    <span className={modifier ? `tag ${modifier}` : "tag"}>{children}</span>
  );
}
