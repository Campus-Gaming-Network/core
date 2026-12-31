import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { ApiError, type ApiClient } from "../src/server/api.server.js";
import logoManifest from "../public/school-logos/manifest.json" with { type: "json" };
import { withBundledSchoolLogo } from "../src/features/school-slice/school-logos.server.js";
import {
  accountDashboardOperation,
  accountProfileOperation,
  changeHomeSchoolOperation,
  eventPageOperation,
  deleteAccountOperation,
  directorySidebarOperation,
  homeActivityOperation,
  updateProfileOperation,
} from "../src/features/account-slice/account-operations.server.js";
import {
  accountProfileDtoSchema,
  dashboardEventsDtoSchema,
  validateDeleteAccountInput,
  validateUpdateProfileInput,
  validateYourEventsSearch,
} from "../src/features/account-slice/contracts.js";

const profile = {
  id: "user-1",
  public_id: "Ab3dEf5hJk",
  email: "player@example.test",
  email_verified_at: "2037-08-01T12:00:00Z",
  verification_level: "verified_student",
  name: "Player One",
  bio: "Captain",
  timezone: "America/Los_Angeles",
  home_school_id: "school-1",
  social_links: [
    { kind: "url", label: "Community", url: "https://example.test/player" },
  ],
  role_indicators: [],
  show_in_lists: false,
  password_hash: "must-strip",
  session: "must-strip",
};

const {
  password_hash: _passwordHash,
  session: _session,
  ...servedProfile
} = profile;

test("account dashboard requires /me, strips private additions, and isolates secondary failures", async () => {
  const calls: Array<{ path: string; cookie?: string }> = [];
  const api = (async ({ path, cookieHeader }) => {
    calls.push({ path, cookie: cookieHeader });
    if (path === "/me") return result(accountProfileDtoSchema.parse(profile));
    if (path === "/me/events?limit=25") throw new Error("event outage");
    if (path === "/me/schools") return result({ schools: [] });
    if (path === "/me/teams?limit=25") return result({ teams: [], limit: 25 });
    throw new Error(`Unexpected path ${path}`);
  }) as ApiClient;

  const dashboard = await accountDashboardOperation({
    api,
    cookieHeader: "cgn_session=secret",
    reportError: () => undefined,
  });
  assert.equal(dashboard.status, "found");
  if (dashboard.status !== "found") return;
  assert.equal("password_hash" in dashboard.profile, false);
  assert.equal("session" in dashboard.profile, false);
  assert.deepEqual(dashboard.dashboardEvents, {
    upcoming_rsvps: [],
    upcoming_entries: [],
    followed_school_events: [],
    interested_events: [],
  });
  assert.equal(dashboard.unavailable.dashboardEvents, true);
  assert.equal(dashboard.unavailable.followedSchools, false);
  assert.equal(dashboard.unavailable.teams, false);
  assert.ok(calls.every((call) => call.cookie === "cgn_session=secret"));
});

test("the profile keeps show_in_lists and treats an API that does not send it as on", () => {
  assert.deepEqual(accountProfileDtoSchema.parse(profile), servedProfile);

  const { show_in_lists: _showInLists, ...withoutSetting } = servedProfile;
  assert.deepEqual(accountProfileDtoSchema.parse(withoutSetting), {
    ...withoutSetting,
    show_in_lists: true,
  });
});

test("the dashboard and sidebar load for someone without a home school", async () => {
  const { home_school_id: _id, ...noSchool } = profile;
  const dependencies = {
    api: (async ({ path, responseSchema }) => {
      const bodies: Record<string, unknown> = {
        "/me": noSchool,
        "/me/events?limit=25": {
          upcoming_rsvps: [],
          followed_school_events: [],
          interested_events: [],
        },
        "/me/teams?limit=25": { teams: [], limit: 25 },
        "/me/schools": { schools: [] },
      };
      return result(responseSchema.parse(bodies[path]));
    }) as ApiClient,
    cookieHeader: "cgn_session=live",
    sessionCookieValue: "live",
  };
  const dashboard = await accountDashboardOperation(dependencies);
  const sidebar = await directorySidebarOperation(dependencies);
  assert.deepEqual(
    [dashboard, sidebar].map((page) => [page.status, "homeSchool" in page]),
    [
      ["found", false],
      ["found", false],
    ],
  );
});

