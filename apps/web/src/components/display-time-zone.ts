import { useViewer } from "./viewer.js";

/**
 * The zone an event's times are shown in: the signed-in viewer's chosen zone,
 * so one list never mixes zones, or the event's own zone for a visitor, whose
 * zone the server cannot know before the page renders. A zone the runtime
 * does not recognize falls back to the event's.
 */
export function displayTimeZone(
  viewerTimeZone: string | undefined,
  eventTimeZone: string,
): string {
  if (!viewerTimeZone) return eventTimeZone;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: viewerTimeZone,
    }).resolvedOptions().timeZone
      ? viewerTimeZone
      : eventTimeZone;
  } catch {
    return eventTimeZone;
  }
}

export function useDisplayTimeZone(eventTimeZone: string): string {
  return displayTimeZone(useViewer()?.timeZone, eventTimeZone);
}

/** The signed-in viewer's zone, for a list that converts each row's event. */
export function useViewerTimeZone(): string | undefined {
  return useViewer()?.timeZone;
}
