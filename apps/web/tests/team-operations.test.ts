import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import {
  validateCreateTeamServerInput,
  validateJoinTeamServerInput,
  validateLeaveTeamServerInput,
  validateRemoveTeamMemberServerInput,
  validateSetTeamCaptainServerInput,
  validateTransferTeamOwnershipServerInput,
  teamDtoSchema,
  teamsBrowseInput,
  teamsBrowsePageInput,
  validateTeamDetailSearch,
  validateNewTeamSearch,
  validateTeamsSearch,
} from "../src/features/team-slice/contracts.js";
import {
  createTeamOperation,
  editTeamOperation,
  editTeamPageOperation,
  resetTeamPasswordOperation,
  joinTeamOperation,
  leaveTeamOperation,
  removeTeamMemberOperation,
  newTeamPageOperation,
  safeTeamMutationMessage,
  setTeamCaptainOperation,
  teamDetailOperation,
  teamsBrowseOperation,
  teamsBrowsePageOperation,
  transferTeamOwnershipOperation,
} from "../src/features/team-slice/team-operations.server.js";
import {
  newTeamHead,
  teamHead,
  teamRoleLabel,
  teamsHead,
} from "../src/features/team-slice/presentation.js";
import { bodyText, requestURL } from "./fetch-stub.js";

const idempotencyKey = "5b0e7f5c-3f4d-4d8e-9a71-6c2b1e0f9d34";
const team = {
  id: "team-1",
  name: "Varsity Rocket League",
  slug: "varsity/rocket-league",
  description: "Compete on campus.",
  owner_user_id: "owner-private-id",
  member_count: 3,
  school: {
    id: "school-1",
    name: "Example University",
    slug: "example-university",
    city: "Irvine",
    state: "CA",
  },
  games: [
    {
      id: "game-1",
      name: "Rocket League",
      slug: "rocket-league",
      has_cover: true,
    },
  ],
  viewer_role: "owner",
  members: [
    {
      user_id: "member-private-id",
      name: "Private Member",
      role: "member",
      email: "private-member@example.test",
    },
  ],
  password: "must-not-serialize",
  session: "must-not-serialize",
  "X-CGN-Proxy-Secret": "must-not-serialize",
};

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

test("team browse preserves encoded filters/cursors, uses no-store, and strips private additions", async () => {
  const calls: Array<{ init?: RequestInit; url: string }> = [];
  const result = await teamsBrowseOperation(
    {
      sort: "name",
      game: "rocket league",
      school: "example/university",
      after: "next+cursor",
      before: "previous/cursor",
    },
    {
      api: client(async (input, init) => {
        const url = requestURL(input);
        calls.push({ init, url });
        return Response.json({
          teams: [team],
          limit: 25,
          has_more: true,
          has_previous: true,
          next_cursor: "next",
          previous_cursor: "previous",
          internal: "must-not-serialize",
        });
      }),
    },
  );

  // One request: the game catalog is never loaded whole for the directory.
  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      "http://api:8080/teams?sort=name&game=rocket+league&school=example%2Funiversity&limit=25&after=next%2Bcursor&before=previous%2Fcursor",
    ],
  );
  assert.equal(calls[0]?.init?.cache, "no-store");
  assert.equal(result.teamsUnavailable, false);
  assert.equal(result.teams[0]?.name, "Varsity Rocket League");
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("owner-private-id"), false);
  assert.equal(serialized.includes("member-private-id"), false);
  assert.equal(serialized.includes("private-member@example.test"), false);
  assert.equal(serialized.includes("must-not-serialize"), false);
});

test("team browse failure degrades to a bounded empty result", async () => {
  const reported: unknown[] = [];
  const result = await teamsBrowseOperation(
    { game: "", school: "", after: "", before: "" },
    {
      api: client(async () =>
        Response.json({ error: "sensitive_upstream_detail" }, { status: 503 }),
      ),
      reportError: (error) => reported.push(error),
    },
  );

  assert.deepEqual(result, {
    teams: [],
    limit: 25,
    has_more: false,
    has_previous: false,
    teamsUnavailable: true,
  });
  assert.equal(reported.length, 1);
  assert.equal(
    JSON.stringify(result).includes("sensitive_upstream_detail"),
    false,
  );
});

