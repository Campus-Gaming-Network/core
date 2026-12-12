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
 * A short tag. Without `status` or `tone` it is the gray pill for plain facts
 * (event type, audience, a game). `status` picks the badge for an event
 * lifecycle (`upcoming`, `happening_now`, `full`, or `ended`) and `tone` picks
 * one directly: a badge is small capitals on a filled pill. `mint` is only for
 * the viewer's own connection (Going), `strong` is navy (Full), and `admin`
 * marks a site administrator. The words always carry the meaning, so nothing
 * rests on color alone. Styles live under "Tags" in styles.css.
 */
export function StatusLabel({
  children,
  status,
  tone,
}: {
  children: ReactNode;
  status?: string;
  tone?: Tone;
}) {
  const resolved = tone ?? (status ? lifecycleTones[status] : undefined);
  return (
    <span
      className={
        resolved && resolved !== "neutral" ? `tag tag--${resolved}` : "tag"
      }
    >
      {children}
    </span>
  );
}
