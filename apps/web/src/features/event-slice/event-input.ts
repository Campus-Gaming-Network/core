import * as z from "zod";
import { submittedGameIDs } from "../game-picker/contracts.js";
import {
  createEventMutationInputSchema,
  eventInterestInputSchema,
  eventSlugInputSchema,
  identifierSchema,
  loginInputSchema,
  reportEventInputSchema,
  rsvpEventInputSchema,
  unlockEventInputSchema,
  updateEventMutationInputSchema,
  type CreateEventInput,
  type CreateEventPayload,
  type EventInterestInput,
  type EventMutationPayload,
  type EventSlugInput,
  type FormFieldErrors,
  type LoginInput,
  type RSVPEventInput,
  type ReportEventInput,
  type UnlockEventInput,
  type UpdateEventInput,
} from "./contracts.js";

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
    game_ids: submittedGameIDs((field) => normalizedInputValues(input, field)),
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

export function boundedSearchValue(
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
