import { slugSchema } from "../../slug-input.js";
import * as z from "zod";
import { tournamentDtoSchema } from "../tournament-registration/contracts.js";
import {
  otherGameSchema,
  pickedIGDBGameIDsSchema,
} from "../game-picker/contracts.js";
import { pageNoticeKey } from "../../components/page-notice.js";
import type { WithSchoolLogo } from "../school-slice/contracts.js";
import { localDateTimeToInstant } from "./event-time.js";
import { eventBrowseNotices, type EventBrowseNotice } from "./presentation.js";

const identifierSchema = z.string().trim().min(1).max(200);
const timestampSchema = z.iso.datetime({ offset: true });
const nonNegativeIntegerSchema = z.number().int().nonnegative();
const eventFilterSchema = z.string().trim().min(1).max(200);
const eventCursorSchema = z.string().trim().min(1).max(1024);
const eventSchoolQuerySchema = z.string().trim().min(1).max(120);
const eventGameQuerySchema = z.string().trim().min(1).max(100);
// The title keyword: spaces collapse, and the API's 100-character bound.
const eventKeywordSchema = z
  .string()
  .transform((value) => value.trim().split(/\s+/).join(" "))
  .pipe(z.string().min(1).max(100));
// PostgreSQL has no year 0000, though the ISO format allows it.
const eventDateSchema = z.iso
  .date()
  .refine((date) => !date.startsWith("0000-"));
const idempotencyKeySchema = z.uuid("Reload the page and try again.");

const eventRSVPSchema = z.enum(["yes", "maybe", "no"]);
const eventFormatSchema = z.enum(["online", "in_person", "hybrid"]);
const eventAudienceSchema = z.enum(
  ["open", "collegiate", "campus", "members"],
  "Choose who this event is for.",
);
export const eventTypeSchema = z.enum(
  [
    "game_night",
    "lan",
    "tournament",
    "watch_party",
    "tryout",
    "meeting",
    "workshop",
    "other",
  ],
  "Choose an event type.",
);
// "unspecified" means the organizer did not say; it is not the same as free.
const eventCostSchema = z.enum(
  ["free", "paid", "unspecified"],
  "Choose whether the event is free, paid, or not specified.",
);
const eventVisibilitySchema = z.enum(["public", "unlisted", "private"]);
const recurrenceRuleSchema = z.enum(["weekly", "biweekly", "monthly"]);

export const schoolSummarySchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
  city: z.string().optional(),
  state: z.string().optional(),
});

// The team or club that hosts an event, when one does. An event has at most
// one of them.
const eventHostTeamSchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
});
const eventHostClubSchema = eventHostTeamSchema;

export const gameSummaryDtoSchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
  // Set when the site serves the game's cover; the game field shows it.
  cover_url: z.string().optional(),
});

const eventGameDtoSchema = gameSummaryDtoSchema.extend({
  has_cover: z.boolean(),
});

const eventOrganizerSchema = z.object({
  id: identifierSchema,
  public_id: identifierSchema,
  name: z.string(),
  role: z.enum(["creator", "organizer"]),
  verification_level: identifierSchema,
  role_indicators: z.array(z.string()).optional(),
});

/**
 * The only event shape allowed to cross the Start server-function boundary.
 * Zod strips additive Go fields, so unlock tokens, session state, and internal
 * BFF headers cannot accidentally become part of the serialized DTO.
 */
