import { slugSchema } from "../../slug-input.js";
import {
  reportContentNoticeKey,
  type ReportContentNotice,
} from "../content-report/contracts.js";
import * as z from "zod";
import {
  noGameChosenMessage,
  otherGameSchema,
  pickedIGDBGameIDsSchema,
} from "../game-picker/contracts.js";
import { pageNoticeKey } from "../../components/page-notice.js";
import type { GameFilterChoices } from "../game-picker/contracts.js";
import type {
  SchoolFilterChoices,
  WithSchoolLogo,
} from "../school-slice/contracts.js";
import {
  editTeamNotices,
  teamDetailNotices,
  teamBrowseNotices,
  type EditTeamNotice,
  type TeamDetailNotice,
  type TeamBrowseNotice,
} from "./presentation.js";

const identifierSchema = z.string().trim().min(1).max(200);
const nonNegativeIntegerSchema = z.number().int().nonnegative();
const filterSchema = z.string().trim().max(200);
// The school search API rejects queries longer than this.
const schoolQuerySchema = z.string().trim().max(120);
const cursorSchema = z.string().trim().max(2048);

export const teamsPageSize = 25;

export const teamRoleSchema = z.enum(["owner", "captain", "member"]);

const schoolSummaryDtoSchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
  city: z.string().optional(),
  state: z.string().optional(),
});

export const gameSummaryDtoSchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
  // Whether the site serves the game's cover; team rows show the first one.
  has_cover: z.boolean().optional(),
});

// The catalog list for the team form's game field: a game also says, through
// `cover_url`, whether the site serves its cover.
const catalogGameDtoSchema = gameSummaryDtoSchema.extend({
  cover_url: z.string().optional(),
});

/** Public team fields allowed to cross the Start loader boundary. */
export const teamDtoSchema = z.object({
  id: identifierSchema,
  name: z.string(),
  slug: identifierSchema,
  description: z.string(),
  member_count: nonNegativeIntegerSchema,
  school: schoolSummaryDtoSchema.optional(),
  games: z.array(gameSummaryDtoSchema),
});

const teamMemberDtoSchema = z.object({
  user_id: identifierSchema,
  name: z.string(),
  role: teamRoleSchema,
});

/**
 * The detail endpoint may add viewer-specific role and roster data. The
 * operation exposes the minimal roster only when the API-derived role is
 * owner; Zod strips owner IDs, member account data, and all other additions.
 */
export const teamDetailResponseDtoSchema = teamDtoSchema.extend({
  viewer_role: teamRoleSchema.optional(),
  members: z.array(teamMemberDtoSchema).optional(),
});

export const teamsResponseDtoSchema = z.object({
  teams: z.array(teamDtoSchema),
  // Optional so the page still works against an API that does not count.
  count: nonNegativeIntegerSchema.optional(),
  count_capped: z.boolean().optional(),
  limit: nonNegativeIntegerSchema,
  has_more: z.boolean(),
  has_previous: z.boolean(),
  next_cursor: z.string().min(1).optional(),
  previous_cursor: z.string().min(1).optional(),
});

export const gamesResponseDtoSchema = z.object({
  games: z.array(gameSummaryDtoSchema),
});

export const catalogGamesResponseDtoSchema = z.object({
  games: z.array(catalogGameDtoSchema),
});

export const schoolsResponseDtoSchema = z.object({
  schools: z.array(schoolSummaryDtoSchema),
  limit: nonNegativeIntegerSchema,
  offset: nonNegativeIntegerSchema,
  has_more: z.boolean(),
});

export const teamsBrowseInputSchema = z.object({
  // The default order, newest first, is left out.
  sort: z.literal("name").optional(),
  game: filterSchema,
  school: filterSchema,
  after: cursorSchema,
  before: cursorSchema,
});

export const teamsBrowsePageInputSchema = teamsBrowseInputSchema.extend({
  schoolQuery: schoolQuerySchema,
  gameQuery: z.string().trim().max(100),
});

export const teamSlugInputSchema = z.object({ slug: slugSchema });

const teamNameSchema = z
  .string()
  .trim()
  .min(1, "Team name is required.")
  .max(120, "Team name must be 120 characters or fewer.");
const teamDescriptionSchema = z
  .string()
  .trim()
  .max(5000, "Description must be 5000 characters or fewer.");
const teamPasswordSchema = z
  .string()
  .trim()
  .min(8, "Password must be at least 8 characters.")
  .max(200, "Password must be 200 characters or fewer.");