test("team browse page names the filtered school and game and loads their search matches", async () => {
  const calls: string[] = [];
  const exampleSchool = {
    id: "school-1",
    name: "Example University",
    slug: "example-university",
    city: "Irvine",
    state: "CA",
  };
  const rocketLeague = {
    id: "game-1",
    name: "Rocket League",
    slug: "rocket-league",
    cover_url: "https://cgn.example/api/games/rocket-league/cover",
  };
  const result = await teamsBrowsePageOperation(
    {
      game: "rocket-league",
      school: "example-university",
      schoolQuery: "exam",
      gameQuery: "rock",
      after: "",
      before: "",
    },
    {
      api: client(async (input) => {
        const url = requestURL(input);
        calls.push(url);
        if (url === "http://api:8080/schools/example-university") {
          return Response.json({
            ...exampleSchool,
            zip: "92617",
            website_url: "https://example.test",
          });
        }
        if (url === "http://api:8080/schools?q=exam&limit=50") {
          return Response.json({
            schools: [exampleSchool],
            limit: 50,
            offset: 0,
            has_more: false,
          });
        }
        if (url === "http://api:8080/games/rocket-league") {
          return Response.json({ ...rocketLeague, internal_rank: 1 });
        }
        if (url === "http://api:8080/games?q=rock&limit=20") {
          return Response.json({ games: [rocketLeague] });
        }
        return Response.json({
          teams: [],
          limit: 25,
          has_more: false,
          has_previous: false,
        });
      }),
    },
  );

  assert.deepEqual(result, {
    teams: [],
    limit: 25,
    has_more: false,
    has_previous: false,
    teamsUnavailable: false,
    selectedSchool: exampleSchool,
    schools: [exampleSchool],
    schoolSearchFailed: false,
    selectedGame: rocketLeague,
    games: [rocketLeague],
    gameSearchFailed: false,
  });
  assert.deepEqual(
    new Set(calls),
    new Set([
      "http://api:8080/games/rocket-league",
      "http://api:8080/games?q=rock&limit=20",
      "http://api:8080/schools/example-university",
      "http://api:8080/schools?q=exam&limit=50",
      "http://api:8080/teams?game=rocket-league&school=example-university&limit=25",
    ]),
  );
});

test("team browse page treats an unknown school or game as unnamed and reports failed searches", async () => {
  const reported: unknown[] = [];
  const result = await teamsBrowsePageOperation(
    {
      game: "missing-game",
      school: "missing-university",
      schoolQuery: "exam",
      gameQuery: "rock",
      after: "",
      before: "",
    },
    {
      api: client(async (input) => {
        const url = requestURL(input);
        if (url.includes("/schools/")) {
          return Response.json({ error: "school_not_found" }, { status: 404 });
        }
        if (url.includes("/games/")) {
          return Response.json({ error: "game_not_found" }, { status: 404 });
        }
        if (url.includes("/schools?") || url.includes("/games?")) {
          return Response.json(
            { error: "database_unavailable" },
            { status: 503 },
          );
        }
        return Response.json({
          teams: [],
          limit: 25,
          has_more: false,
          has_previous: false,
        });
      }),
      reportError: (error) => reported.push(error),
    },
  );

  assert.deepEqual(result, {
    teams: [],
    limit: 25,
    has_more: false,
    has_previous: false,
    teamsUnavailable: false,
    schools: [],
    schoolSearchFailed: true,
    games: [],
    gameSearchFailed: true,
  });
  // The two failed searches; a missing school or game is not reported.
  assert.equal(reported.length, 2);
});

test("team detail forwards viewer cookies and returns only the minimal owner roster", async () => {
  let input: string | URL | Request | undefined;
  let init: RequestInit | undefined;
  const result = await teamDetailOperation(
    { slug: "varsity/rocket-league" },
    {
      api: client(async (requestInput, requestInit) => {
        input = requestInput;
        init = requestInit;
        return Response.json(team);
      }),
      cookieHeader: "cgn_session=server-only; unrelated=present",
    },
  );

  assert.equal(input, "http://api:8080/teams/varsity%2Frocket-league");
  assert.equal(init?.cache, "no-store");
  assert.equal(
    new Headers(init?.headers).get("cookie"),
    "cgn_session=server-only; unrelated=present",
  );
  assert.equal(result.status, "found");
  if (result.status !== "found") assert.fail("team should be found");
  assert.equal(result.viewerRole, "owner");
  assert.deepEqual(result.ownerRoster, [
    {
      user_id: "member-private-id",
      name: "Private Member",
      role: "member",
    },
  ]);
  assert.equal("owner_user_id" in result.team, false);
  assert.equal("members" in result.team, false);
  assert.equal(JSON.stringify(result).includes("server-only"), false);
  assert.equal(
    JSON.stringify(result).includes("private-member@example.test"),
    false,
  );
});