export const eventDtoSchema = z.object({
  id: identifierSchema,
  title: z.string(),
  slug: identifierSchema,
  description: z.string(),
  visibility: z.enum(["public", "unlisted", "private"]),
  format: eventFormatSchema,
  // Absent on events created before the audience field existed.
  audience: eventAudienceSchema.optional(),
  // Absent on events created before the type field existed.
  event_type: eventTypeSchema.optional(),
  starts_at: timestampSchema,
  ends_at: timestampSchema,
  timezone: identifierSchema,
  location_name: z.string().optional(),
  address: z.string().optional(),
  online_url: z.string().optional(),
  capacity: z.number().int().positive().optional(),
  rsvp_yes_count: nonNegativeIntegerSchema,
  interest_count: nonNegativeIntegerSchema,
  lifecycle: z.enum(["upcoming", "happening_now", "ended", "full"]),
  recurrence_rule: z.enum(["weekly", "biweekly", "monthly"]).optional(),
  recurrence_until: timestampSchema.optional(),
  cost: eventCostSchema,
  payment_note: z.string().optional(),
  payment_url: z.string().optional(),
  host_school: schoolSummarySchema,
  host_team: eventHostTeamSchema.optional(),
  host_club: eventHostClubSchema.optional(),
  games: z.array(eventGameDtoSchema),
  organizers: z.array(eventOrganizerSchema).optional(),
  viewer_rsvp: eventRSVPSchema.optional(),
  viewer_interested: z.boolean().optional(),
  viewer_can_edit: z.boolean().optional(),
  /** The creator alone manages the event's co-organizers. */
  viewer_is_creator: z.boolean().optional(),
  /** The creator and the host club's owners and editors cancel the event. */
  viewer_can_cancel: z.boolean().optional(),
  /** Set for a cancelled event, whose page stays up for a day. */
  cancelled_at: timestampSchema.optional(),
  /** Rises with every change its calendar file shows; the file's SEQUENCE. */
  revision: nonNegativeIntegerSchema,
  /** The tournament on a tournament-type event; a draft only for organizers. */
  tournament: tournamentDtoSchema.optional(),
  updated_at: timestampSchema,
});

const lockedEventDtoSchema = z.object({
  slug: identifierSchema,
  visibility: z.literal("private"),
  locked: z.literal(true),
});

export const eventDetailDtoSchema = z.union([
  eventDtoSchema,
  lockedEventDtoSchema,
]);

/**
 * How full an event is, for list rows: its capacity, and its tournament's
 * registered entries against the entrant cap. A tournament past draft takes
 * the place of the capacity.
 */
export const eventFillDtoSchema = z.object({
  capacity: z.number().int().positive().optional(),
  tournament_entries: z
    .object({
      entry_type: z.enum(["solo", "team"]),
      entry_count: nonNegativeIntegerSchema,
      entrant_cap: z.number().int().positive().optional(),
    })
    .optional(),
});

const eventBrowseItemDtoSchema = z.object({
  id: identifierSchema,
  title: z.string(),
  slug: identifierSchema,
  format: eventFormatSchema,
  // Absent on events created before the audience field existed.
  audience: eventAudienceSchema.optional(),
  // Absent on events created before the type field existed.
  event_type: eventTypeSchema.optional(),
  starts_at: timestampSchema,
  ends_at: timestampSchema,
  timezone: identifierSchema,
  location_name: z.string().optional(),
  address: z.string().optional(),
  online_url: z.string().optional(),
  lifecycle: z.enum(["upcoming", "happening_now", "ended", "full"]),
  cost: eventCostSchema,
  host_school: z.object({ name: z.string(), slug: identifierSchema }),
  host_team: z.object({ name: z.string(), slug: identifierSchema }).optional(),
  host_club: z.object({ name: z.string(), slug: identifierSchema }).optional(),
  // The API sends each game's slug and whether the site serves its cover;
  // rows show the first game's cover when it has one.
  games: z.array(
    z.object({
      name: z.string(),
      slug: identifierSchema.optional(),
      has_cover: z.boolean().optional(),
    }),
  ),
  rsvp_yes_count: nonNegativeIntegerSchema,
  interest_count: nonNegativeIntegerSchema,
  ...eventFillDtoSchema.shape,
});

export const eventsBrowseResponseDtoSchema = z.object({
  events: z.array(eventBrowseItemDtoSchema),
  // Optional so the page still works against an API that does not count.
  count: nonNegativeIntegerSchema.optional(),
  count_capped: z.boolean().optional(),
  limit: nonNegativeIntegerSchema,
  has_more: z.boolean(),
  has_previous: z.boolean(),
  next_cursor: eventCursorSchema.optional(),
  previous_cursor: eventCursorSchema.optional(),
});

