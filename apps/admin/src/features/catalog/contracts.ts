import * as z from "zod";
import { catalogNotices, type CatalogNotice } from "./catalog-notices.js";
import { firstString } from "./form-input.js";

export const uuidSchema = z.string().uuid();
export const timestampSchema = z.iso.datetime({ offset: true });
const cursorSchema = z.string().trim().min(1).max(2048);
export const pageCursorsSchema = {
  next_cursor: z.string().max(2048),
  previous_cursor: z.string().max(2048),
};

export const adminSchoolSchema = z.object({
  id: uuidSchema,
  unitid: z.number().int().positive().nullable(),
  name: z.string().max(300),
  // A seeded alias lists every name people search for and can pass 500.
  alias: z.string().max(1000),
  short_name: z.string().max(40),
  slug: z.string().max(120),
  city: z.string().max(100),
  state: z.string().max(80),
  zip: z.string().max(20),
  website_url: z.string().max(2048),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  is_main_campus: z.boolean(),
  num_branches: z.number().int().nonnegative(),
  logo_url: z.string().max(2048),
  is_active: z.boolean(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  deleted_at: timestampSchema.nullable(),
});

export const adminSchoolDetailSchema = adminSchoolSchema.extend({
  // Where the main site's bundled logo lives in the logo bucket. Present
  // whether or not the school has an upload.
  bundled_logo_url: z.string().max(2048).optional(),
});

export const adminGameSchema = z.object({
  id: uuidSchema,
  name: z.string().max(200),
  slug: z.string().max(120),
  cover_url: z.string().max(2048).optional(),
  is_active: z.boolean(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  deleted_at: timestampSchema.nullable(),
  // Null for a game that was not imported from IGDB.
  igdb_id: z.number().int().positive().nullable(),
  last_synced_at: timestampSchema.nullable(),
  has_cover: z.boolean(),
  // A game a user typed in. It is usable on events and teams while hidden.
  user_submitted: z.boolean(),
});

// A stored cover, sent as base64 so the console renders it from its own page.
export const gameCoverSchema = z.object({
  content_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z
    .string()
    .max(140_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});

export const accountStatusSchema = z.enum(["active", "suspended", "deleted"]);

export const adminUserSchema = z.object({
  id: uuidSchema,
  email: z.string().max(320),
  name: z.string().max(200),
  home_school_id: z.string().max(64),
  home_school_name: z.string().max(200).optional(),
  email_verified_at: timestampSchema.nullable(),
  verification_level: z.string().max(40),
  account_status: accountStatusSchema,
  created_at: timestampSchema,
  updated_at: timestampSchema,
  deleted_at: timestampSchema.nullable(),
  site_admin: z.boolean(),
  school_admin_count: z.number().int().nonnegative(),
});

export const schoolGrantSchema = z.object({
  id: uuidSchema,
  school_id: uuidSchema,
  user_id: uuidSchema,
  user_name: z.string(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  revoked_at: timestampSchema.nullable(),
});

export const siteGrantSchema = z.object({
  id: uuidSchema,
  user_id: uuidSchema,
  user_name: z.string().optional(),
  role: z.literal("site_admin"),
  granted_by_user_id: uuidSchema.optional(),
  grant_reason: z.string().max(1000),
  granted_at: timestampSchema,
  revoked_at: timestampSchema.optional(),
  revoked_by_user_id: uuidSchema.optional(),
  revoke_reason: z.string().max(1000).optional(),
});

export const auditMetadataSchema = z
  .object({
    operator_reason: z.string().max(1000).optional(),
    resolution_note_changed: z.boolean().optional(),
    edited_fields: z.array(z.string().max(64)).max(32).optional(),
  })
  .nullish();

export const catalogAuditEntrySchema = z
  .object({
    id: uuidSchema,
    actor_user_id: uuidSchema.optional(),
    actor_name: z.string().optional(),
    action: z.enum([
      "school.created",
      "school.updated",
      "school.deactivated",
      "school.reactivated",
      "school.deleted",
      "school.logo_updated",
      "school.logo_removed",
      "school_admin.granted",
      "school_admin.revoked",
      "game.created",
      "game.updated",
      "game.deleted",
      "game.imported",
      "game.refreshed",
      "user.suspended",
      "user.reactivated",
      "user.trust_changed",
      "user.password_changed",
      "user.email_changed",
      "site_role_grant.bootstrapped",
      "site_role_grant.granted",
      "site_role_grant.revoked",
      "club.created",
      "club.updated",
      "club.links_replaced",
      "club.hidden",
      "club.unhidden",
      "club.checked",
      "club.profile_edited",
      "club.links_edited",
      "club.editor_invited",
      "club.editor_invite_revoked",
      "club.editor_added",
      "club.member_removed",
      "club.member_left",
      "club.ownership_offered",
      "club.ownership_offer_cancelled",
      "club.ownership_transferred",
      "club_claim.approved",
      "club_claim.rejected",
      "event.hidden",
      "event.unhidden",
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
      "team.hidden",
      "team.unhidden",
    ]),
    before: z.unknown(),
    after: z.unknown(),
    metadata: auditMetadataSchema,
    created_at: timestampSchema,
  })
  // The browser receives which fields changed and the operator's reason, not
  // the audited values themselves.
  .transform(({ before, after, metadata, ...entry }) => ({
    ...entry,
    reason: metadata?.operator_reason ?? "",
    changed_fields: changedFields(before, after, metadata?.edited_fields),
  }));

// Timestamps a write sets on its own. They change with every edit, so they
// say nothing about what the admin changed. An entry's ID is not a field.
const bookkeepingFields = new Set([
  "updated_at",
  "retention_started_at",
  "entry_id",
]);

export function changedFields(
  before: unknown,
  after: unknown,
  editedFields: string[] = [],
): string[] {
  const previous = auditState(before);
  const next = auditState(after);
  return [
    ...new Set([
      ...[...Object.keys(previous), ...Object.keys(next)].filter(
        (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
      ),
      ...editedFields,
    ]),
  ].filter((key) => !bookkeepingFields.has(key));
}

function auditState(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const clubTypes = ["student_club", "university_program"] as const;
export const clubTypeLabels: Record<(typeof clubTypes)[number], string> = {
  student_club: "Student club",
  university_program: "University program",
};
export const clubLinkTypes = ["website", "discord", "social"] as const;
export const clubLinkTypeLabels: Record<
  (typeof clubLinkTypes)[number],
  string
> = { website: "Website", discord: "Discord", social: "Social" };
/** The most links and games a club form offers, matching the Admin API. */
export const maximumClubLinks = 10;

export const adminClubSchema = z.object({
  id: uuidSchema,
  name: z.string().max(120),
  slug: z.string().max(120),
  type: z.enum(clubTypes),
  summary: z.string().max(2000),
  how_to_join: z.string().max(2000),
  school: z.object({
    id: uuidSchema,
    name: z.string().max(300),
    slug: z.string().max(120),
    city: z.string().max(100).optional(),
    state: z.string().max(80).optional(),
  }),
  games: z.array(
    z.object({
      id: uuidSchema,
      name: z.string().max(200),
      slug: z.string().max(120),
    }),
  ),
  links: z.array(
    z.object({
      type: z.enum(clubLinkTypes),
      label: z.string().max(60),
      url: z.string().max(500),
    }),
  ),
  // True for a published club, so the shared state badge reads it.
  is_active: z.boolean(),
  claimed: z.boolean(),
  // On the detail only: everyone in the club, owners first.
  members: z
    .array(
      z.object({
        user_id: uuidSchema,
        name: z.string().max(200),
        role: z.enum(["owner", "editor", "member"]),
        joined_at: timestampSchema,
      }),
    )
    .optional(),
  confirmed_at: timestampSchema.nullable(),
  confirmed_source: z.enum(["club", "cgn"]).nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  deleted_at: timestampSchema.nullable(),
});

export const clubsPageSchema = z.object({
  clubs: z.array(adminClubSchema),
  ...pageCursorsSchema,
});

export const clubClaimStatuses = ["pending", "approved", "rejected"] as const;

const clubClaimSummarySchema = z.object({
  id: uuidSchema,
  kind: z.enum(["claim", "request"]),
  club_id: uuidSchema.nullable(),
  // The club's current name, or the name a request asked for.
  club_name: z.string().max(120),
  school: z.object({
    id: uuidSchema,
    name: z.string().max(300),
    slug: z.string().max(120),
  }),
  applicant_user_id: uuidSchema,
  applicant_name: z.string().max(200),
  status: z.enum(clubClaimStatuses),
  created_at: timestampSchema,
  updated_at: timestampSchema,
});

export const adminClubClaimSchema = clubClaimSummarySchema.extend({
  requested_name: z.string().max(120).nullable(),
  requested_type: z.enum(clubTypes).nullable(),
  club_slug: z.string().max(120).nullable(),
  club_claimed: z.boolean(),
  applicant_email: z.string().max(320),
  evidence_text: z.string().max(2000),
  evidence_url: z.string().max(500),
  reviewer_user_id: uuidSchema.nullable(),
  reviewer_name: z.string().max(200).nullable(),
  review_note: z.string().max(1000).nullable(),
  reviewed_at: timestampSchema.nullable(),
  other_pending_claims: z.array(clubClaimSummarySchema),
});

export const clubClaimsPageSchema = z.object({
  claims: z.array(clubClaimSummarySchema),
  ...pageCursorsSchema,
});

export const schoolsPageSchema = z.object({
  schools: z.array(adminSchoolSchema),
  ...pageCursorsSchema,
});
export const gamesPageSchema = z.object({
  games: z.array(adminGameSchema),
  ...pageCursorsSchema,
});
export const usersPageSchema = z.object({
  users: z.array(adminUserSchema),
  ...pageCursorsSchema,
});
export const schoolGrantsPageSchema = z.object({
  grants: z.array(schoolGrantSchema),
  ...pageCursorsSchema,
});
export const siteGrantsPageSchema = z.object({
  grants: z.array(siteGrantSchema),
  ...pageCursorsSchema,
});
export const catalogAuditPageSchema = z.object({
  audit_entries: z.array(catalogAuditEntrySchema),
  ...pageCursorsSchema,
});

export type AdminSchool = z.output<typeof adminSchoolSchema>;
export type AdminClub = z.output<typeof adminClubSchema>;
export type ClubClaimSummary = z.output<typeof clubClaimSummarySchema>;
export type AdminClubClaim = z.output<typeof adminClubClaimSchema>;
export type AdminGame = z.output<typeof adminGameSchema>;
export type AdminUser = z.output<typeof adminUserSchema>;
export type SchoolGrant = z.output<typeof schoolGrantSchema>;
export type SiteGrant = z.output<typeof siteGrantSchema>;
export type CatalogAuditEntry = z.output<typeof catalogAuditEntrySchema>;
export type CatalogAuditPage = z.output<typeof catalogAuditPageSchema>;
export type CatalogFieldErrors = Record<string, string[] | undefined>;

// Every list accepts a literal prefix search, a state filter, and one opaque
// cursor direction.
export const catalogListKinds = {
  schools: ["active", "inactive", "deleted"],
  games: ["active", "inactive", "deleted"],
  users: ["active", "suspended", "deleted"],
  club_claims: clubClaimStatuses,
  "site-admins": ["active", "revoked"],
  clubs: ["active", "inactive"],
  events: ["active", "inactive", "deleted"],
  teams: ["active", "inactive", "deleted"],
} as const;
export type CatalogListKind = keyof typeof catalogListKinds;

export const userRoleFilters = ["site_admin", "school_admin"] as const;
export const verificationFilters = [
  "basic",
  "verified",
  "staff_faculty",
] as const;

export const eventTimeFilters = ["upcoming", "past"] as const;

const verificationLabels: Record<string, string> = {
  basic: "Basic",
  verified: "Verified",
  staff_faculty: "Staff or faculty",
};

export function verificationLabel(level: string): string {
  return verificationLabels[level] ?? level.replaceAll("_", " ");
}

export type CatalogSearch = {
  q?: string;
  state?: string;
  region?: string;
  role?: (typeof userRoleFilters)[number];
  verification?: (typeof verificationFilters)[number];
  /** Clubs: the ID of the school whose clubs are listed. */
  school?: string;
  /** Events and teams: the ID of the user who created or owns them. */
  owner?: string;
  when?: (typeof eventTimeFilters)[number];
  after?: string;
  before?: string;
};

export const catalogBrowseInputSchema = z.object({
  q: z.string().trim().min(2).max(100).optional(),
  state: z.string().max(20).optional(),
  region: z.string().max(40).optional(),
  role: z.enum(userRoleFilters).optional(),
  verification: z.enum(verificationFilters).optional(),
  school: uuidSchema.optional(),
  owner: uuidSchema.optional(),
  when: z.enum(eventTimeFilters).optional(),
  after: cursorSchema.optional(),
  before: cursorSchema.optional(),
});

export function validateCatalogSearch(kind: CatalogListKind) {
  return (search: Record<string, unknown>): CatalogSearch => {
    const q = firstString(search.q).trim();
    const state = firstString(search.state);
    const after = firstString(search.after);
    const before = firstString(search.before);
    const states: readonly string[] = catalogListKinds[kind];
    const region = firstString(search.region).trim().toUpperCase();
    const role = userRoleFilters.find(
      (value) => value === firstString(search.role),
    );
    const verification = verificationFilters.find(
      (value) => value === firstString(search.verification),
    );
    const school = firstString(search.school);
    const owner = firstString(search.owner);
    const when = eventTimeFilters.find(
      (value) => value === firstString(search.when),
    );
    const accepted: CatalogSearch = {
      ...(q.length >= 2 && q.length <= 100 ? { q } : {}),
      ...(states.includes(state) ? { state } : {}),
      ...(kind === "schools" && /^[A-Z]{2}$/.test(region) ? { region } : {}),
      ...(kind === "users" && role ? { role } : {}),
      ...(kind === "users" && verification ? { verification } : {}),
      ...(kind === "clubs" && uuidPattern.test(school) ? { school } : {}),
      ...((kind === "events" || kind === "teams") && uuidPattern.test(owner)
        ? { owner }
        : {}),
      ...(kind === "events" && when ? { when } : {}),
      ...(after && !before && after.length <= 2048 ? { after } : {}),
      ...(before && !after && before.length <= 2048 ? { before } : {}),
    };
    // The router keeps a raw value this leaves out, such as the empty `q` a
    // blank search box submits, and the list operation then rejects it. Clear
    // each rejected value by name.
    const rejected = Object.fromEntries(
      [...catalogFilterKeys, "after", "before"]
        .filter((key) => key in search && !(key in accepted))
        .map((key) => [key, undefined]),
    );
    return { ...rejected, ...accepted };
  };
}

const catalogFilterKeys = [
  "q",
  "state",
  "region",
  "role",
  "verification",
  "school",
  "owner",
  "when",
] as const satisfies readonly (keyof CatalogSearch)[];

/** The link to another page of a list, keeping every filter in `search`. */
export function catalogPageURL(
  path: string,
  search: CatalogSearch,
  direction: "after" | "before",
  cursor: string,
): string {
  const query = new URLSearchParams();
  for (const key of catalogFilterKeys) {
    const value = search[key];
    if (value) query.set(key, value);
  }
  query.set(direction, cursor);
  return `${path}?${query.toString()}`;
}

export type CatalogDetailSearch = {
  audit_after?: string;
  audit_before?: string;
  notice?: CatalogNotice;
};

export function validateCatalogDetailSearch(
  search: Record<string, unknown>,
): CatalogDetailSearch {
  const after = firstString(search.audit_after);
  const before = firstString(search.audit_before);
  const notice = firstString(search.notice);
  return {
    ...(after && !before && after.length <= 2048 ? { audit_after: after } : {}),
    ...(before && !after && before.length <= 2048
      ? { audit_before: before }
      : {}),
    ...(Object.hasOwn(catalogNotices, notice)
      ? { notice: notice as CatalogNotice }
      : {}),
  };
}

export const catalogDetailInputSchema = z.object({
  // Any ID is passed on; the API answers 404 for one that is not a record.
  id: z.string().min(1).max(100),
  audit_after: cursorSchema.optional(),
  audit_before: cursorSchema.optional(),
});

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