test("team detail never returns a roster to non-owners", async () => {
  const result = await teamDetailOperation(
    { slug: "varsity-rocket-league" },
    {
      api: client(async () =>
        Response.json({ ...team, viewer_role: "member" }),
      ),
      cookieHeader: "cgn_session=server-only",
    },
  );

  assert.equal(result.status, "found");
  if (result.status !== "found") assert.fail("team should be found");
  assert.equal(result.viewerRole, "member");
  assert.equal(result.ownerRoster, undefined);
  assert.equal(JSON.stringify(result).includes("member-private-id"), false);
});

test("team detail preserves exact 404 and maps other failures to a generic result", async () => {
  const missing = await teamDetailOperation(
    { slug: "missing" },
    {
      api: client(async () =>
        Response.json({ error: "team_not_found" }, { status: 404 }),
      ),
      cookieHeader: "",
    },
  );
  const reported: unknown[] = [];
  const unavailable = await teamDetailOperation(
    { slug: "broken" },
    {
      api: client(async () => Response.json({ id: "broken" })),
      cookieHeader: "",
      reportError: (error) => reported.push(error),
    },
  );

  assert.deepEqual(missing, { status: "not_found" });
  assert.deepEqual(unavailable, {
    status: "error",
    message: "Team details are unavailable.",
  });
  assert.equal(reported.length, 1);
});

test("team search normalization is tolerant, bounded, and preserves opaque cursors", () => {
  assert.deepEqual(
    validateTeamsSearch({
      game: [" rocket-league ", "ignored"],
      school: " example-university ",
      school_q: [" exam ", "ignored"],
      game_q: " rock ",
      after: " cursor-a ",
      before: " cursor-b ",
      ignored: { nested: true },
    }),
    {
      game: "rocket-league",
      school: "example-university",
      school_q: "exam",
      game_q: "rock",
      after: "cursor-a",
      before: "cursor-b",
    },
  );
  assert.deepEqual(
    validateTeamsSearch({
      sort: "popular",
      game: "x".repeat(201),
      school_q: "x".repeat(121),
      game_q: "x".repeat(101),
      after: 7,
    }),
    {},
  );
  assert.deepEqual(
    teamsBrowseInput({ sort: "name", game: "rocket-league", after: "opaque" }),
    {
      sort: "name",
      game: "rocket-league",
      school: "",
      after: "opaque",
      before: "",
    },
  );
  assert.deepEqual(
    teamsBrowsePageInput({
      game: "rocket-league",
      school_q: "exam",
      game_q: "rock",
      after: "opaque",
    }),
    {
      game: "rocket-league",
      school: "",
      after: "opaque",
      before: "",
      schoolQuery: "exam",
      gameQuery: "rock",
    },
  );
  assert.deepEqual(validateTeamDetailSearch({ team: " joined " }), {
    team: "joined",
  });
  assert.deepEqual(validateTeamDetailSearch({ team: "raw-api-error" }), {});
});

test("team metadata is dynamic, indexable, and built from the same safe DTO", () => {
  const safeTeam = teamDtoSchema.parse(team);
  assert.deepEqual(teamRoleLabel("captain"), "Captain");
  assert.deepEqual(teamsHead("https://cgn.example").meta[0], {
    title: "Teams | Campus Gaming Network",
  });

  const metadata = teamHead(safeTeam, "https://cgn.example");
  assert.deepEqual(metadata.meta[0], {
    title: "Varsity Rocket League | Campus Gaming Network",
  });
  assert.ok(
    metadata.meta.some(
      (entry) =>
        entry.property === "og:url" &&
        entry.content === "https://cgn.example/teams/varsity%2Frocket-league",
    ),
  );
  assert.equal(JSON.stringify(metadata).includes("owner-private-id"), false);
  assert.equal(
    JSON.stringify(metadata).includes("private-member@example.test"),
    false,
  );

  const createMetadata = newTeamHead("https://cgn.example");
  assert.deepEqual(createMetadata.meta[0], {
    title: "Start a team | Campus Gaming Network",
  });
  assert.ok(
    createMetadata.meta.some(
      (entry) =>
        entry.name === "robots" && entry.content === "noindex,nofollow",
    ),
  );
});

