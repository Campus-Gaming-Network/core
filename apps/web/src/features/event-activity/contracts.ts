import { slugSchema } from "../../slug-input.js";
import * as z from "zod";

const identifierSchema = z.string().trim().min(1).max(200);
const cursorSchema = z.string().trim().min(1).max(512);

export const eventUpdatesPreviewSize = 3;
export const eventActivityPageSize = 20;

export const eventActivityActions = [
  "event.created",
  "event.updated",
  "event.cancelled",
  "event.organizer_joined",
  "event.organizer_removed",
  "event.organizer_left",
  "event.creator_transferred",
  "event.match_result",
  "event.match_result_corrected",
  "event.tournament_created",
  "event.tournament_status",
  "event.entry_registered",
  "event.entry_requested",
  "event.entry_approved",
  "event.entry_declined",
  "event.entry_removed",
  "event.entry_withdrawn",
] as const;

/**
 * One changed field of an edit. `before` and `after` are absent for a field
 * the log records as changed only. Their shape depends on the field, so they
 * stay plain JSON here and presentation reads them field by field.
 */
const activityChangeSchema = z.object({
  field: z.string().min(1).max(40),
  before: z.json().optional(),
  after: z.json().optional(),
});

const activityEntrySchema = z.object({
  id: identifierSchema,
  action: z.enum(eventActivityActions),
  occurred_at: z.iso.datetime({ offset: true }),
  visibility: z.enum(["public", "editors"]),
  changes: z.array(activityChangeSchema),
  // Editors only; null for an account deleted since.
  actor: z
    .object({ name: z.string(), public_id: identifierSchema })
    .nullable()
    .optional(),
});

export const eventActivityResponseDtoSchema = z.object({
  entries: z.array(activityEntrySchema),
  next_cursor: cursorSchema.optional(),
});

export const eventActivityInputSchema = z.object({
  slug: slugSchema,
  limit: z.number().int().min(1).max(50),
  after: cursorSchema.optional(),
});

export type EventActivityEntry = z.output<typeof activityEntrySchema>;
export type EventActivityChange = z.output<typeof activityChangeSchema>;
export type EventActivityPage = z.output<typeof eventActivityResponseDtoSchema>;
export type EventActivityInput = z.output<typeof eventActivityInputSchema>;

export type EventActivityResult =
  | { status: "found"; page: EventActivityPage }
  | { status: "not_found" }
  | { status: "unavailable" };

export type EventActivitySearch = { after?: string };

export function validateEventActivitySearch(
  search: Record<string, unknown>,
): EventActivitySearch {
  const after = cursorSchema.safeParse(search.after);
  return after.success ? { after: after.data } : {};
}