test("account dashboard distinguishes 401 from an upstream outage", async () => {
  const unauthorized = (async () => {
    throw new ApiError(401, "authentication_required");
  }) as ApiClient;
  assert.deepEqual(
    await accountDashboardOperation({
      api: unauthorized,
      cookieHeader: "cgn_session=old",
    }),
    { status: "unauthenticated" },
  );

  const unavailable = (async () => {
    throw new ApiError(503, "database_unavailable");
  }) as ApiClient;
  assert.deepEqual(
    await accountDashboardOperation({
      api: unavailable,
      cookieHeader: "cgn_session=live",
      reportError: () => undefined,
    }),
    { status: "error", message: "Account details are unavailable." },
  );
});

test("home activity lists three events each and does not repeat an upcoming one under followed schools", async () => {
  const event = (id: string) => ({
    id,
    title: id,
    slug: id,
    starts_at: "2037-02-20T02:00:00Z",
    ends_at: "2037-02-20T05:00:00Z",
    timezone: "America/Los_Angeles",
    lifecycle: "upcoming",
    host_school: { name: "Example", slug: "no-bundled-logo" },
    games: [],
    rsvp_yes_count: 0,
    interest_count: 0,
  });
  const api = (async () =>
    result(
      dashboardEventsDtoSchema.parse({
        upcoming_rsvps: ["a", "b", "c", "d"].map(event),
        followed_school_events: ["a", "b", "c", "d", "e", "f"].map(event),
      }),
    )) as ApiClient;

  const activity = await homeActivityOperation({
    api,
    cookieHeader: "cgn_session=live",
  });
  assert.deepEqual(
    {
      upcoming: activity.upcoming.map(({ id }) => id),
      followed: activity.followed.map(({ id }) => id),
    },
    { upcoming: ["a", "b", "c"], followed: ["d", "e", "f"] },
  );
});

test("home activity puts tournament entries among the upcoming events by start, once each", async () => {
  const event = (id: string, day: number) => ({
    id,
    title: id,
    slug: id,
    starts_at: `2037-02-0${day}T02:00:00Z`,
    ends_at: `2037-02-0${day}T05:00:00Z`,
    timezone: "America/Los_Angeles",
    lifecycle: "upcoming",
    host_school: { name: "Example", slug: "no-bundled-logo" },
    games: [],
    rsvp_yes_count: 0,
    interest_count: 0,
  });
  const activity = await homeActivityOperation({
    api: (async () =>
      result(
        dashboardEventsDtoSchema.parse({
          upcoming_rsvps: [event("going", 1), event("both", 3)],
          upcoming_entries: [event("entered", 2), event("both", 3)],
          followed_school_events: [event("entered", 2), event("followed", 4)],
        }),
      )) as ApiClient,
    cookieHeader: "cgn_session=live",
  });
  assert.deepEqual(
    [activity.upcoming, activity.followed].map((events) =>
      events.map(({ id }) => id),
    ),
    [["going", "entered", "both"], ["followed"]],
  );
});

test("home activity is empty on failure and reports an outage but not an expired session", async () => {
  const reported: unknown[] = [];
  const outage = new ApiError(503, "events_unavailable");
  for (const error of [outage, new ApiError(401, "authentication_required")]) {
    assert.deepEqual(
      await homeActivityOperation({
        api: (async () => {
          throw error;
        }) as ApiClient,
        cookieHeader: "cgn_session=live",
        reportError: (value) => reported.push(value),
      }),
      { upcoming: [], followed: [] },
    );
  }
  assert.deepEqual(reported, [outage]);
});

test("the directory sidebar lists the home school and the first five follows", async () => {
  const homeSchool = {
    id: "school-1",
    name: "Home University",
    slug: "home-university",
    city: "Irvine",
    state: "CA",
  };
  const follows = [1, 2, 3, 4, 5, 6].map((number) => ({
    id: `school-follow-${number}`,
    name: `Followed College ${number}`,
    slug: `followed-college-${number}`,
  }));
  const api = (async ({ path }) => {
    if (path === "/me") {
      return result(
        accountProfileDtoSchema.parse({ ...profile, home_school: homeSchool }),
      );
    }
    if (path === "/me/schools") return result({ schools: follows });
    throw new Error(`Unexpected path ${path}`);
  }) as ApiClient;

  assert.deepEqual(
    await directorySidebarOperation({ api, cookieHeader: "cgn_session=live" }),
    {
      status: "found",
      homeSchool,
      followedSchools: follows.slice(0, 5),
      moreFollowedSchools: true,
    },
  );
});

