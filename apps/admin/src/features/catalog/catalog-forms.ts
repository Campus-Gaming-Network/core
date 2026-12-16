import * as z from "zod";
import type { CatalogNotice } from "./catalog-notices.js";
import {
  clubLinkTypes,
  clubTypes,
  maximumClubLinks,
  timestampSchema,
  uuidSchema,
  type CatalogFieldErrors,
} from "./contracts.js";
import {
  checkboxValue,
  inputValue,
  inputValues,
  invalid,
} from "./form-input.js";

export const reasonSchema = z
  .string()
  .trim()
  .min(1, "Give a reason for the audit log.")
  .max(1000, "Keep the reason to 1000 characters or fewer.");
export const slugSchema = z
  .string()
  .trim()
  .max(120)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, numbers, and single hyphens.",
  );
const optionalURLSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) => value === "" || /^https?:\/\/[^\s/]+/i.test(value),
    "Enter an http or https URL, or leave it blank.",
  );

const schoolFieldsSchema = z
  .object({
    unitid: z
      .string()
      .trim()
      .regex(/^\d*$/, "Use a positive whole number, or leave it blank."),
    name: z
      .string()
      .trim()
      .min(1, "Name is required.")
      .max(300, "Keep the name to 300 characters or fewer."),
    alias: z
      .string()
      .trim()
      .max(1000, "Keep the alias to 1,000 characters or fewer."),
    short_name: z
      .string()
      .trim()
      .max(40, "Keep the short name to 40 characters or fewer."),
    slug: slugSchema,
    city: z.string().trim().max(100),
    state: z.string().trim().max(80),
    zip: z.string().trim().max(20),
    website_url: optionalURLSchema,
    latitude: z.string().trim(),
    longitude: z.string().trim(),
    is_main_campus: z.boolean(),
    num_branches: z
      .string()
      .trim()
      .regex(/^\d{1,5}$/, "Use a whole number from 0 to 10000."),
    reason: reasonSchema,
  })
  .superRefine((fields, context) => {
    const hasLatitude = fields.latitude !== "";
    const hasLongitude = fields.longitude !== "";
    if (hasLatitude !== hasLongitude) {
      context.addIssue({
        code: "custom",
        path: [hasLatitude ? "longitude" : "latitude"],
        message: "Enter both coordinates, or leave both blank.",
      });
    }
    for (const [field, limit] of [
      ["latitude", 90],
      ["longitude", 180],
    ] as const) {
      const value = fields[field];
      if (value !== "" && !(Math.abs(Number(value)) <= limit)) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `Enter a number from -${limit} to ${limit}.`,
        });
      }
    }
    if (Number(fields.num_branches) > 10000) {
      context.addIssue({
        code: "custom",
        path: ["num_branches"],
        message: "Use a whole number from 0 to 10000.",
      });
    }
  })
  .transform((fields) => ({
    unitid: fields.unitid ? Number(fields.unitid) : null,
    name: fields.name,
    alias: fields.alias,
    short_name: fields.short_name,
    slug: fields.slug,
    city: fields.city,
    state: fields.state,
    zip: fields.zip,
    website_url: fields.website_url,
    latitude: fields.latitude === "" ? null : Number(fields.latitude),
    longitude: fields.longitude === "" ? null : Number(fields.longitude),
    is_main_campus: fields.is_main_campus,
    num_branches: Number(fields.num_branches),
    reason: fields.reason,
  }));

const gameFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(200, "Keep the name to 200 characters or fewer."),
  slug: slugSchema,
  cover_url: optionalURLSchema,
  is_active: z.boolean(),
  reason: reasonSchema,
});

const existingTargetSchema = z.object({
  id: uuidSchema,
  expected_updated_at: timestampSchema,
});
const editTargetSchema = z.union([
  z.object({ id: z.literal(""), expected_updated_at: z.literal("") }),
  existingTargetSchema,
]);

export type SchoolFormInput = z.output<typeof schoolFieldsSchema> &
  z.output<typeof editTargetSchema>;
// Admins edit stored games but never create them: users add games from IGDB.
export type GameFormInput = z.output<typeof gameFieldsSchema> &
  z.output<typeof existingTargetSchema>;

export type Validated<T> =
  | { valid: true; value: T }
  | {
      valid: false;
      id: string;
      message: string;
      fieldErrors: CatalogFieldErrors;
      notice?: CatalogNotice;
    };

export function validateSchoolFormInput(
  input: FormData | object,
): Validated<SchoolFormInput> {
  return validateRecordForm(input, schoolFieldsSchema, {
    unitid: inputValue(input, "unitid"),
    name: inputValue(input, "name"),
    alias: inputValue(input, "alias"),
    short_name: inputValue(input, "short_name"),
    slug: inputValue(input, "slug"),
    city: inputValue(input, "city"),
    state: inputValue(input, "state"),
    zip: inputValue(input, "zip"),
    website_url: inputValue(input, "website_url"),
    latitude: inputValue(input, "latitude"),
    longitude: inputValue(input, "longitude"),
    is_main_campus: checkboxValue(input, "is_main_campus"),
    num_branches: inputValue(input, "num_branches") || "0",
    reason: inputValue(input, "reason"),
  });
}

export function validateGameFormInput(
  input: FormData | object,
): Validated<GameFormInput> {
  return validateRecordForm(
    input,
    gameFieldsSchema,
    {
      name: inputValue(input, "name"),
      slug: inputValue(input, "slug"),
      cover_url: inputValue(input, "cover_url"),
      is_active: checkboxValue(input, "is_active"),
      reason: inputValue(input, "reason"),
    },
    existingTargetSchema,
  );
}

