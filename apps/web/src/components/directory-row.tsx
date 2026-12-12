import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { StatusLabel } from "./status-label";

export const directoryRowClassName = "list-item directory-row";

/**
 * The inside of one directory row, shared by the event, team, school, and
 * club lists: an identity tile, an optional picture (an event's game cover),
 * the name with its status badges, a time line, a muted host or location
 * line, a line of tags and counts, and an arrow. On a phone-width list the
 * picture and arrow drop out. The caller wraps it in a router link with
 * `directoryRowClassName`, so the whole row is a single link named by its
 * text. Styles live in components.css.
 */
export function DirectoryRow({
  counts,
  detail,
  facts,
  identity,
  media,
  meta,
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
  name: string;
  /** Status badges, shown beside the name. */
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
          <strong className="directory-row__name">{name}</strong>
          {status}
        </span>
        {detail ? (
          <small className="directory-row__detail">{detail}</small>
        ) : null}
        {metaLine ? (
          <small className="directory-row__meta">{metaLine}</small>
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
