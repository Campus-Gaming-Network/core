import { rootRouteId, useLoaderData } from "@tanstack/react-router";
import type { EventBrowseItemDTO } from "./contracts.js";
import { eventRelativeDay } from "./presentation";
import { useDisplayTimeZone } from "../../components/display-time-zone";

/**
 * "Today" or "Tomorrow" for an upcoming event, else undefined. It is judged
 * in the zone the event's times are shown in, and it uses
 * the moment the page was rendered (the root loader's `renderedAt`), not the
 * live clock. The browser hydrates with the server's value, so the label is
 * in the server HTML and never swaps in after load; a later navigation
 * renders with a fresh moment.
 */
export function useEventRelativeDay(
  event: Pick<EventBrowseItemDTO, "starts_at" | "timezone">,
): string | undefined {
  const timezone = useDisplayTimeZone(event.timezone);
  return eventRelativeDay({ ...event, timezone }, useRenderedAt());
}

/**
 * The moment the page was rendered, from the root loader. Unlike
 * `new Date()`, the server and the hydrating browser read the same value, so
 * anything derived from it (such as whether a year shows in a date) cannot
 * differ between the server HTML and hydration.
 */
export function useRenderedAt(): Date {
  return new Date(
    useLoaderData({
      from: rootRouteId,
      select: (data) => data.renderedAt,
    }),
  );
}