const profile = {
  id: "viewer-1",
  public_id: "Ab3dEf5hJk",
  email: "viewer@example.test",
  email_verified_at: "2037-08-01T12:00:00Z",
  verification_level: "verified_student",
  name: "Viewer",
  timezone: "America/Los_Angeles",
  home_school_id: "school-home",
  home_school: {
    name: "Home University",
    slug: "home-university",
    state: "OH",
  },
};

test("new team page requires a server-derived session and bounds its catalog DTOs", async () => {
  const calls: Array<{ init?: RequestInit; url: string }> = [];
  const result = await newTeamPageOperation(
    { schoolQuery: "Example / University" },
    {
      api: client(async (input, init) => {
        const url = requestURL(input);
        calls.push({ init, url });
        if (url.endsWith("/me")) return Response.json(profile);
        if (url.endsWith("/games")) {
          return Response.json({
            games: [
              {
                id: "game-1",
                name: "Rocket League",
                slug: "rocket-league",
                internal: "strip-me",
              },
            ],
          });
        }
        return Response.json({
          schools: [
            {
              id: "school-1",
              name: "Example University",
              slug: "example-university",
              private_notes: "strip-me",
            },
          ],
          limit: 50,
          offset: 0,
          has_more: false,
        });
      }),
      cookieHeader: "cgn_session=server-only",
      sessionCookieValue: "server-only",
    },
  );

  assert.equal(result.status, "ready");
  if (result.status !== "ready") assert.fail("team page should be ready");
  assert.equal(result.defaultSchoolID, "school-home");
  assert.deepEqual(result.defaultSchool, {
    id: "school-home",
    name: "Home University",
    slug: "home-university",
    state: "OH",
  });
  assert.equal(result.games[0]?.name, "Rocket League");
  assert.equal(result.schools[0]?.name, "Example University");
  assert.equal(
    calls.find(({ url }) => url.includes("/schools?"))?.url,
    "http://api:8080/schools?q=Example+%2F+University&limit=50",
  );
  assert.ok(calls.every(({ init }) => init?.cache === "no-store"));
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("viewer@example.test"), false);
  assert.equal(serialized.includes("server-only"), false);
  assert.equal(serialized.includes("strip-me"), false);
});

test("new team page has no default school for someone without a home school", async () => {
  const { home_school_id: _id, home_school: _school, ...noSchool } = profile;
  const result = await newTeamPageOperation(
    { schoolQuery: "" },
    {
      api: client(async (input) =>
        Response.json(
          requestURL(input).endsWith("/me") ? noSchool : { games: [] },
        ),
      ),
      cookieHeader: "cgn_session=server-only",
      sessionCookieValue: "server-only",
    },
  );
  assert.deepEqual(result, {
    status: "ready",
    defaultSchoolID: "",
    games: [],
    schools: [],
    schoolSearchFailed: false,
  });
});

test("new team page skips catalogs without a session and degrades school search only", async () => {
  let anonymousCalls = 0;
  const anonymous = await newTeamPageOperation(
    { schoolQuery: "Example" },
    {
      api: client(async () => {
        anonymousCalls += 1;
        return Response.json({});
      }),
      cookieHeader: "",
    },
  );
  assert.deepEqual(anonymous, { status: "unauthenticated" });
  assert.equal(anonymousCalls, 0);

  const reported: unknown[] = [];
  const degraded = await newTeamPageOperation(
    { schoolQuery: "Example" },
    {
      api: client(async (input) => {
        const url = requestURL(input);
        if (url.endsWith("/me")) return Response.json(profile);
        if (url.endsWith("/games")) return Response.json({ games: [] });
        return Response.json({ error: "sensitive_detail" }, { status: 503 });
      }),
      cookieHeader: "cgn_session=server-only",
      sessionCookieValue: "server-only",
      reportError: (error) => reported.push(error),
    },
  );
  assert.deepEqual(degraded, {
    status: "ready",
    defaultSchoolID: "school-home",
    defaultSchool: {
      id: "school-home",
      name: "Home University",
      slug: "home-university",
      state: "OH",
    },
    games: [],
    schools: [],
    schoolSearchFailed: true,
  });
  assert.equal(reported.length, 1);
  assert.equal(JSON.stringify(degraded).includes("sensitive_detail"), false);
});