const teamDetailsShape = {
  name: teamNameSchema,
  description: teamDescriptionSchema,
  school_id: z.string().trim().max(200),
  game_ids: z.array(identifierSchema).max(25, "Choose 25 games or fewer."),
  igdb_game_ids: pickedIGDBGameIDsSchema,
  other_game: otherGameSchema,
};

function requireAGame(
  team: { game_ids: string[]; igdb_game_ids: number[]; other_game: string },
  context: z.RefinementCtx,
) {
  if (
    team.game_ids.length + team.igdb_game_ids.length === 0 &&
    team.other_game === ""
  ) {
    context.addIssue({
      code: "custom",
      message: noGameChosenMessage,
      path: ["game_ids"],
    });
  }
}

const createTeamInputSchema = z
  .object({
    ...teamDetailsShape,
    password: teamPasswordSchema,
    idempotency_key: z.uuid("Reload the page and try again."),
  })
  .superRefine(requireAGame);

const editTeamInputSchema = teamSlugInputSchema
  .extend(teamDetailsShape)
  .superRefine(requireAGame);

const resetTeamPasswordInputSchema = teamSlugInputSchema.extend({
  password: teamPasswordSchema,
});

const joinTeamInputSchema = teamSlugInputSchema.extend({
  password: teamPasswordSchema,
});

const setTeamCaptainInputSchema = teamSlugInputSchema.extend({
  user_id: identifierSchema,
  captain: z.boolean(),
});

const transferTeamOwnershipInputSchema = teamSlugInputSchema.extend({
  new_owner_user_id: identifierSchema,
});

const removeTeamMemberInputSchema = teamSlugInputSchema.extend({
  user_id: identifierSchema,
});

export const newTeamPageInputSchema = z.object({
  schoolQuery: filterSchema,
});

export const editTeamPageInputSchema = teamSlugInputSchema.extend({
  schoolQuery: filterSchema,
});

export const teamMutationResponseDtoSchema = z.object({
  slug: identifierSchema,
});

export type TeamDTO = z.output<typeof teamDtoSchema> & {
  school?: WithSchoolLogo<z.output<typeof schoolSummaryDtoSchema>>;
};
export type TeamRole = z.output<typeof teamRoleSchema>;
export type GameSummaryDTO = z.output<typeof gameSummaryDtoSchema>;
export type SchoolSummaryDTO = z.output<typeof schoolSummaryDtoSchema>;
export type TeamMemberDTO = z.output<typeof teamMemberDtoSchema>;
export type TeamsBrowseInput = z.output<typeof teamsBrowseInputSchema>;
export type TeamsBrowsePageInput = z.output<typeof teamsBrowsePageInputSchema>;
export type CreateTeamInput = z.output<typeof createTeamInputSchema>;
export type CreateTeamFormInput = z.input<typeof createTeamInputSchema>;
export type JoinTeamInput = z.output<typeof joinTeamInputSchema>;
export type SetTeamCaptainInput = z.output<typeof setTeamCaptainInputSchema>;
export type TransferTeamOwnershipInput = z.output<
  typeof transferTeamOwnershipInputSchema
>;
export type LeaveTeamInput = z.output<typeof teamSlugInputSchema>;
export type RemoveTeamMemberInput = z.output<
  typeof removeTeamMemberInputSchema
>;
export type NewTeamPageInput = z.output<typeof newTeamPageInputSchema>;
export type EditTeamPageInput = z.output<typeof editTeamPageInputSchema>;
export type EditTeamInput = z.output<typeof editTeamInputSchema>;
export type EditTeamFormInput = z.input<typeof editTeamInputSchema>;
export type ResetTeamPasswordInput = z.output<
  typeof resetTeamPasswordInputSchema
>;

export type EditTeamPageResult =
  | {
      status: "ready";
      team: TeamDTO;
      games: GameSummaryDTO[];
      schools: SchoolSummaryDTO[];
      schoolSearchFailed: boolean;
    }
  | { status: "forbidden"; team: TeamDTO }
  | { status: "unauthenticated" }
  | { status: "not_found" }
  | { status: "error" };

export type EditTeamSearch = {
  school_q?: string;
  team?: EditTeamNotice;
};

export type TeamsSearch = {
  /** The default order, newest first, is left out. */
  sort?: "name";
  game?: string;
  school?: string;
  /** Searches schools for the no-JavaScript school selector. */
  school_q?: string;
  /** Searches games for the no-JavaScript game filter. */
  game_q?: string;
  after?: string;
  before?: string;
  team?: TeamBrowseNotice;
};