export const gamesBrowseResponseDtoSchema = z.object({
  games: z.array(gameSummaryDtoSchema),
});

export const eventsBrowseInputSchema = z.object({
  // The default order, soonest first, is left out.
  sort: z.literal("recent").optional(),
  game: eventFilterSchema.optional(),
  school: eventFilterSchema.optional(),
  format: eventFormatSchema.optional(),
  audience: eventAudienceSchema.optional(),
  type: eventTypeSchema.optional(),
  cost: z.literal("free").optional(),
  repeats: z.literal("hide").optional(),
  q: eventKeywordSchema.optional(),
  // Calendar days (inclusive) in each event's own time zone.
  from: eventDateSchema.optional(),
  to: eventDateSchema.optional(),
  after: eventCursorSchema.optional(),
  before: eventCursorSchema.optional(),
});

export const eventSlugInputSchema = z.object({
  slug: slugSchema,
});

const loginInputSchema = z.object({
  email: z
    .string()
    .trim()
    .max(320, "Email must be 320 characters or fewer.")
    .pipe(z.email("Enter a valid email address.")),
  password: z
    .string()
    .trim()
    .min(1, "Password is required.")
    .max(256, "Password must be 256 characters or fewer."),
  next: z.string().trim().max(2048).optional(),
});

const unlockEventInputSchema = eventSlugInputSchema.extend({
  password: z
    .string()
    .trim()
    .min(8, "Password must be at least 8 characters.")
    .max(256, "Password must be 256 characters or fewer."),
});

const rsvpEventInputSchema = eventSlugInputSchema.extend({
  response: z.string().trim().pipe(eventRSVPSchema),
});

const requiredText = (label: string, maximum: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(maximum, `${label} must be ${maximum} characters or fewer.`);

const optionalText = (label: string, maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum, `${label} must be ${maximum} characters or fewer.`);

const optionalHTTPURL = (label: string, maximum: number) =>
  optionalText(label, maximum).refine(
    (value) => value === "" || isHTTPURL(value),
    `${label} must be a valid HTTP or HTTPS URL.`,
  );

const localDateTimeSchema = z
  .string()
  .trim()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/,
    "Choose a valid local date and time.",
  );

const timeZoneSchema = z
  .string()
  .trim()
  .min(1, "Time zone is required.")
  .max(100, "Time zone must be 100 characters or fewer.")
  .refine(validIANATimeZone, "Enter a valid IANA time zone.");

const eventMutableInputSchema = z.object({
  title: requiredText("Title", 120),
  description: optionalText("Description", 5000),
  host_school_id: z.string().trim().min(1, "Choose a host school."),
  // Empty when the organizer runs the event alone. The API checks the role,
  // and for a club that the host school is the club's.
  host_team_id: z.string().trim().max(100),
  host_club_id: z.string().trim().max(100).default(""),
  game_ids: z.array(identifierSchema),
  igdb_game_ids: pickedIGDBGameIDsSchema,
  other_game: otherGameSchema,
  visibility: eventVisibilitySchema,
  format: eventFormatSchema,
  audience: eventAudienceSchema,
  event_type: eventTypeSchema,
  starts_at: localDateTimeSchema,
  ends_at: localDateTimeSchema,
  timezone: timeZoneSchema,
  location_name: optionalText("Location name", 200),
  address: optionalText("Address", 1000),
  online_url: optionalHTTPURL("Online URL", 500),
  private_password: z
    .string()
    .trim()
    .max(256, "Private password must be 256 characters or fewer."),
  capacity: z
    .number()
    .int()
    .positive("Capacity must be a positive whole number.")
    // The largest value the database column holds.
    .max(2_147_483_647, "Capacity must be 2,147,483,647 or fewer.")
    .optional(),
  cost: eventCostSchema,
  payment_note: optionalText("Payment note", 1000),
  payment_url: optionalHTTPURL("Payment URL", 500),
});

const createEventInputSchema = eventMutableInputSchema.extend({
  idempotency_key: idempotencyKeySchema,
  recurrence_rule: z.union([recurrenceRuleSchema, z.literal("")]),
  recurrence_until: z
    .union([z.iso.date("Repeat-until date must be valid."), z.literal("")])
    .optional()
    .transform((value) => value || undefined),
});