test("the directory sidebar is a visitor's on 401 and unavailable when a read fails", async () => {
  const unauthorized = (async () => {
    throw new ApiError(401, "authentication_required");
  }) as ApiClient;
  const reported: unknown[] = [];
  assert.deepEqual(
    await directorySidebarOperation({
      api: unauthorized,
      cookieHeader: "cgn_session=old",
      reportError: (error) => reported.push(error),
    }),
    { status: "visitor" },
  );
  assert.deepEqual(reported, []);

  const followsDown = (async ({ path }) => {
    if (path === "/me") return result(accountProfileDtoSchema.parse(profile));
    throw new ApiError(503, "followed_schools_unavailable");
  }) as ApiClient;
  assert.deepEqual(
    await directorySidebarOperation({
      api: followsDown,
      cookieHeader: "cgn_session=live",
      reportError: () => undefined,
    }),
    { status: "unavailable" },
  );
});

test("profile and deletion validation support typed and native inputs", () => {
  const form = new FormData();
  form.set("name", " Player One ");
  form.set("bio", " Bio ");
  form.set("timezone", "America/Los_Angeles");
  form.set("social_label_0", "Community");
  form.set("social_url_0", "https://example.test/player");
  const update = validateUpdateProfileInput(form);
  assert.equal(update.valid, true);
  if (update.valid) assert.equal(update.value.name, "Player One");

  const schemeless = validateUpdateProfileInput({
    name: "Player",
    bio: "",
    timezone: "America/Los_Angeles",
    social_links: [{ label: "Steam", url: " steamcommunity.com/id/player " }],
  });
  assert.deepEqual(schemeless.valid && schemeless.value.social_links, [
    { label: "Steam", url: "https://steamcommunity.com/id/player" },
  ]);

  const invalidURL = validateUpdateProfileInput({
    name: "Player",
    bio: "",
    timezone: "America/Los_Angeles",
    social_links: [{ label: "Unsafe", url: "javascript:alert(1)" }],
  });
  assert.equal(invalidURL.valid, false);
  if (!invalidURL.valid) assert.ok(invalidURL.fieldErrors.social_url_0);

  const confirm = new FormData();
  confirm.set("confirm", " delete ");
  confirm.set("current_password", " secret password ");
  assert.deepEqual(validateDeleteAccountInput(confirm), {
    valid: true,
    value: { confirm: "DELETE", current_password: " secret password " },
  });
  assert.equal(
    validateDeleteAccountInput({ confirm: "remove", current_password: "x" })
      .valid,
    false,
  );
  confirm.delete("current_password");
  const noPassword = validateDeleteAccountInput(confirm);
  assert.ok(!noPassword.valid);
  assert.deepEqual(noPassword.fieldErrors.current_password, [
    "Enter your password.",
  ]);
});

test("native profile forms send show_in_lists as the last value and typed input passes it through", () => {
  const base = {
    name: "Player One",
    bio: "",
    timezone: "America/Los_Angeles",
    social_links: [],
  };

  // The form puts a "false" before the checkbox, which adds "true" when checked.
  const unchecked = profileForm();
  unchecked.append("show_in_lists", "false");
  const checked = profileForm();
  checked.append("show_in_lists", "false");
  checked.append("show_in_lists", "true");

  assert.deepEqual(validateUpdateProfileInput(unchecked), {
    valid: true,
    value: { ...base, show_in_lists: false },
  });
  assert.deepEqual(validateUpdateProfileInput(checked), {
    valid: true,
    value: { ...base, show_in_lists: true },
  });
  assert.deepEqual(validateUpdateProfileInput(profileForm()), {
    valid: true,
    value: base,
  });
  assert.deepEqual(
    validateUpdateProfileInput({ ...base, show_in_lists: false }),
    { valid: true, value: { ...base, show_in_lists: false } },
  );
});

