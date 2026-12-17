import { type AppliedFilter } from "../../components/directory-filters";
import { usStateName } from "../school-slice/us-states";
import { type EventScope } from "./event-scope";
import { type EventsSearch } from "./event-search";
import {
  eventAudienceLabels,
  eventFormatLabel,
  eventTypeLabels,
} from "./presentation";

export function paginationSearch(
  search: EventsSearch,
  cursor: Pick<EventsSearch, "after" | "before">,
): EventsSearch {
  return {
    ...(search.sort ? { sort: search.sort } : {}),
    ...(search.game ? { game: search.game } : {}),
    ...(search.school ? { school: search.school } : {}),
    ...(search.state ? { state: search.state } : {}),
    ...(search.format ? { format: search.format } : {}),
    ...(search.audience ? { audience: search.audience } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.cost ? { cost: search.cost } : {}),
    ...(search.repeats ? { repeats: search.repeats } : {}),
    ...(search.followed ? { followed: search.followed } : {}),
    ...(search.q ? { q: search.q } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
    ...(search.scope ? { scope: search.scope } : {}),
    ...(search.school_q ? { school_q: search.school_q } : {}),
    ...(search.game_q ? { game_q: search.game_q } : {}),
    ...cursor,
  };
}

/** Filters from the narrowest to the broadest, for the empty-results shortcut. */
export const restrictiveOrder = [
  "q",
  "school",
  "followed",
  "state",
  "type",
  "game",
  "from",
  "to",
  "audience",
  "format",
  "cost",
  "repeats",
];

export const scopeFilterKeys: Record<EventScope, string | undefined> = {
  all: undefined,
  "my-school": "school",
  online: "format",
  tournaments: "type",
};

/**
 * The applied filters with readable values. The school and game are named by
 * the filter's own lookup, the viewer's home school, or a listed event, and
 * otherwise stay generic.
 */
export function appliedEventFilters(
  search: EventsSearch,
  browse: {
    events: { host_school: { slug: string; name: string } }[];
  },
  namedSchool: { slug: string; name: string } | undefined,
  namedGame: { slug: string; name: string } | undefined,
): AppliedFilter[] {
  const filters: AppliedFilter[] = [];
  if (search.game)
    filters.push({
      key: "game",
      name: "Game",
      value: search.game,
      label: namedGame?.slug === search.game ? namedGame.name : search.game,
    });
  if (search.school)
    filters.push({
      key: "school",
      name: "School",
      value: search.school,
      label:
        (namedSchool?.slug === search.school ? namedSchool.name : undefined) ??
        browse.events.find((event) => event.host_school.slug === search.school)
          ?.host_school.name ??
        "Selected school",
    });
  if (search.state)
    filters.push({
      key: "state",
      name: "State",
      value: search.state,
      label: usStateName(search.state),
    });
  if (search.format)
    filters.push({
      key: "format",
      name: "Format",
      value: search.format,
      label: eventFormatLabel(search.format),
    });
  if (search.type)
    filters.push({
      key: "type",
      name: "Type",
      value: search.type,
      label: eventTypeLabels[search.type],
    });
  if (search.audience)
    filters.push({
      key: "audience",
      name: "Audience",
      value: search.audience,
      label: eventAudienceLabels[search.audience],
    });
  if (search.cost)
    filters.push({
      key: "cost",
      name: "Cost",
      value: search.cost,
      label: "Free",
    });
  if (search.repeats)
    filters.push({
      key: "repeats",
      name: "Repeats",
      value: search.repeats,
      label: "Hidden",
    });
  if (search.followed)
    filters.push({
      key: "followed",
      name: "Schools",
      value: search.followed,
      label: "Followed",
    });
  if (search.q)
    filters.push({
      key: "q",
      name: "Keyword",
      value: search.q,
      label: `“${search.q}”`,
    });
  if (search.from)
    filters.push({
      key: "from",
      name: "From",
      value: search.from,
      label: formatFilterDate(search.from),
    });
  if (search.to)
    filters.push({
      key: "to",
      name: "To",
      value: search.to,
      label: formatFilterDate(search.to),
    });
  return filters;
}

/** "May 1, 2031" for a filter's YYYY-MM-DD date, the same in every zone. */
function formatFilterDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