test("team write validators normalize typed and native inputs without accepting transport state", () => {
  const createForm = new FormData();
  createForm.set("name", "  Varsity Rocket League  ");
  createForm.set("description", "  Compete on campus.  ");
  createForm.set("school_id", " school-1 ");
  createForm.append("game_ids", " game-1 ");
  createForm.append("game_ids", "game-2");
  createForm.set("password", " TeamPass8 ");
  createForm.set("idempotency_key", idempotencyKey);
  createForm.set("cookieHeader", "must-not-be-accepted");
  assert.deepEqual(validateCreateTeamServerInput(createForm), {
    valid: true,
    value: {
      name: "Varsity Rocket League",
      description: "Compete on campus.",
      school_id: "school-1",
      game_ids: ["game-1", "game-2"],
      igdb_game_ids: [],
      other_game: "",
      password: "TeamPass8",
      idempotency_key: idempotencyKey,
    },
  });

  const invalidJoin = new FormData();
  invalidJoin.set("slug", "varsity/rocket-league");
  invalidJoin.set("password", "short");
  assert.deepEqual(validateJoinTeamServerInput(invalidJoin), {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors: { password: ["Password must be at least 8 characters."] },
    slug: "varsity/rocket-league",
  });
  assert.equal(
    validateSetTeamCaptainServerInput({
      slug: "team-a",
      user_id: "member-a",
      captain: true,
      viewer_role: "owner",
    } as never).valid,
    true,
  );
  assert.equal(
    validateTransferTeamOwnershipServerInput({
      slug: "team-a",
      new_owner_user_id: "",
    }).valid,
    false,
  );
  const leaveForm = new FormData();
  leaveForm.set("slug", " team-a ");
  const removeForm = new FormData();
  removeForm.set("slug", "team-a");
  assert.deepEqual(
    [
      validateLeaveTeamServerInput(leaveForm),
      validateRemoveTeamMemberServerInput(removeForm).valid,
    ],
    [{ valid: true, value: { slug: "team-a" } }, false],
  );
  assert.deepEqual(
    validateNewTeamSearch({ school_q: " Example ", team: "x" }),
    {
      school_q: "Example",
    },
  );
});