test("a Discord username is normalized, checked, and reported on its own field", () => {
  const base = {
    name: "Player One",
    bio: "",
    timezone: "America/Los_Angeles",
    social_links: [],
  };

  const form = profileForm();
  form.set("discord_username", " @Player.One ");
  assert.deepEqual(validateUpdateProfileInput(form), {
    valid: true,
    value: { ...base, discord_username: "player.one" },
  });

  const blank = profileForm();
  blank.set("discord_username", " ");
  assert.deepEqual(validateUpdateProfileInput(blank), {
    valid: true,
    value: { ...base, discord_username: "" },
  });

  const message =
    "Discord username must be 2 to 32 characters and use only letters, numbers, underscores, and periods, with no two periods in a row.";
  for (const username of [
    "a",
    "a".repeat(33),
    "player..one",
    "player one",
    "https://discord.gg/invite",
  ]) {
    assert.deepEqual(
      validateUpdateProfileInput({ ...base, discord_username: username }),
      {
        valid: false,
        message: "Check the highlighted fields and try again.",
        fieldErrors: { discord_username: [message] },
      },
      username,
    );
  }
  assert.deepEqual(
    validateUpdateProfileInput({ ...base, discord_username: "Player#1234" }),
    {
      valid: false,
      message: "Check the highlighted fields and try again.",
      fieldErrors: {
        discord_username: [
          "Discord no longer uses #1234 tags. Enter your current username, shown under your display name in Discord.",
        ],
      },
    },
  );
});

test("profile update sends a Discord username as a social link after the URL links", async () => {
  const bodies: unknown[] = [];
  const api = (async (options) => {
    bodies.push(options.body);
    return result(profile);
  }) as ApiClient;
  const links = [{ label: "Stream", url: "https://twitch.tv/player" }];
  const fields = {
    name: "Player One",
    bio: "",
    timezone: "America/Los_Angeles",
  };

  for (const discordUsername of ["player.one", ""]) {
    await updateProfileOperation(
      { ...fields, social_links: links, discord_username: discordUsername },
      { api, cookieHeader: "cgn_session=secret" },
    );
  }

  assert.deepEqual(bodies, [
    {
      ...fields,
      social_links: [...links, { kind: "discord", username: "player.one" }],
    },
    { ...fields, social_links: links },
  ]);
});

test("profile update sends only validated fields and deletion drops the local root cookie", async () => {
  const requests: unknown[] = [];
  const api = (async (options) => {
    requests.push(options);
    if (options.method === "DELETE") return result(undefined);
    return result(profile);
  }) as ApiClient;

  const update = await updateProfileOperation(
    {
      name: "Player One",
      bio: "Captain",
      timezone: "America/Los_Angeles",
      social_links: [],
      show_in_lists: false,
    },
    { api, cookieHeader: "cgn_session=secret" },
  );
  assert.equal(update.status, "success");
  assert.deepEqual((requests[0] as { body: unknown }).body, {
    name: "Player One",
    bio: "Captain",
    timezone: "America/Los_Angeles",
    social_links: [],
    show_in_lists: false,
  });

  const cookies: unknown[] = [];
  const deletion = await deleteAccountOperation(
    { confirm: "DELETE", current_password: "secret password" },
    {
      api,
      cookieHeader: "cgn_session=secret",
      sessionCookieName: "cgn_session",
      applyCookie: (cookie) => cookies.push(cookie),
    },
  );
  assert.deepEqual(deletion, {
    status: "success",
    message: "Account deleted.",
    redirectTo: "/?account=deleted",
  });
  assert.deepEqual(cookies, [
    { kind: "delete", name: "cgn_session", options: { path: "/" } },
  ]);
  assert.deepEqual(
    requests.map((request) => {
      const { method, body } = request as { method?: string; body?: unknown };
      return { method, body };
    })[1],
    { method: "DELETE", body: { current_password: "secret password" } },
  );
});

test("a wrong password deletes nothing and keeps the session", async () => {
  const cookies: unknown[] = [];
  const reported: unknown[] = [];
  const deletion = await deleteAccountOperation(
    { confirm: "DELETE", current_password: "wrong" },
    {
      api: (async () => {
        throw new ApiError(422, "invalid_current_password");
      }) as ApiClient,
      cookieHeader: "cgn_session=secret",
      sessionCookieName: "cgn_session",
      applyCookie: (cookie) => cookies.push(cookie),
      reportError: (error) => reported.push(error),
    },
  );

  const message =
    "That password is not correct, so your account was not deleted.";
  assert.deepEqual(
    { deletion, cookies, reported },
    {
      deletion: {
        status: "error",
        notice: "password-failed",
        message,
        fieldErrors: { current_password: [message] },
      },
      cookies: [],
      reported: [],
    },
  );
});

function profileForm() {
  const form = new FormData();
  form.set("name", "Player One");
  form.set("bio", "");
  form.set("timezone", "America/Los_Angeles");
  return form;
}

