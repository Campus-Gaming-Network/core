import * as z from "zod";
import {
  ApiError,
  safeApiErrorMessage,
  type ApiClient,
} from "../../server/api.server.js";
import { apiErrorReporter } from "../../server/api-error-reporter.server.js";
import { deleteAccountNotices } from "./presentation.js";
import type { CookieMutation } from "../../server/cookies.server.js";
import {
  withBundledSchoolLogo,
  withHostSchoolLogo,
} from "../school-slice/school-logos.server.js";
import {
  accountProfileDtoSchema,
  eventPageDtoSchema,
  dashboardEventLimit,
  dashboardEventsDtoSchema,
  followedSchoolsDtoSchema,
  homeActivityLimit,
  myTeamsDtoSchema,
  sidebarFollowedSchoolLimit,
  type AccountDashboardResult,
  type DirectorySidebarResult,
  type AccountMutationResult,
  type AccountProfileResult,
  type EventPageResult,
  type DeleteAccountInput,
  type HomeActivity,
  type UpdateProfileInput,
} from "./contracts.js";
import {
  securityFailureNotice,
  securityNotices,
  type ChangeEmailInput,
  type ChangePasswordInput,
  type ConfirmEmailChangeInput,
  type SecurityForm,
  type SecurityNoticeKey,
} from "./security.js";

type ReadDependencies = {
  api: ApiClient;
  cookieHeader: string;
  reportError?: (error: unknown) => void;
};

type DeleteDependencies = ReadDependencies & {
  sessionCookieName: string;
  applyCookie: (mutation: CookieMutation) => void;
};

const emptyDashboard = {
  upcoming_rsvps: [],
  upcoming_entries: [],
  followed_school_events: [],
  interested_events: [],
};

export async function accountProfileOperation({
  api,
  cookieHeader,
  reportError = defaultErrorReporter,
}: ReadDependencies): Promise<AccountProfileResult> {
  try {
    const { data: profile } = await api({
      path: "/me",
      cookieHeader,
      cache: "no-store",
      responseSchema: accountProfileDtoSchema,
    });
    return {
      status: "found",
      profile: profile.home_school
        ? {
            ...profile,
            home_school: withBundledSchoolLogo(profile.home_school),
          }
        : profile,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { status: "unauthenticated" };
    }
    reportError(error);
    return { status: "error", message: "Account details are unavailable." };
  }
}

export async function accountDashboardOperation(
  dependencies: ReadDependencies,
): Promise<AccountDashboardResult> {
  const {
    api,
    cookieHeader,
    reportError = defaultErrorReporter,
  } = dependencies;
  const loaded = await accountProfileOperation(dependencies);
  if (loaded.status !== "found") return loaded;
  const { profile } = loaded;

  const [dashboardEvents, followedSchools, teams] = await Promise.all([
    safeSecondaryRead(
      () => readDashboardEvents({ api, cookieHeader }, dashboardEventLimit),
      emptyDashboard,
      reportError,
    ),
    safeSecondaryRead(
      () =>
        api({
          path: "/me/schools",
          cookieHeader,
          cache: "no-store",
          responseSchema: followedSchoolsDtoSchema,
        }).then(({ data }) => data.schools.map(withBundledSchoolLogo)),
      [],
      reportError,
    ),
    safeSecondaryRead(
      () =>
        api({
          path: "/me/teams?limit=25",
          cookieHeader,
          cache: "no-store",
          responseSchema: myTeamsDtoSchema,
        }).then(({ data }) => data.teams),
      [],
      reportError,
    ),
  ]);

  return {
    status: "found",
    profile,
    dashboardEvents: dashboardEvents.data,
    ...(profile.home_school
      ? { homeSchool: withBundledSchoolLogo(profile.home_school) }
      : {}),
    followedSchools: followedSchools.data,
    teams: teams.data,
    unavailable: {
      dashboardEvents: dashboardEvents.unavailable,
      followedSchools: followedSchools.unavailable,
      teams: teams.unavailable,
    },
  };
}

async function readDashboardEvents(
  { api, cookieHeader }: ReadDependencies,
  limit: number,
) {
  const { data } = await api({
    path: `/me/events?limit=${limit}`,
    cookieHeader,
    cache: "no-store",
    responseSchema: dashboardEventsDtoSchema,
  });
  return {
    upcoming_rsvps: data.upcoming_rsvps.map(withHostSchoolLogo),
    upcoming_entries: data.upcoming_entries.map(withHostSchoolLogo),
    followed_school_events: data.followed_school_events.map(withHostSchoolLogo),
    interested_events: data.interested_events.map(withHostSchoolLogo),
  };
}