const immutableRecurrenceMessage =
  "Recurrence settings cannot be changed after an event is created.";

const updateEventInputSchema = eventMutableInputSchema.extend({
  recurrence_rule: z
    .undefined({ error: immutableRecurrenceMessage })
    .optional(),
  recurrence_until: z
    .undefined({ error: immutableRecurrenceMessage })
    .optional(),
});

const createEventMutationInputSchema = createEventInputSchema
  .superRefine((event, context) => validateEventForm(event, context, "create"))
  .transform(convertEventTimes);

const updateEventMutationInputSchema = updateEventInputSchema
  .superRefine((event, context) => validateEventForm(event, context, "update"))
  .transform((event) =>
    convertEventTimes(eventMutableInputSchema.parse(event)),
  );

const reportEventInputSchema = eventSlugInputSchema.extend({
  reason: requiredText("Reason", 2000),
  idempotency_key: idempotencyKeySchema,
});

const eventInterestInputSchema = eventSlugInputSchema.extend({
  interested: z.boolean(),
});

export const eventFormPageInputSchema = z.object({
  schoolQuery: z.string().trim().max(120),
});

export const eventFormViewerDtoSchema = z.object({
  id: identifierSchema,
  home_school_id: identifierSchema,
  home_school: schoolSummarySchema.optional(),
  timezone: identifierSchema,
});

/** The viewer's clubs; the form offers the ones they own or edit. */
export const eventFormClubsResponseDtoSchema = z.object({
  clubs: z.array(
    eventHostClubSchema.extend({
      school: z.object({ id: identifierSchema, name: z.string() }),
      viewer_role: z.enum(["owner", "editor", "member"]),
    }),
  ),
});

/** The viewer's teams; the form offers the ones they own or captain. */
export const eventFormTeamsResponseDtoSchema = z.object({
  teams: z.array(
    eventHostTeamSchema.extend({
      viewer_role: z.enum(["owner", "captain", "member"]).optional(),
    }),
  ),
});

export const eventFormSchoolsResponseDtoSchema = z.object({
  schools: z.array(schoolSummarySchema),
  limit: nonNegativeIntegerSchema,
  offset: nonNegativeIntegerSchema,
  has_more: z.boolean(),
});

export const idResponseDtoSchema = z.object({ id: identifierSchema });
export const emptyResponseDtoSchema = z.undefined();

type WithHostSchoolLogo<T extends { host_school: unknown }> = T & {
  host_school: WithSchoolLogo<T["host_school"]>;
};
export type EventDTO = WithHostSchoolLogo<z.output<typeof eventDtoSchema>>;
export type EventHostTeamDTO = z.output<typeof eventHostTeamSchema>;
/** A club that may host an event; `school` is missing for the event's own. */
export type EventHostClubDTO = z.output<typeof eventHostClubSchema> & {
  school?: { id: string; name: string };
};
export type LockedEventDTO = z.output<typeof lockedEventDtoSchema>;
export type EventDetailDTO = EventDTO | LockedEventDTO;
export type EventBrowseItemDTO = WithHostSchoolLogo<
  z.output<typeof eventBrowseItemDtoSchema>
>;
export type EventsBrowseInput = z.output<typeof eventsBrowseInputSchema>;
export type EventGameDTO = z.output<typeof gameSummaryDtoSchema>;
export type EventRSVP = z.output<typeof eventRSVPSchema>;
export type EventSlugInput = z.output<typeof eventSlugInputSchema>;
export type LoginInput = z.output<typeof loginInputSchema>;
export type UnlockEventInput = z.output<typeof unlockEventInputSchema>;
export type RSVPEventInput = z.output<typeof rsvpEventInputSchema>;
export type CreateEventInput = z.input<typeof createEventMutationInputSchema>;
export type EventMutationPayload = z.output<typeof eventMutableInputSchema> & {
  recurrence_rule?: z.output<typeof recurrenceRuleSchema> | "";
  recurrence_until?: string;
};
export type CreateEventPayload = EventMutationPayload & {
  idempotency_key: string;
};
export type UpdateEventInput = z.input<
  typeof updateEventMutationInputSchema
