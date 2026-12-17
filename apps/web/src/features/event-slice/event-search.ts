import * as z from "zod";
import { pageNoticeKey } from "../../components/page-notice.js";
import { eventBrowseNotices, type EventBrowseNotice } from "./presentation.js";
import {
  eventAudienceSchema,
  eventCursorSchema,
  eventDateSchema,
  eventFilterSchema,
  eventFormatSchema,
  eventGameQuerySchema,
  eventKeywordSchema,
  eventSchoolQuerySchema,
  eventStateSchema,
  eventTypeSchema,
  type EventBrowseItemDTO,
  type EventsBrowseInput,
} from "./contracts.js";
import { boundedSearchValue } from "./event-input.js";

type NewEventSearch = {
  school_q?: string;
  event?: "failed";
};

export function validateNewEventSearch(
  search: Record<string, unknown>,
): NewEventSearch {
  const schoolQuery = boundedSearchValue(
    search.school_q,
    eventSchoolQuerySchema,
  );
  const event = boundedSearchValue(search.event, eventFilterSchema);
  return {
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(event === "failed" ? { event } : {}),
  };
}

export type EventsBrowseResult = {
  events: EventBrowseItemDTO[];
  count?: number;
  count_capped?: boolean;
  limit: number;
  has_more: boolean;
  has_previous: boolean;
  next_cursor?: string;
  previous_cursor?: string;
  eventsUnavailable: boolean;
  /** Set when the followed-schools filter is on and the viewer follows none. */
  followsNoSchools?: boolean;
};

const eventScopeSchema = z.enum(["my-school", "online", "tournaments"]);

export type EventsSearch = EventsBrowseInput & {
  event?: EventBrowseNotice;
  /** The scope tab the viewer chose; absent for All events. */
  scope?: z.output<typeof eventScopeSchema>;
  /** Searches schools for the no-JavaScript school filter. */
  school_q?: string;
  /** Searches games for the no-JavaScript game filter. */
  game_q?: string;
};

export function validateEventsSearch(
  search: Record<string, unknown>,
): EventsSearch {
  const game = boundedSearchValue(search.game, eventFilterSchema);
  const school = boundedSearchValue(search.school, eventFilterSchema);
  const state = eventStateSchema.safeParse(search.state);
  const formatCandidate = boundedSearchValue(search.format, eventFilterSchema);
  const format = eventFormatSchema.safeParse(formatCandidate);
  const audience = eventAudienceSchema.safeParse(
    boundedSearchValue(search.audience, eventFilterSchema),
  );
  const type = eventTypeSchema.safeParse(
    boundedSearchValue(search.type, eventFilterSchema),
  );
  const scope = eventScopeSchema.safeParse(search.scope);
  const keyword = boundedSearchValue(search.q, eventKeywordSchema);
  // A reversed range is read the way it was meant: earlier date first.
  const fromDate = boundedSearchValue(search.from, eventDateSchema);
  const toDate = boundedSearchValue(search.to, eventDateSchema);
  const reversed = Boolean(fromDate && toDate && fromDate > toDate);
  const from = reversed ? toDate : fromDate;
  const to = reversed ? fromDate : toDate;
  const after = boundedSearchValue(search.after, eventCursorSchema);
  const before = boundedSearchValue(search.before, eventCursorSchema);
  const event = pageNoticeKey(eventBrowseNotices, search.event);
  const schoolQuery = boundedSearchValue(
    search.school_q,
    eventSchoolQuerySchema,
  );
  const gameQuery = boundedSearchValue(search.game_q, eventGameQuerySchema);

  return {
    ...(search.sort === "recent" ? { sort: "recent" as const } : {}),
    ...(game ? { game } : {}),
    ...(school ? { school } : {}),
    ...(state.success ? { state: state.data } : {}),
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(gameQuery ? { game_q: gameQuery } : {}),
    ...(format.success ? { format: format.data } : {}),
    ...(audience.success ? { audience: audience.data } : {}),
    ...(type.success ? { type: type.data } : {}),
    ...(search.cost === "free" ? { cost: "free" as const } : {}),
    ...(search.repeats === "hide" ? { repeats: "hide" as const } : {}),
    ...(search.followed === "only" ? { followed: "only" as const } : {}),
    ...(keyword ? { q: keyword } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(scope.success ? { scope: scope.data } : {}),
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
    ...(event ? { event } : {}),
  };
}

export function eventsBrowseInput(search: EventsSearch): EventsBrowseInput {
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
    ...(search.after ? { after: search.after } : {}),
    ...(search.before ? { before: search.before } : {}),
  };
}