test("team mutations use exact Go endpoints, request cookies, and minimal responses", async () => {
  const calls: Array<{
    body: unknown;
    cookie: string | null;
    idempotencyKey: string | null;
    method: string | undefined;
    url: string;
  }> = [];
  const api = client(async (input, init) => {
    const url = requestURL(input);
    if (url.endsWith("/me")) return Response.json(profile);
    calls.push({
      body: init?.body ? JSON.parse(bodyText(init)) : undefined,
      cookie: new Headers(init?.headers).get("cookie"),
      idempotencyKey: new Headers(init?.headers).get("idempotency-key"),
      method: init?.method,
      url,
    });
    return Response.json({
      ...team,
      slug: "returned/team",
      password: "must-not-serialize",
    });
  });
  const dependencies = {
    api,
    cookieHeader: "cgn_session=server-only",
    sessionCookieValue: "server-only",
  };

  const results = await Promise.all([
    createTeamOperation(
      {
        name: "Team",
        description: "Description",
        school_id: "school-1",
        game_ids: ["game-1"],
        igdb_game_ids: [],
        other_game: "",
        password: "TeamPass8",
        idempotency_key: idempotencyKey,
      },
      dependencies,
    ),
    joinTeamOperation({ slug: "team/a", password: "TeamPass8" }, dependencies),
    setTeamCaptainOperation(
      { slug: "team/a", user_id: "member-1", captain: true },
      dependencies,
    ),
    transferTeamOwnershipOperation(
      { slug: "team/a", new_owner_user_id: "member-2" },
      dependencies,
    ),
    leaveTeamOperation({ slug: "team/a" }, dependencies),
    removeTeamMemberOperation(
      { slug: "team/a", user_id: "member-3" },
      dependencies,
    ),
  ]);

  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      "http://api:8080/teams",
      "http://api:8080/teams/team%2Fa/join",
      "http://api:8080/teams/team%2Fa/captains",
      "http://api:8080/teams/team%2Fa/transfer-ownership",
      "http://api:8080/teams/team%2Fa/leave",
      "http://api:8080/teams/team%2Fa/remove-member",
    ],
  );
  assert.deepEqual(
    calls.map(({ method }) => method),
    ["POST", "POST", "POST", "POST", "POST", "POST"],
  );
  assert.ok(calls.every(({ cookie }) => cookie === "cgn_session=server-only"));
  assert.deepEqual(
    calls.map((call) => call.idempotencyKey),
    [idempotencyKey, null, null, null, null, null],
  );
  assert.ok(calls[0]);
  assert.equal("idempotency_key" in (calls[0].body as object), false);
  assert.deepEqual(calls[1]?.body, { password: "TeamPass8" });
  assert.deepEqual(calls[2]?.body, { user_id: "member-1", captain: true });
  assert.deepEqual(calls[3]?.body, { new_owner_user_id: "member-2" });
  assert.deepEqual(calls[4]?.body, {});
  assert.deepEqual(calls[5]?.body, { user_id: "member-3" });
  assert.deepEqual(
    results.map((result) =>
      result.status === "success" ? result.redirectTo : result.status,
    ),
    [
      "/teams/returned%2Fteam?team=created",
      "/teams/returned%2Fteam?team=joined",
      "/teams/returned%2Fteam?team=captain-updated",
      "/teams/returned%2Fteam?team=ownership-transferred",
      "/teams/returned%2Fteam?team=left",
      "/teams/returned%2Fteam?team=member-removed",
    ],
  );
  assert.equal(JSON.stringify(results).includes("must-not-serialize"), false);
});

test("team writes authorize independently and leave owner checks to Go", async () => {
  let unauthenticatedCalls = 0;
  const unauthenticated = await setTeamCaptainOperation(
    { slug: "team-a", user_id: "member-a", captain: true },
    {
      api: client(async () => {
        unauthenticatedCalls += 1;
        return Response.json({});
      }),
      cookieHeader: "",
    },
  );
  assert.deepEqual(unauthenticated, {
    status: "error",
    message: "Please log in to continue.",
  });
  assert.equal(unauthenticatedCalls, 0);

  const reported: unknown[] = [];
  const forbiddenCalls: string[] = [];
  const forbidden = await transferTeamOwnershipOperation(
    { slug: "team-a", new_owner_user_id: "forged-member" },
    {
      api: client(async (input) => {
        const url = requestURL(input);
        if (url.endsWith("/me")) return Response.json(profile);
        forbiddenCalls.push(url);
        return Response.json(
          { error: "not_team_owner", detail: "private database detail" },
          { status: 403 },
        );
      }),
      cookieHeader: "cgn_session=non-owner",
      sessionCookieValue: "non-owner",
      reportError: (error) => reported.push(error),
    },
  );
  assert.deepEqual(forbidden, {
    status: "error",
    message: "Only the team owner can manage members.",
  });
  assert.deepEqual(forbiddenCalls, [
    "http://api:8080/teams/team-a/transfer-ownership",
  ]);
  assert.equal(reported.length, 1);
  assert.equal(
    JSON.stringify(forbidden).includes("private database detail"),
    false,
  );
  assert.equal(
    safeTeamMutationMessage(new Error("private response contents")),
    "Something went wrong. Please try again.",
  );
});

test("a team needs one game from the list, from search, or typed in", () => {
  const form = new FormData();
  form.set("name", "Trivia Squad");
  form.set("description", "");
  form.set("school_id", "");
  form.set("password", "TeamPass8");
  form.set("idempotency_key", idempotencyKey);
  assert.deepEqual(validateCreateTeamServerInput(form), {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors: {
      game_ids: ["Choose a game, search for one, or type its name."],
    },
  });

  form.append("igdb_game_ids", "11198");
  form.set("other_game", " Campus Trivia ");
  assert.deepEqual(validateCreateTeamServerInput(form), {
    valid: true,
    value: {
      name: "Trivia Squad",
      description: "",
      school_id: "",
      game_ids: [],
      igdb_game_ids: [11198],
      other_game: "Campus Trivia",
      password: "TeamPass8",
      idempotency_key: idempotencyKey,
    },
  });
});