type TeamDetailSearch = {
  team?: TeamDetailNotice;
  report?: ReportContentNotice;
};

type NewTeamSearch = {
  school_q?: string;
  team?: "create-failed";
};

export type TeamsBrowseResult = z.output<typeof teamsResponseDtoSchema> & {
  teamsUnavailable: boolean;
};

export type TeamsBrowsePageResult = TeamsBrowseResult &
  SchoolFilterChoices &
  GameFilterChoices;

export type TeamDetailResult =
  | {
      status: "found";
      team: TeamDTO;
      viewerRole?: TeamRole;
      ownerRoster?: TeamMemberDTO[];
    }
  | { status: "not_found" }
  | { status: "error"; message: "Team details are unavailable." };

export type TeamViewerState = "anonymous" | "non_member" | TeamRole;

export type NewTeamPageResult =
  | {
      status: "ready";
      defaultSchoolID: string;
      /** Left out when the viewer's home school could not be read. */
      defaultSchool?: SchoolSummaryDTO;
      games: GameSummaryDTO[];
      schools: SchoolSummaryDTO[];
      schoolSearchFailed: boolean;
    }
  | { status: "unauthenticated" }
  | { status: "error"; message: "Team creation is unavailable." };

export type TeamMutationResult =
  | { status: "success"; redirectTo: string }
  | { status: "error"; message: string; fieldErrors?: TeamFieldErrors };

type TeamFieldErrors = Record<string, string[] | undefined>;

type ValidatedTeamInput<T> =
  | { valid: true; value: T }
  | {
      valid: false;
      message: "Check the highlighted fields and try again.";
      fieldErrors: TeamFieldErrors;
      slug?: string;
    };

export function validateTeamsSearch(
  search: Record<string, unknown>,
): TeamsSearch {
  const game = tolerantSearchValue(search.game, 200);
  const school = tolerantSearchValue(search.school, 200);
  const schoolQuery = tolerantSearchValue(search.school_q, 120);
  const gameQuery = tolerantSearchValue(search.game_q, 100);
  const after = tolerantSearchValue(search.after, 2048);
  const before = tolerantSearchValue(search.before, 2048);
  const team = pageNoticeKey(teamBrowseNotices, search.team);

  return {
    ...(search.sort === "name" ? { sort: "name" as const } : {}),
    ...(game ? { game } : {}),
    ...(school ? { school } : {}),
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(gameQuery ? { game_q: gameQuery } : {}),
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
    ...(team ? { team } : {}),
  };
}

export function teamsBrowseInput(search: TeamsSearch): TeamsBrowseInput {
  return {
    ...(search.sort ? { sort: search.sort } : {}),
    game: search.game ?? "",
    school: search.school ?? "",
    after: search.after ?? "",
    before: search.before ?? "",
  };
}

export function teamsBrowsePageInput(
  search: TeamsSearch,
): TeamsBrowsePageInput {
  return {
    ...teamsBrowseInput(search),
    schoolQuery: search.school_q ?? "",
    gameQuery: search.game_q ?? "",
  };
}

export function validateTeamDetailSearch(
  search: Record<string, unknown>,
): TeamDetailSearch {
  const team = pageNoticeKey(teamDetailNotices, search.team);
  const report = reportContentNoticeKey(search);
  return { ...(team ? { team } : {}), ...(report ? { report } : {}) };
}

export function validateNewTeamSearch(
  search: Record<string, unknown>,
): NewTeamSearch {
  const schoolQuery = tolerantSearchValue(search.school_q, 200);
  const team = tolerantSearchValue(search.team, 64);
  return {
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(team === "create-failed" ? { team } : {}),
  };
}

export function validateCreateTeamServerInput(
  input: CreateTeamFormInput | FormData,
): ValidatedTeamInput<CreateTeamInput> {
  const candidate = {
    name: inputValue(input, "name"),
    description: inputValue(input, "description"),
    school_id: inputValue(input, "school_id"),
    game_ids: inputValues(input, "game_ids"),
    igdb_game_ids: inputValues(input, "igdb_game_ids"),
    other_game: inputValue(input, "other_game"),
    password: inputValue(input, "password"),
    idempotency_key: inputValue(input, "idempotency_key"),
  };
  return validationResult(createTeamInputSchema.safeParse(candidate));
}

