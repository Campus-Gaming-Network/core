import * as z from "zod";
import { formatCount } from "../../components/format-count.js";
import {
  accountStatusSchema,
  pageCursorsSchema,
  timestampSchema,
  uuidSchema,
} from "./contracts.js";

/** Why an event or team is hidden, in the Admin API's words. */
export const hideCategoryLabels = {
  offensive: "Offensive or hateful",
  harassment: "Harassment",
  spam: "Spam or scam",
  misleading: "Misleading",
  unsafe: "Unsafe or illegal",
  impersonation: "Impersonation",
  other: "Other",
} as const;
export type HideCategory = keyof typeof hideCategoryLabels;
export const hideCategories = Object.keys(hideCategoryLabels) as [
  HideCategory,
  ...HideCategory[],
];

const hiddenSchema = {
  open_reports: z.number().int().nonnegative(),
  hidden_at: timestampSchema.nullable(),
  hidden_category: z.enum(hideCategories).nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
};

const namedSchema = z.object({ id: uuidSchema, name: z.string() });

const personSchema = z.object({
  user_id: uuidSchema,
  name: z.string(),
  account_status: accountStatusSchema,
});

const eventSummarySchema = z.object({
  id: uuidSchema,
  title: z.string(),
  slug: z.string(),
  visibility: z.string(),
  school: namedSchema,
  creator: personSchema,
  starts_at: timestampSchema,
  ends_at: timestampSchema,
  cancelled_at: timestampSchema.nullable(),
  ...hiddenSchema,
});

const text = z.string().default("");

// Text an organizer or owner typed is shown as plain text, links included.
export const adminEventSchema = eventSummarySchema.extend({
  content: z.object({
    description: z.string(),
    format: z.string(),
    audience: text,
    event_type: text,
    timezone: z.string(),
    location_name: text,
    address: text,
    online_url: text,
    capacity: z.number().int().optional(),
    rsvp_yes_count: z.number().int().nonnegative(),
    interest_count: z.number().int().nonnegative(),
    recurrence_rule: text,
    cost: z.string(),
    payment_note: text,
    payment_url: text,
    host_team: namedSchema.optional(),
    host_club: namedSchema.optional(),
    games: z.array(namedSchema),
    tournament: z
      .object({
        game: namedSchema,
        status: z.string(),
        rules: z.string(),
        prizes: z.string(),
        bracket_url: text,
        entry_count: z.number().int().nonnegative(),
        entrant_cap: z.number().int().optional(),
      })
      .optional(),
  }),
  organizers: z.array(personSchema.extend({ role: z.string() })),
  maybe_count: z.number().int().nonnegative(),
  later_dates: z.number().int().nonnegative(),
  people_told: z.number().int().nonnegative(),
  people_told_with_later_dates: z.number().int().nonnegative(),
});

const teamSummarySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  school: namedSchema.nullable(),
  owner: personSchema,
  member_count: z.number().int().nonnegative(),
  deleted_at: timestampSchema.nullable(),
  ...hiddenSchema,
});

export const adminTeamSchema = teamSummarySchema.extend({
  content: z.object({
    description: z.string(),
    games: z.array(namedSchema),
  }),
  members: z.array(personSchema.extend({ role: z.string() })),
  people_told: z.number().int().nonnegative(),
});

export const eventsPageSchema = z.object({
  events: z.array(eventSummarySchema),
  ...pageCursorsSchema,
});
export const teamsPageSchema = z.object({
  teams: z.array(teamSummarySchema),
  ...pageCursorsSchema,
});

export type EventSummary = z.output<typeof eventSummarySchema>;
export type AdminEvent = z.output<typeof adminEventSchema>;
export type TeamSummary = z.output<typeof teamSummarySchema>;
export type AdminTeam = z.output<typeof adminTeamSchema>;

export const eventStateLabels = {
  active: "Published",
  inactive: "Hidden",
  deleted: "Cancelled",
};
export const teamStateLabels = {
  active: "Published",
  inactive: "Hidden",
  deleted: "Deleted",
};

/** Hidden wins: a cancelled event's page stays up for a day until it is hidden. */
export function eventState(
  event: Pick<EventSummary, "hidden_at" | "cancelled_at">,
): "hidden" | "cancelled" | "published" {
  if (event.hidden_at) return "hidden";
  return event.cancelled_at ? "cancelled" : "published";
}

export function teamState(
  team: Pick<TeamSummary, "hidden_at" | "deleted_at">,
): "hidden" | "deleted" | "published" {
  if (team.hidden_at) return "hidden";
  return team.deleted_at ? "deleted" : "published";
}

// The public site's words for values that do not read as their own name.
const optionLabels: Record<string, string> = {
  lan: "LAN",
  biweekly: "Every two weeks",
  unspecified: "Not specified",
  open: "Open to everyone",
  collegiate: "College students",
  campus: "Host campus only",
  members: "Members only",
};

/** Who a hide form says will get a message, such as "12 people". */
export function peopleTold(count: number): string {
  if (!count) return "nobody";
  return count === 1 ? "1 person" : `${formatCount(count)} people`;
}

/** An event or team option, such as "in_person", as the public site words it. */
export function optionLabel(value: string): string {
  const words = value.replaceAll("_", " ");
  return optionLabels[value] ?? words.charAt(0).toUpperCase() + words.slice(1);
}