test("created events read a page by cursor and degrade to unavailable", async () => {
  const createdEvent = {
    id: "event-1",
    title: "Past Night",
    slug: "past-night",
    starts_at: "2031-03-01T19:00:00Z",
    ends_at: "2031-03-01T20:00:00Z",
    timezone: "UTC",
    lifecycle: "ended",
    host_school: { name: "Example University", slug: "example-university" },
    games: [],
    rsvp_yes_count: 0,
    interest_count: 0,
  } as const;
  const paths: string[] = [];
  const api = (async ({ path }) => {
    paths.push(path);
    return result({
      events: [createdEvent],
      next_cursor: "next",
    });
  }) as ApiClient;
  const failing = (async () => {
    throw new ApiError(503, "events_unavailable");
  }) as ApiClient;
  const signedOut = (async () => {
    throw new ApiError(401, "authentication_required");
  }) as ApiClient;
  const reported: unknown[] = [];
  const dependencies = {
    cookieHeader: "cgn_session=value",
    reportError: (error: unknown) => reported.push(error),
  };

  assert.deepEqual(
    [
      await eventPageOperation(
        { list: "created", after: "a b" },
        { ...dependencies, api },
      ),
      await eventPageOperation(
        { list: "past" },
        { ...dependencies, api: signedOut },
      ),
      await eventPageOperation(
        { list: "past" },
        { ...dependencies, api: failing },
      ),
    ],
    [
      {
        status: "found",
        events: [createdEvent],
        nextCursor: "next",
      },
      { status: "unauthenticated" },
      { status: "unavailable" },
    ],
  );
  assert.deepEqual(paths, ["/me/created-events?after=a+b"]);
  assert.equal(reported.length, 1);
  assert.deepEqual(
    [
      validateYourEventsSearch({ created: " cursor ", past: "older" }),
      validateYourEventsSearch({ created: "", past: "" }),
      validateYourEventsSearch({}),
    ],
    [{ created: "cursor", past: "older" }, {}, {}],
  );
});

test("a home school change posts the school and turns the API's rules into settings notices", async () => {
  const requests: unknown[] = [];
  const answering = (code?: string): ApiClient =>
    (async (request) => {
      requests.push({ path: request.path, body: request.body });
      if (code) throw new ApiError(code === "unknown" ? 500 : 409, code);
      return result(profile);
    }) as ApiClient;
  const reported: unknown[] = [];
  const dependencies = {
    cookieHeader: "cgn_session=value",
    reportError: (error: unknown) => reported.push(error),
  };
  const change = (code?: string) =>
    changeHomeSchoolOperation(
      { school_id: "school-2" },
      { ...dependencies, api: answering(code) },
    ).then(({ status, notice, ...rest }) => ({
      status,
      notice,
      ...("redirectTo" in rest ? { redirectTo: rest.redirectTo } : {}),
    }));

  assert.deepEqual(
    [
      await change(),
      await change("home_school_change_too_soon"),
      await change("home_school_unchanged"),
      await change("unknown"),
    ],
    [
      {
        status: "success",
        notice: "school-changed",
        redirectTo: "/settings/profile?settings=school-changed#school",
      },
      { status: "error", notice: "school-too-soon-failed" },
      { status: "error", notice: "school-unchanged-failed" },
      { status: "error", notice: "school-change-failed" },
    ],
  );
  assert.deepEqual(requests[0], {
    path: "/me/home-school",
    body: { school_id: "school-2" },
  });
  assert.equal(reported.length, 1);
});

test("the settings profile's home school carries the logo other pages show", async () => {
  const logo = logoManifest.logos.find(
    (candidate) => candidate.width / candidate.height <= 1.5,
  );
  assert.ok(logo);
  const homeSchool = { id: "school-1", name: "Seeded School", slug: logo.slug };

  const loaded = await accountProfileOperation({
    api: (async () =>
      result({ ...profile, home_school: homeSchool })) as ApiClient,
    cookieHeader: "cgn_session=value",
  });

  assert.ok(loaded.status === "found");
  assert.ok(loaded.profile.home_school?.logo_url);
  assert.deepEqual(
    loaded.profile.home_school,
    withBundledSchoolLogo(homeSchool),
  );
});

function result<T>(data: T) {
  return {
    data,
    response: new Response(null, { status: data === undefined ? 204 : 200 }),
  };
}
