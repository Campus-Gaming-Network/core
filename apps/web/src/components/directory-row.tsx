import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { StatusLabel } from "./status-label";

export const directoryRowClassName = "list-item directory-row";

/**
 * The accessible name and description for a row's link, given the `labelID`
 * passed to its DirectoryRow: the name alone, then the time and host lines
 * that are present.
 */
export function directoryRowLinkLabels(
  labelID: string,
  { detail, meta }: { detail?: string; meta: (string | undefined)[] },
): { "aria-labelledby": string; "aria-describedby"?: string } {
  const described = [
    detail ? `${labelID}-detail` : "",
    meta.some(Boolean) ? `${labelID}-meta` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    "aria-labelledby": `${labelID}-name`,
    ...(described ? { "aria-describedby": described } : {}),
  };
}

/**
 * The inside of one directory row, shared by the event, team, school, and
 * club lists: an identity tile, an optional picture (an event's game cover),
 * the name with its status badges, a time line, a muted host or location
 * line, a line of tags and counts, and an arrow. On a phone-width list the
 * picture and arrow drop out. The caller wraps it in a router link with
 * `directoryRowClassName`, so the whole row is a single link, named by its
 * text unless the caller names it by the title (`directoryRowLinkLabels`).
 * Styles live in components.css.
 */
export function DirectoryRow({
  counts,
  detail,
  facts,
  identity,
  media,
  meta,
  labelID,
  name,
  status,
  tags = [],
}: {
  counts?: ReactNode;
  detail?: string;
  facts?: ReactNode;
  identity: ReactNode;
  /** A decorative picture after the identity tile, hidden on phones. */
  media?: ReactNode;
  /** Host or school, then location; empty parts are left out. */
  meta: (string | undefined)[];
  /**
   * Prefixes ids for the row's name (`-name`), time line (`-detail`), and
   * host line (`-meta`), so the wrapping link can be named by the name alone
   * and described by the rest (`directoryRowLinkLabels`).
   */
  labelID?: string;
  name: string;
  status?: ReactNode;
  /** Plain facts as neutral tags; a repeated label shows once. */
  tags?: string[];
}) {
  const metaLine = meta.filter(Boolean).join(" · ");

  return (
    <>
      <span className="directory-row__identity">{identity}</span>
      {media ? <span className="directory-row__media">{media}</span> : null}
      <span className="directory-row__copy">
        <span className="directory-row__title">
          <strong
            className="directory-row__name"
            id={labelID ? `${labelID}-name` : undefined}
          >
            {name}
          </strong>
          {status}
        </span>
        {detail ? (
          <small
            className="directory-row__detail"
            id={labelID ? `${labelID}-detail` : undefined}
          >
            {detail}
          </small>
        ) : null}
        {metaLine ? (
          <small
            className="directory-row__meta"
            id={labelID ? `${labelID}-meta` : undefined}
          >
            {metaLine}
          </small>
        ) : null}
        {facts || tags.length > 0 || counts ? (
          <span className="directory-row__tags">
            {facts}
            {[...new Set(tags)].map((tag) => (
              <StatusLabel key={tag}>{tag}</StatusLabel>
            ))}
            {counts ? (
              <span className="directory-row__counts">{counts}</span>
            ) : null}
          </span>
        ) : null}
      </span>
      <ChevronRight
        aria-hidden="true"
        className="directory-row__arrow"
        size={20}
        strokeWidth={2}
      />
    </>
  );
}
