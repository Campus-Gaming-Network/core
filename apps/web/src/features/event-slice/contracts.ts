import { slugSchema } from "../../slug-input.js";
import * as z from "zod";
import { tournamentDtoSchema } from "../tournament-registration/contracts.js";
import {
  otherGameSchema,
  pickedIGDBGameIDsSchema,
} from "../game-picker/contracts.js";
import type { WithSchoolLogo } from "../school-slice/contracts.js";
import { localDateTimeToInstant } from "./event-time.js";

export const identifierSchema = z.string().trim().min(1).max(200);
const timestampSchema = z.iso.datetime({ offset: true });
const nonNegativeIntegerSchema = z.number().int().nonnegative();
export const eventFilterSchema = z.string().trim().min(1).max(200);
export const eventCursorSchema = z.string().trim().min(1).max(1024);
export const eventSchoolQuerySchema = z.string().trim().min(1).max(120);
export const eventGameQuerySchema = z.string().trim().min(1).max(100);
// The title keyword: spaces collapse, and the API's 100-character bound.
export const eventKeywordSchema = z
  .string()
  .transform((value) => value.trim().split(/\s+/).join(" "))
  .pipe(z.string().min(1).max(100));
// PostgreSQL has no year 0000, though the ISO format allows it.
export const eventDateSchema = z.iso
  .date()
  .refine((date) => !date.startsWith("0000-"));
const idempotencyKeySchema = z.uuid("Reload the page and try again.");

const eventRSVPSchema = z.enum(["yes", "maybe", "no"]);
export const eventFormatSchema = z.enum(["online", "in_person", "hybrid"]);
export const eventAudienceSchema = z.enum(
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

const gameSummaryDtoSchema = z.object({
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

/** The viewer's own tournament entry, on list rows for a signed-in viewer. */
export const viewerEntryStatusSchema = z
  .enum(["registered", "pending"])
  .optional();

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
  viewer_entry_status: viewerEntryStatusSchema,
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

export const eventStateSchema = z.string().regex(/^[A-Z]{2}$/);

export const eventsBrowseInputSchema = z.object({
  // The default order, soonest first, is left out.
  sort: z.literal("recent").optional(),
  game: eventFilterSchema.optional(),
  school: eventFilterSchema.optional(),
  // The host school's two-letter state code.
  state: eventStateSchema.optional(),
  format: eventFormatSchema.optional(),
  audience: eventAudienceSchema.optional(),
  type: eventTypeSchema.optional(),
  cost: z.literal("free").optional(),
  repeats: z.literal("hide").optional(),
  // Only events at the viewer's home school and the schools they follow.
  followed: z.literal("only").optional(),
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

export const loginInputSchema = z.object({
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

export const unlockEventInputSchema = eventSlugInputSchema.extend({
  password: z
    .string()
    .trim()
    .min(8, "Password must be at least 8 characters.")
    .max(256, "Password must be 256 characters or fewer."),
});

export const rsvpEventInputSchema = eventSlugInputSchema.extend({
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

export const createEventMutationInputSchema = createEventInputSchema
  .superRefine((event, context) => validateEventForm(event, context, "create"))
  // "Repeat until" is hidden while the event does not repeat; a date left in
  // it from an earlier choice is not sent.
  .transform((event) =>
    event.recurrence_rule ? event : { ...event, recurrence_until: undefined },
  )
  .transform(convertEventTimes);

export const updateEventMutationInputSchema = updateEventInputSchema
  .superRefine((event, context) => validateEventForm(event, context, "update"))
  .transform((event) =>
    convertEventTimes(eventMutableInputSchema.parse(event)),
  );

export const reportEventInputSchema = eventSlugInputSchema.extend({
  reason: requiredText("Reason", 2000),
  idempotency_key: idempotencyKeySchema,
});

export const eventInterestInputSchema = eventSlugInputSchema.extend({
  interested: z.boolean(),
});

export const eventFormPageInputSchema = z.object({
  schoolQuery: z.string().trim().max(120),
});

export const eventFormViewerDtoSchema = z.object({
  id: identifierSchema,
  home_school_id: identifierSchema.optional(),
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
  /** The zone the viewer chose in settings; event times are shown in it. */
  timeZone?: string;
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

export type EventsViewerHomeSchool = {
  name: string;
  slug: string;
  state?: string;
};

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