test("an owner who tries to leave is told to transfer ownership first", async () => {
  const result = await leaveTeamOperation(
    { slug: "team-a" },
    {
      api: client(async (input) =>
        requestURL(input).endsWith("/me")
          ? Response.json(profile)
          : Response.json(
              { error: "team_owner_cannot_leave" },
              { status: 409 },
            ),
      ),
      cookieHeader: "cgn_session=owner",
      sessionCookieValue: "owner",
      reportError: () => {},
    },
  );

  assert.deepEqual(result, {
    status: "error",
    message: "Transfer ownership to another member before you leave the team.",
  });
});

function editPage(viewerRole: string | undefined, sessionCookieValue?: string) {
  return editTeamPageOperation(
    { slug: "team-a", schoolQuery: "" },
    {
      api: client(async (input) =>
        requestURL(input).endsWith("/games")
          ? Response.json({ games: [] })
          : Response.json({ ...team, viewer_role: viewerRole }),
      ),
      cookieHeader: sessionCookieValue ? "cgn_session=s" : "",
      ...(sessionCookieValue ? { sessionCookieValue } : {}),
      reportError: () => {},
    },
  );
}

test("only the team's owner gets the edit page", async () => {
  const results = await Promise.all([
    editPage("owner", "s"),
    editPage("captain", "s"),
    editPage(undefined, "s"),
    editPage("owner"),
  ]);

  assert.deepEqual(
    results.map((result) => result.status),
    ["ready", "forbidden", "forbidden", "unauthenticated"],
  );
});

test("the team pages load without suggested games when that request fails", async () => {
  const reported: unknown[] = [];
  const options = {
    api: client(async (input) => {
      const url = requestURL(input);
      if (url.endsWith("/games"))
        return Response.json({ error: "games_failed" }, { status: 500 });
      return Response.json(
        url.endsWith("/me") ? profile : { ...team, viewer_role: "owner" },
      );
    }),
    cookieHeader: "cgn_session=s",
    sessionCookieValue: "s",
    reportError: (error: unknown) => reported.push(error),
  };
  const pages = await Promise.all([
    newTeamPageOperation({ schoolQuery: "" }, options),
    editTeamPageOperation({ slug: "team-a", schoolQuery: "" }, options),
  ]);
  assert.deepEqual(
    pages.map((page) => (page.status === "ready" ? page.games : page.status)),
    [[], []],
  );
  assert.equal(reported.length, 2);
});

test("a team edit and a join password reset post to their endpoints and return to the team", async () => {
  const calls: { url: string; body: unknown }[] = [];
  const api = client(async (input, init) => {
    const url = requestURL(input);
    if (url.endsWith("/me")) return Response.json(profile);
    calls.push({ url, body: JSON.parse(bodyText(init)) });
    return url.endsWith("/password")
      ? new Response(null, { status: 204 })
      : Response.json({ ...team, slug: "team/a" });
  });
  const dependencies = {
    api,
    cookieHeader: "cgn_session=server-only",
    sessionCookieValue: "server-only",
  };

  const results = await Promise.all([
    editTeamOperation(
      {
        slug: "team/a",
        name: "Renamed",
        description: "",
        school_id: "",
        game_ids: ["game-1"],
        igdb_game_ids: [],
        other_game: "",
      },
      dependencies,
    ),
    resetTeamPasswordOperation(
      { slug: "team/a", password: "NewTeamPass8" },
      dependencies,
    ),
  ]);

  assert.deepEqual(
    { calls, results },
    {
      calls: [
        {
          url: "http://api:8080/teams/team%2Fa/profile",
          body: {
            name: "Renamed",
            description: "",
            school_id: "",
            game_ids: ["game-1"],
            igdb_game_ids: [],
            other_game: "",
          },
        },
        {
          url: "http://api:8080/teams/team%2Fa/password",
          body: { password: "NewTeamPass8" },
        },
      ],
      results: [
        { status: "success", redirectTo: "/teams/team%2Fa?team=edited" },
        {
          status: "success",
          redirectTo: "/teams/team%2Fa?team=password-reset",
        },
      ],
    },
  );
});
