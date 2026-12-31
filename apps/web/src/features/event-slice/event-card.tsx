import { Link } from "@tanstack/react-router";
import { StatusLabel } from "../../components/status-label";
import { CalendarDate } from "../../components/calendar-date";
import { useDisplayTimeZone } from "../../components/display-time-zone";
import { schoolTone } from "../../components/school-identity";
import { useId } from "react";
import {
  DirectoryRow,
  directoryRowClassName,
  directoryRowLinkLabels,
} from "../../components/directory-row";
import { EventCounts } from "../../components/event-counts";
import type { EventBrowseItemDTO } from "./contracts.js";
import { EntryStatusLabel } from "./entry-status-label";
import { EventFacts } from "./event-facts";
import { EventGameThumb } from "./event-game-thumb";
import {
  eventLifecycleLabel,
  eventPlace,
  eventStartTime,
} from "./presentation";

/**
 * One public event in a list, linking to its page. The first game's cover
 * stands for the games, so the row lists no game names. `showHost` is off on
 * the host school's own page, where every event's host is that school.
 */
export function EventCard({
  event,
  showHost = true,
  showTeam = true,
}: {
  event: EventBrowseItemDTO;
  showHost?: boolean;
  /** Off on the hosting team or club page, where the host goes without saying. */
  showTeam?: boolean;
}) {
  const timezone = useDisplayTimeZone(event.timezone);
  const labelID = useId();
  const detail = eventStartTime({ ...event, timezone });
  // A hosting team leads, even on its school's own page.
  const meta = [
    showTeam ? (event.host_team ?? event.host_club)?.name : undefined,
    showHost ? event.host_school.name : undefined,
    eventPlace(event),
  ];
  return (
    <Link
      className={directoryRowClassName}
      to="/events/$slug"
      params={{ slug: event.slug }}
      {...directoryRowLinkLabels(labelID, { detail, meta })}
    >
      <DirectoryRow
        counts={<EventCounts event={event} />}
        detail={detail}
        labelID={labelID}
        identity={
          <CalendarDate
            inProgress={event.lifecycle === "happening_now"}
            relativeDay
            startsAt={event.starts_at}
            timezone={event.timezone}
            tone={schoolTone(event.host_school.slug)}
          />
        }
        media={<EventGameThumb games={event.games} />}
        meta={meta}
        name={event.title}
        status={
          <>
            {/* Upcoming and happening now show on the calendar tile. */}
            {event.lifecycle === "full" || event.lifecycle === "ended" ? (
              <StatusLabel status={event.lifecycle}>
                {eventLifecycleLabel(event.lifecycle)}
              </StatusLabel>
            ) : null}
            <EntryStatusLabel status={event.viewer_entry_status} />
          </>
        }
        facts={<EventFacts event={event} />}
      />
    </Link>
  );
}