export async function homeActivityOperation(
  dependencies: ReadDependencies,
): Promise<HomeActivity> {
  const { reportError = defaultErrorReporter } = dependencies;
  try {
    // Twice the limit, so dropping the events already under Your upcoming
    // events still leaves enough to fill the followed schools' list.
    const events = await readDashboardEvents(
      dependencies,
      homeActivityLimit * 2,
    );
    // An organizer can be going to an event and entered in its tournament.
    const planned = new Map(
      [...events.upcoming_rsvps, ...events.upcoming_entries].map((event) => [
        event.id,
        event,
      ]),
    );
    const upcoming = [...planned.values()]
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
      .slice(0, homeActivityLimit);
    const shown = new Set(upcoming.map((event) => event.id));
    return {
      upcoming,
      followed: events.followed_school_events
        .filter((event) => !shown.has(event.id))
        .slice(0, homeActivityLimit),
    };
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) {
      reportError(error);
    }
    return { upcoming: [], followed: [] };
  }
}

/** A page of the events the viewer created, or of the past ones they went to. */
export async function eventPageOperation(
  { list, after }: { list: "created" | "past"; after?: string },
  { api, cookieHeader, reportError = defaultErrorReporter }: ReadDependencies,
): Promise<EventPageResult> {
  try {
    const { data } = await api({
      path: `/me/${list}-events${after ? `?${new URLSearchParams({ after })}` : ""}`,
      cookieHeader,
      cache: "no-store",
      responseSchema: eventPageDtoSchema,
    });
    return {
      status: "found",
      events: data.events.map(withHostSchoolLogo),
      nextCursor: data.next_cursor,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { status: "unauthenticated" };
    }
    reportError(error);
    return { status: "unavailable" };
  }
}

/**
 * The viewer's home school and first followed schools for the directory
 * sidebar, from the same `/me` and `/me/schools` reads as Your schools.
 * Any failure leaves the sidebar with its section links only.
 */
export async function directorySidebarOperation(
  dependencies: ReadDependencies,
): Promise<DirectorySidebarResult> {
  const {
    api,
    cookieHeader,
    reportError = defaultErrorReporter,
  } = dependencies;
  const [loaded, followed] = await Promise.all([
    accountProfileOperation(dependencies),
    safeSecondaryRead(
      () =>
        api({
          path: "/me/schools",
          cookieHeader,
          cache: "no-store",
          responseSchema: followedSchoolsDtoSchema,
        }).then(({ data }) => data.schools),
      [],
      // A visitor's 401 is not a failure worth reporting.
      (error) => {
        if (!(error instanceof ApiError && error.status === 401)) {
          reportError(error);
        }
      },
    ),
  ]);
  if (loaded.status === "unauthenticated") return { status: "visitor" };
  if (loaded.status !== "found" || followed.unavailable) {
    return { status: "unavailable" };
  }

  const { home_school: homeSchool } = loaded.profile;
  return {
    status: "found",
    ...(homeSchool ? { homeSchool: withBundledSchoolLogo(homeSchool) } : {}),
    followedSchools: followed.data
      .slice(0, sidebarFollowedSchoolLimit)
      .map(withBundledSchoolLogo),
    moreFollowedSchools: followed.data.length > sidebarFollowedSchoolLimit,
  };
}

export async function updateProfileOperation(
  input: UpdateProfileInput,
  { api, cookieHeader, reportError = defaultErrorReporter }: ReadDependencies,
): Promise<AccountMutationResult> {
  // The API holds a Discord username as one more social link.
  const {
    discord_username: discordUsername,
    social_links: links,
    ...fields
  } = input;
  try {
    await api({
      path: "/me",
      method: "PATCH",
      cookieHeader,
      body: {
        ...fields,
        social_links: [
          ...links,
          ...(discordUsername
            ? [{ kind: "discord", username: discordUsername }]
            : []),
        ],
      },
      responseSchema: accountProfileDtoSchema,
    });
    return {
      status: "success",
      message: "Profile updated.",
      redirectTo: "/settings/profile?settings=profile-updated",
    };
  } catch (error) {
    reportError(error);
    return { status: "error", message: safeApiErrorMessage(error) };
  }
}

const homeSchoolNotices: Record<string, string> = {
  home_school_change_too_soon: "school-too-soon-failed",
  home_school_unchanged: "school-unchanged-failed",
};

export async function changeHomeSchoolOperation(
  input: { school_id: string },
  { api, cookieHeader, reportError = defaultErrorReporter }: ReadDependencies,
): Promise<AccountMutationResult & { notice: string }> {
  try {
    await api({
      path: "/me/home-school",
      method: "POST",
      cookieHeader,
      body: input,
      responseSchema: accountProfileDtoSchema,
    });
    return {
      status: "success",
      message: "Your school was saved.",
      redirectTo: "/settings/profile?settings=school-changed#school",
      notice: "school-changed",
    };
  } catch (error) {
    const notice =
      error instanceof ApiError ? homeSchoolNotices[error.code] : undefined;
    // A rule the person ran into is not a failure worth reporting.
    if (!notice) reportError(error);
    return {
      status: "error",
      message: safeApiErrorMessage(error),
      notice: notice ?? "school-change-failed",
    };
  }
}