> & {
  slug: string;
};
export type ReportEventInput = z.output<typeof reportEventInputSchema>;
export type EventInterestInput = z.output<typeof eventInterestInputSchema>;
export type EventFormSchoolDTO = z.output<typeof schoolSummarySchema>;

export type FormFieldErrors = Record<string, string[] | undefined>;

type OperationFailure = {
  status: "error";
  message: string;
  fieldErrors?: FormFieldErrors;
};

export type GetEventDetailResult =
  | { status: "found"; event: EventDetailDTO }
  | { status: "not_found" }
  | OperationFailure;

/** The viewer's own name and id, for the header's account menu. Nothing else. */
export type NavigationViewer = {
  id: string;
  publicId: string;
  name: string;
  /** Unread notifications for the header badge; absent when unknown. */
  unreadNotifications?: number;
};

export type NavigationSessionDTO =
  | { authenticated: false }
  | { authenticated: true; user: NavigationViewer };

export type EventViewerSessionResult =
  | { status: "authenticated"; authenticated: true }
  | { status: "unauthenticated"; authenticated: false }
  | {
      status: "unavailable";
      message: "We could not verify your session. Please try again.";
    };

export type EventsViewerHomeSchool = { name: string; slug: string };

/**
 * The strict session result plus the signed-in viewer's home school. The
 * school is absent when the profile does not name one the web can read.
 */
export type EventsViewerResult =
  | {
      status: "authenticated";
      authenticated: true;
      homeSchool?: EventsViewerHomeSchool;
      timeZone: string;
    }
  | Exclude<EventViewerSessionResult, { status: "authenticated" }>;

export type LoginResult =
  | { status: "success"; authenticated: true; redirectTo: string }
  | OperationFailure;

export type UnlockEventResult =
  | { status: "success"; event: EventDTO; redirectTo: string }
  | OperationFailure;

export type RSVPEventResult =
  | { status: "success"; event: EventDTO; redirectTo: string }
  | OperationFailure;

export type EventMutationResult =
  | { status: "success"; event: EventDTO; redirectTo: string }
  | OperationFailure;

export type ReportEventResult =
  | { status: "success"; message: "Report submitted for review." }
  | OperationFailure;

export type EventRedirectResult = { redirectTo: string };

export type NewEventPageResult =
  | {
      status: "ready";
      defaultSchoolID: string;
      defaultSchool?: EventFormSchoolDTO;
      defaultTimeZone: string;
      games: EventGameDTO[];
      hostTeams: EventHostTeamDTO[];
      hostClubs: EventHostClubDTO[];
      schools: EventFormSchoolDTO[];
      schoolSearchFailed: boolean;
    }
  | { status: "unauthenticated" }
  | { status: "error"; message: "Event creation is unavailable." };

export type EditEventPageResult =
  | {
      status: "ready";
      event: EventDTO;
      /** The signed-in editor, so a co-organizer can step down. */
      viewerID: string;
      games: EventGameDTO[];
      hostTeams: EventHostTeamDTO[];
      hostClubs: EventHostClubDTO[];
      schools: EventFormSchoolDTO[];
      schoolSearchFailed: boolean;
    }
  | { status: "unauthenticated" }
  | { status: "not_found" }
  | { status: "denied"; reason: "locked" | "forbidden" | "cancelled" | "ended" }
  | { status: "error"; message: "Event editing is unavailable." };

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
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(gameQuery ? { game_q: gameQuery } : {}),
    ...(format.success ? { format: format.data } : {}),
    ...(audience.success ? { audience: audience.data } : {}),
    ...(type.success ? { type: type.data } : {}),
    ...(search.cost === "free" ? { cost: "free" as const } : {}),
    ...(search.repeats === "hide" ? { repeats: "hide" as const } : {}),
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
    ...(search.format ? { format: search.format } : {}),
    ...(search.audience ? { audience: search.audience } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.cost ? { cost: search.cost } : {}),
    ...(search.repeats ? { repeats: search.repeats } : {}),
    ...(search.q ? { q: search.q } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
    ...(search.after ? { after: search.after } : {}),
    ...(search.before ? { before: search.before } : {}),
  };
}