function validateRecordForm<
  TSchema extends z.ZodType<object>,
  TTarget extends z.ZodType<object> = typeof editTargetSchema,
>(
  input: FormData | object,
  fieldsSchema: TSchema,
  candidate: Record<string, unknown>,
  targetSchema: TTarget = editTargetSchema as unknown as TTarget,
): Validated<z.output<TSchema> & z.output<TTarget>> {
  const id = inputValue(input, "id");
  const target = targetSchema.safeParse({
    id,
    expected_updated_at: inputValue(input, "expected_updated_at"),
  });
  const fields = fieldsSchema.safeParse(candidate);
  if (target.success && fields.success) {
    return { valid: true, value: { ...fields.data, ...target.data } };
  }
  return invalid(id, [
    ...(target.success ? [] : target.error.issues),
    ...(fields.success ? [] : fields.error.issues),
  ]);
}

const clubFieldsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(120, "Keep the name to 120 characters or fewer."),
  slug: slugSchema,
  type: z.enum(clubTypes, "Choose student club or university program."),
  summary: z
    .string()
    .trim()
    .max(2000, "Keep the summary to 2,000 characters or fewer."),
  how_to_join: z
    .string()
    .trim()
    .max(2000, "Keep How to join to 2,000 characters or fewer."),
  game_ids: z.array(uuidSchema).max(20, "A club lists at most 20 games."),
  // Game names typed to add, which the server matches to the catalog.
  add_games: z
    .array(z.string().trim().min(1).max(200))
    .max(20, "A club lists at most 20 games."),
  reason: reasonSchema,
});

const clubTargetSchema = z.union([
  // A new club names its school; the school never changes afterwards.
  z.object({
    id: z.literal(""),
    expected_updated_at: z.literal(""),
    school_id: uuidSchema,
  }),
  existingTargetSchema.extend({ school_id: z.literal("") }),
]);

export type ClubFormInput = z.output<typeof clubFieldsSchema> &
  z.output<typeof clubTargetSchema>;

export function validateClubFormInput(
  input: FormData | object,
): Validated<ClubFormInput> {
  const id = inputValue(input, "id");
  const target = clubTargetSchema.safeParse({
    id,
    expected_updated_at: inputValue(input, "expected_updated_at"),
    school_id: inputValue(input, "school_id"),
  });
  const fields = clubFieldsSchema.safeParse({
    name: inputValue(input, "name"),
    slug: inputValue(input, "slug"),
    type: inputValue(input, "type"),
    summary: inputValue(input, "summary"),
    how_to_join: inputValue(input, "how_to_join"),
    game_ids: [...new Set(inputValues(input, "game_ids"))],
    add_games: inputValue(input, "add_games")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
    reason: inputValue(input, "reason"),
  });
  if (target.success && fields.success) {
    return { valid: true, value: { ...fields.data, ...target.data } };
  }
  return invalid(id, [
    ...(target.success ? [] : target.error.issues),
    ...(fields.success ? [] : fields.error.issues),
  ]);
}

const clubLinkSchema = z.object({
  type: z.enum(clubLinkTypes, "Choose website, Discord, or social."),
  label: z
    .string()
    .trim()
    .min(1, "Give each link a label.")
    .max(60, "Keep labels to 60 characters or fewer."),
  url: z
    .string()
    .trim()
    .max(500, "Keep links to 500 characters or fewer.")
    .refine(
      (value) => /^https?:\/\/[^\s/]+/i.test(value),
      "Enter an http or https URL.",
    ),
});

export type ClubLinksInput = {
  links: z.output<typeof clubLinkSchema>[];
  reason: string;
} & z.output<typeof existingTargetSchema>;

/**
 * The links form lists numbered rows (`link_type_0`, `link_label_0`,
 * `link_url_0`, …). A row with no label and no URL is left out; the rest
 * keep their order. Errors name the row's field, such as `link_url_2`.
 */
export function validateClubLinksInput(
  input: FormData | object,
): Validated<ClubLinksInput> {
  const id = inputValue(input, "id");
  const issues: z.core.$ZodIssue[] = [];
  const links: z.output<typeof clubLinkSchema>[] = [];
  for (let index = 0; index < maximumClubLinks; index++) {
    const row = {
      type: inputValue(input, `link_type_${index}`) || "website",
      label: inputValue(input, `link_label_${index}`),
      url: inputValue(input, `link_url_${index}`),
    };
    if (!row.label && !row.url) continue;
    const parsed = clubLinkSchema.safeParse(row);
    if (parsed.success) {
      links.push(parsed.data);
      continue;
    }
    for (const issue of parsed.error.issues) {
      issues.push({
        ...issue,
        path: [`link_${String(issue.path[0])}_${index}`],
      });
    }
  }
  const target = existingTargetSchema.safeParse({
    id,
    expected_updated_at: inputValue(input, "expected_updated_at"),
  });
  const reason = reasonSchema.safeParse(inputValue(input, "reason"));
  if (target.success && reason.success && issues.length === 0) {
    return {
      valid: true,
      value: { ...target.data, links, reason: reason.data },
    };
  }
  return invalid(id, [
    ...(target.success ? [] : target.error.issues),
    ...(reason.success
      ? []
      : reason.error.issues.map((issue) => ({ ...issue, path: ["reason"] }))),
    ...issues,
  ]);
}

// Named catalog commands. Each maps to one Admin API operation; there is no
// generic record editor. Destructive and high-risk commands require an
// explicit confirmation, and the step-up commands also need recent
// authentication, which the Go API enforces.