export async function deleteAccountOperation(
  input: DeleteAccountInput,
  {
    api,
    cookieHeader,
    sessionCookieName,
    applyCookie,
    reportError = defaultErrorReporter,
  }: DeleteDependencies,
): Promise<
  | Extract<AccountMutationResult, { status: "success" }>
  | (Extract<AccountMutationResult, { status: "error" }> & {
      notice: keyof typeof deleteAccountNotices;
    })
> {
  try {
    await api({
      path: "/me",
      method: "DELETE",
      cookieHeader,
      body: { current_password: input.current_password },
      responseSchema: z.undefined(),
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.code === "invalid_current_password"
    ) {
      return {
        status: "error",
        notice: "password-failed",
        message: deleteAccountNotices["password-failed"].message,
        fieldErrors: {
          current_password: [deleteAccountNotices["password-failed"].message],
        },
      };
    }
    reportError(error);
    return {
      status: "error",
      notice: "delete-failed",
      message: safeApiErrorMessage(error),
    };
  }

  applyCookie({
    kind: "delete",
    name: sessionCookieName,
    options: { path: "/" },
  });
  return {
    status: "success",
    message: "Account deleted.",
    redirectTo: "/?account=deleted",
  };
}

async function safeSecondaryRead<T>(
  read: () => Promise<T>,
  fallback: T,
  reportError: (error: unknown) => void,
) {
  try {
    return { data: await read(), unavailable: false };
  } catch (error) {
    reportError(error);
    return { data: fallback, unavailable: true };
  }
}

const defaultErrorReporter = apiErrorReporter("Account");

export type SecurityChangeResult =
  | { status: "success"; message: string; redirectTo: string }
  | {
      status: "error";
      message: string;
      notice: SecurityNoticeKey;
      fieldErrors?: Record<string, string[] | undefined>;
    };

// POST /me/email answers 202 with a status; POST /me/password answers 204.
const acceptedResponseSchema = z.object({ status: z.string() });

export async function changePasswordOperation(
  input: ChangePasswordInput,
  { api, cookieHeader, reportError = defaultErrorReporter }: ReadDependencies,
): Promise<SecurityChangeResult> {
  try {
    await api({
      path: "/me/password",
      method: "POST",
      cookieHeader,
      body: input,
      responseSchema: z.undefined(),
    });
    return {
      status: "success",
      message: securityNotices["password-changed"].message,
      redirectTo: "/settings/security?security=password-changed",
    };
  } catch (error) {
    return securityFailure("password", error, reportError);
  }
}

export async function changeEmailOperation(
  input: ChangeEmailInput,
  { api, cookieHeader, reportError = defaultErrorReporter }: ReadDependencies,
): Promise<SecurityChangeResult> {
  try {
    await api({
      path: "/me/email",
      method: "POST",
      cookieHeader,
      body: input,
      responseSchema: acceptedResponseSchema,
    });
    return {
      status: "success",
      message: securityNotices["email-sent"].message,
      redirectTo: "/settings/security?security=email-sent",
    };
  } catch (error) {
    return securityFailure("email", error, reportError);
  }
}

/**
 * Applies an email change from the link sent to the new address. It sends no
 * session cookie: the link may open anywhere, and the token alone decides.
 */
export async function confirmEmailChangeOperation(
  input: ConfirmEmailChangeInput,
  {
    api,
    reportError = defaultErrorReporter,
  }: Omit<ReadDependencies, "cookieHeader">,
): Promise<{ status: "success" } | { status: "error"; message: string }> {
  try {
    await api({
      path: "/auth/confirm-email-change",
      method: "POST",
      body: input,
      responseSchema: acceptedResponseSchema,
    });
    return { status: "success" };
  } catch (error) {
    if (!(error instanceof ApiError) || error.status >= 500) reportError(error);
    return {
      status: "error",
      message:
        error instanceof ApiError && error.code === "rate_limited"
          ? securityNotices["rate-limited"].message
          : "That link is invalid or has expired.",
    };
  }
}

function securityFailure(
  form: SecurityForm,
  error: unknown,
  reportError: (error: unknown) => void,
): SecurityChangeResult {
  const code = error instanceof ApiError ? error.code : undefined;
  if (!(error instanceof ApiError) || error.status >= 500) reportError(error);
  const notice = securityFailureNotice(form, code);
  const entry: { message: string; field?: string } = securityNotices[notice];
  return {
    status: "error",
    message: entry.message,
    notice,
    ...(entry.field ? { fieldErrors: { [entry.field]: [entry.message] } } : {}),
  };
}