export type ValidatedServerInput<T> =
  | { valid: true; value: T }
  | {
      valid: false;
      message: "Check the highlighted fields and try again.";
      fieldErrors: FormFieldErrors;
      slug?: string;
    };

export function validateLoginServerInput(
  input: LoginInput | FormData,
): ValidatedServerInput<LoginInput> {
  const next = normalizedInputValue(input, "next");
  const candidate = {
    email: normalizedInputValue(input, "email"),
    password: normalizedInputValue(input, "password"),
    ...(next ? { next } : {}),
  };
  const parsed = loginInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error);
}

export function validateUnlockServerInput(
  input: UnlockEventInput | FormData,
): ValidatedServerInput<UnlockEventInput> {
  const candidate = {
    slug: normalizedInputValue(input, "slug"),
    password: normalizedInputValue(input, "password"),
  };
  const parsed = unlockEventInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error, validFailureSlug(candidate));
}

export function validateRSVPServerInput(
  input: RSVPEventInput | FormData,
): ValidatedServerInput<RSVPEventInput> {
  const candidate = {
    slug: normalizedInputValue(input, "slug"),
    response: normalizedInputValue(input, "response"),
  };
  const parsed = rsvpEventInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error, validFailureSlug(candidate));
}

export function validateCreateEventServerInput(
  input: CreateEventInput | FormData,
): ValidatedServerInput<CreateEventPayload> {
  const parsed = createEventMutationInputSchema.safeParse({
    ...eventWriteCandidate(input),
    idempotency_key: normalizedInputValue(input, "idempotency_key"),
  });
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error);
}

export function validateUpdateEventServerInput(
  input: UpdateEventInput | FormData,
): ValidatedServerInput<EventMutationPayload & { slug: string }> {
  const candidate = eventWriteCandidate(input);
  const slug = normalizedInputValue(input, "slug");
  const parsedSlug = eventSlugInputSchema.safeParse({ slug });
  const parsedEvent = updateEventMutationInputSchema.safeParse(candidate);

  if (!parsedSlug.success || !parsedEvent.success) {
    const issues = [
      ...(parsedSlug.success ? [] : parsedSlug.error.issues),
      ...(parsedEvent.success ? [] : parsedEvent.error.issues),
    ];
    return validationFailure(
      new z.ZodError(issues),
      parsedSlug.success ? parsedSlug.data.slug : undefined,
    );
  }

  return {
    valid: true,
    value: { slug: parsedSlug.data.slug, ...parsedEvent.data },
  };
}

export function validateReportEventServerInput(
  input: ReportEventInput | FormData,
): ValidatedServerInput<ReportEventInput> {
  const candidate = {
    slug: normalizedInputValue(input, "slug"),
    reason: normalizedInputValue(input, "reason"),
    idempotency_key: normalizedInputValue(input, "idempotency_key"),
  };
  const parsed = reportEventInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error, validFailureSlug(candidate));
}

export function validateEventInterestServerInput(
  input: EventInterestInput | FormData,
): ValidatedServerInput<EventInterestInput> {
  const rawInterested = normalizedInputValue(input, "interested");
  const interested =
    !(input instanceof FormData) && typeof input.interested === "boolean"
      ? input.interested
      : rawInterested === "true"
        ? true
        : rawInterested === "false"
          ? false
          : rawInterested;
  const candidate = {
    slug: normalizedInputValue(input, "slug"),
    interested,
  };
  const parsed = eventInterestInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error, validFailureSlug(candidate));
}

export function validateCancelEventServerInput(
  input: EventSlugInput | FormData,
): ValidatedServerInput<EventSlugInput> {
  const candidate = { slug: normalizedInputValue(input, "slug") };
  const parsed = eventSlugInputSchema.safeParse(candidate);
  return parsed.success
    ? { valid: true, value: parsed.data }
    : validationFailure(parsed.error);
}

