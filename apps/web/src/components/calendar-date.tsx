import { useEventRelativeDay } from "../features/event-slice/event-relative-day";
import { eventWeekday } from "../features/event-slice/presentation";
import { useDisplayTimeZone } from "./display-time-zone";

/**
 * A calendar-page tile for an event's start date: the month on a colored band
 * above a large day number and the weekday, in the zone event times are
 * shown in (`useDisplayTimeZone`). Pass
 * `decorative` where the full date is already written out beside it (the
 * event page header), so assistive technology does not read it twice. With
 * `relativeDay`, an event starting today or tomorrow shows "Today" or
 * "Tomorrow" in place of the weekday, highlighted, from the server HTML on.
 * `inProgress` marks an event that is happening now: "Now", in green, from
 * the first render, since the API says so. `tone` is the host school's tone
 * (`schoolTone`), which tints the tile in event lists so neighboring rows
 * from different schools look different.
 */
export function CalendarDate({
  decorative = false,
  inProgress = false,
  relativeDay = false,
  size = "default",
  startsAt,
  timezone: eventTimeZone,
  tone,
}: {
  decorative?: boolean;
  inProgress?: boolean;
  relativeDay?: boolean;
  size?: "default" | "large";
  startsAt: string;
  timezone: string;
  tone?: number;
}) {
  const timezone = useDisplayTimeZone(eventTimeZone);
  const soon = useEventRelativeDay({
    starts_at: startsAt,
    timezone: eventTimeZone,
  });
  const relative = inProgress ? "Now" : relativeDay ? soon : undefined;
  const start = new Date(startsAt);
  const month = new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: timezone,
  }).format(start);
  const weekday = eventWeekday({ starts_at: startsAt, timezone });
  const day = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    timeZone: timezone,
  }).format(start);

  return (
    <time
      aria-hidden={decorative || undefined}
      className={[
        "calendar-date",
        size === "large" ? "calendar-date--large" : "",
        relative ? "calendar-date--soon" : "",
        inProgress ? "calendar-date--now" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-school-tone={tone}
      dateTime={startsAt}
    >
      <span className="calendar-date__month">{month}</span>
      <span className="calendar-date__day">{day}</span>
      <span className="calendar-date__weekday">{relative ?? weekday}</span>
    </time>
  );
}