export function validateEditTeamSearch(
  search: Record<string, unknown>,
): EditTeamSearch {
  const schoolQuery = tolerantSearchValue(search.school_q, 200);
  const team = pageNoticeKey(editTeamNotices, search.team);
  return {
    ...(schoolQuery ? { school_q: schoolQuery } : {}),
    ...(team ? { team } : {}),
  };
}

export function validateEditTeamServerInput(
  input: EditTeamFormInput | FormData,
): ValidatedTeamInput<EditTeamInput> {
  const candidate = {
    slug: inputValue(input, "slug"),
    name: inputValue(input, "name"),
    description: inputValue(input, "description"),
    school_id: inputValue(input, "school_id"),
    game_ids: inputValues(input, "game_ids"),
    igdb_game_ids: inputValues(input, "igdb_game_ids"),
    other_game: inputValue(input, "other_game"),
  };
  return validationResult(
    editTeamInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateResetTeamPasswordServerInput(
  input: ResetTeamPasswordInput | FormData,
): ValidatedTeamInput<ResetTeamPasswordInput> {
  const candidate = {
    slug: inputValue(input, "slug"),
    password: inputValue(input, "password"),
  };
  return validationResult(
    resetTeamPasswordInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateJoinTeamServerInput(
  input: JoinTeamInput | FormData,
): ValidatedTeamInput<JoinTeamInput> {
  const candidate = {
    slug: inputValue(input, "slug"),
    password: inputValue(input, "password"),
  };
  return validationResult(
    joinTeamInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateSetTeamCaptainServerInput(
  input: SetTeamCaptainInput | FormData,
): ValidatedTeamInput<SetTeamCaptainInput> {
  const rawCaptain = inputValue(input, "captain");
  const candidate = {
    slug: inputValue(input, "slug"),
    user_id: inputValue(input, "user_id"),
    captain:
      typeof input === "object" &&
      !(input instanceof FormData) &&
      typeof input.captain === "boolean"
        ? input.captain
        : rawCaptain === "true"
          ? true
          : rawCaptain === "false"
            ? false
            : rawCaptain,
  };
  return validationResult(
    setTeamCaptainInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateTransferTeamOwnershipServerInput(
  input: TransferTeamOwnershipInput | FormData,
): ValidatedTeamInput<TransferTeamOwnershipInput> {
  const candidate = {
    slug: inputValue(input, "slug"),
    new_owner_user_id: inputValue(input, "new_owner_user_id"),
  };
  return validationResult(
    transferTeamOwnershipInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateLeaveTeamServerInput(
  input: LeaveTeamInput | FormData,
): ValidatedTeamInput<LeaveTeamInput> {
  const candidate = { slug: inputValue(input, "slug") };
  return validationResult(
    teamSlugInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

export function validateRemoveTeamMemberServerInput(
  input: RemoveTeamMemberInput | FormData,
): ValidatedTeamInput<RemoveTeamMemberInput> {
  const candidate = {
    slug: inputValue(input, "slug"),
    user_id: inputValue(input, "user_id"),
  };
  return validationResult(
    removeTeamMemberInputSchema.safeParse(candidate),
    validFailureSlug(candidate.slug),
  );
}

function validationResult<T>(
  parsed: z.ZodSafeParseResult<T>,
  slug?: string,
): ValidatedTeamInput<T> {
  if (parsed.success) return { valid: true, value: parsed.data };
  const fieldErrors: TeamFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? "form");
    const messages = fieldErrors[field] ?? [];
    if (!messages.includes(issue.message)) messages.push(issue.message);
    fieldErrors[field] = messages;
  }
  return {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors,
    ...(slug ? { slug } : {}),
  };
}

function inputValue(input: object | FormData, field: string): string {
  if (input instanceof FormData) {
    const value = input.get(field);
    return typeof value === "string" ? value : "";
  }
  const value = (input as Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
}

function inputValues(input: object | FormData, field: string): string[] {
  const values =
    input instanceof FormData
      ? input.getAll(field)
      : (input as Record<string, unknown>)[field];
  return (Array.isArray(values) ? values : [])
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim());
}

function validFailureSlug(value: string): string | undefined {
  return identifierSchema.safeParse(value).success ? value.trim() : undefined;
}

function tolerantSearchValue(value: unknown, maximumLength: number): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (typeof candidate !== "string") return "";
  const normalized = candidate.trim();
  return normalized.length <= maximumLength ? normalized : "";
}