function eventWriteCandidate(
  input: CreateEventInput | UpdateEventInput | FormData,
) {
  return {
    title: normalizedInputValue(input, "title"),
    description: normalizedInputValue(input, "description"),
    host_school_id: normalizedInputValue(input, "host_school_id"),
    ...eventHost(input),
    game_ids: normalizedInputValues(input, "game_ids"),
    igdb_game_ids: normalizedInputValues(input, "igdb_game_ids"),
    other_game: normalizedInputValue(input, "other_game"),
    visibility: normalizedInputValue(input, "visibility"),
    format: normalizedInputValue(input, "format"),
    audience: normalizedInputValue(input, "audience"),
    event_type: normalizedInputValue(input, "event_type"),
    starts_at: normalizedInputValue(input, "starts_at"),
    ends_at: normalizedInputValue(input, "ends_at"),
    timezone: normalizedInputValue(input, "timezone") || "America/Los_Angeles",
    location_name: normalizedInputValue(input, "location_name"),
    address: normalizedInputValue(input, "address"),
    online_url: normalizedInputValue(input, "online_url"),
    private_password: normalizedInputValue(input, "private_password"),
    capacity: normalizedCapacity(input),
    cost: normalizedInputValue(input, "cost") || "unspecified",
    payment_note: normalizedInputValue(input, "payment_note"),
    payment_url: normalizedInputValue(input, "payment_url"),
    ...(hasInputField(input, "recurrence_rule")
      ? { recurrence_rule: normalizedInputValue(input, "recurrence_rule") }
      : {}),
    ...(hasInputField(input, "recurrence_until")
      ? { recurrence_until: normalizedInputValue(input, "recurrence_until") }
      : {}),
  };
}

/**
 * The form's single "Hosted by" choice is `team:<id>` or `club:<id>`; API
 * shaped input names the two IDs directly.
 */
function eventHost(input: CreateEventInput | UpdateEventInput | FormData) {
  if (!hasInputField(input, "host")) {
    return {
      host_team_id: normalizedInputValue(input, "host_team_id"),
      host_club_id: normalizedInputValue(input, "host_club_id"),
    };
  }
  const host = normalizedInputValue(input, "host");
  return {
    host_team_id: host.startsWith("team:") ? host.slice("team:".length) : "",
    host_club_id: host.startsWith("club:") ? host.slice("club:".length) : "",
  };
}

function validateEventForm(
  event: z.infer<typeof eventMutableInputSchema> & {
    recurrence_rule?: z.infer<typeof recurrenceRuleSchema> | "";
    recurrence_until?: string;
  },
  context: z.RefinementCtx,
  mode: "create" | "update",
): void {
  const startsAt = localDateTimeToInstant(event.starts_at, event.timezone);
  const endsAt = localDateTimeToInstant(event.ends_at, event.timezone);

  // Games are optional: an informational meeting may be about no game.
  addLocalTimeIssue(startsAt, "Start", "starts_at", context);
  addLocalTimeIssue(endsAt, "End", "ends_at", context);

  if (
    startsAt.success &&
    endsAt.success &&
    Date.parse(endsAt.instant) <= Date.parse(startsAt.instant)
  ) {
    context.addIssue({
      code: "custom",
      message: "End time must be after start time.",
      path: ["ends_at"],
    });
  }

  if (event.visibility === "private") {
    if (mode === "create" && event.private_password.length < 8) {
      context.addIssue({
        code: "custom",
        message: "Private events require a password of at least 8 characters.",
        path: ["private_password"],
      });
    } else if (
      mode === "update" &&
      event.private_password !== "" &&
      event.private_password.length < 8
    ) {
      context.addIssue({
        code: "custom",
        message: "A new private-event password must be at least 8 characters.",
        path: ["private_password"],
      });
    }
  } else if (event.private_password !== "") {
    context.addIssue({
      code: "custom",
      message: "Only private events may have a private password.",
      path: ["private_password"],
    });
  }

  if (mode === "update") return;

  if (!event.recurrence_rule && event.recurrence_until) {
    context.addIssue({
      code: "custom",
      message: "Choose a repeat interval for this end date.",
      path: ["recurrence_rule"],
    });
  }
  if (event.recurrence_rule && !event.recurrence_until) {
    context.addIssue({
      code: "custom",
      message: "Choose when the recurrence ends.",
      path: ["recurrence_until"],
    });
  }
  if (event.recurrence_rule && event.recurrence_until) {
    const eventEndDate = event.ends_at.slice(0, 10);
    if (event.recurrence_until < eventEndDate) {
      context.addIssue({
        code: "custom",
        message: "Recurrence must end after the first event.",
        path: ["recurrence_until"],
      });
    }

    const startDate = new Date(`${event.starts_at.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(startDate.getTime())) {
      startDate.setUTCFullYear(startDate.getUTCFullYear() + 1);
      if (event.recurrence_until > startDate.toISOString().slice(0, 10)) {
        context.addIssue({
          code: "custom",
          message: "Recurrence cannot extend more than one year.",
          path: ["recurrence_until"],
        });
      }
    }
  }
}

function convertEventTimes<T extends z.infer<typeof eventMutableInputSchema>>(
  event: T,
) {
  const startsAt = localDateTimeToInstant(event.starts_at, event.timezone);
  const endsAt = localDateTimeToInstant(event.ends_at, event.timezone);
  if (!startsAt.success || !endsAt.success) return event;
  return { ...event, starts_at: startsAt.instant, ends_at: endsAt.instant };
}

function addLocalTimeIssue(
  result: ReturnType<typeof localDateTimeToInstant>,
  label: "Start" | "End",
  path: "starts_at" | "ends_at",
  context: z.RefinementCtx,
): void {
  if (result.success || result.reason === "invalid_timezone") return;
  const message =
    result.reason === "nonexistent"
      ? `${label} time does not exist because clocks move forward. Choose another time.`
      : result.reason === "ambiguous"
        ? `${label} time occurs twice because clocks move back. Choose another time.`
        : `Choose a valid local ${label.toLowerCase()} date and time.`;
  context.addIssue({ code: "custom", message, path: [path] });
}

function isHTTPURL(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validIANATimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function normalizedInputValue(input: FormData | object, name: string): string {
  const value =
    input instanceof FormData
      ? input.get(name)
      : name in input
        ? Reflect.get(input, name)
        : undefined;
  return typeof value === "string" ? value.trim() : "";
}

function normalizedInputValues(
  input: FormData | object,
  name: string,
): string[] {
  const values =
    input instanceof FormData
      ? input.getAll(name)
      : name in input
        ? Reflect.get(input, name)
        : [];
  return (Array.isArray(values) ? values : [])
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim());
}

function normalizedCapacity(input: FormData | object): number | undefined {
  const value =
    input instanceof FormData
      ? input.get("capacity")
      : "capacity" in input
        ? Reflect.get(input, "capacity")
        : undefined;
  if (value === undefined || value === null || value === "") return undefined;
  return typeof value === "number" ? value : Number(value);
}

function hasInputField(input: FormData | object, name: string): boolean {
  return input instanceof FormData
    ? input.has(name)
    : Object.prototype.hasOwnProperty.call(input, name);
}

function boundedSearchValue(
  value: unknown,
  schema: z.ZodType<string>,
): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  const parsed = schema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

function validationFailure(
  error: z.ZodError,
  slug?: string,
): Extract<ValidatedServerInput<never>, { valid: false }> {
  const fieldErrors: FormFieldErrors = {};

  for (const issue of error.issues) {
    const field = typeof issue.path[0] === "string" ? issue.path[0] : "_form";
    const messages = fieldErrors[field] ?? [];
    if (!messages.includes(issue.message)) {
      messages.push(issue.message);
    }
    fieldErrors[field] = messages;
  }

  return {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors,
    ...(slug ? { slug } : {}),
  };
}

function validFailureSlug(candidate: unknown): string | undefined {
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !("slug" in candidate)
  ) {
    return undefined;
  }
  const parsed = identifierSchema.safeParse(candidate.slug);
  return parsed.success ? parsed.data : undefined;
}
