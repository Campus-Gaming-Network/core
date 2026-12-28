import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  type CreateEventPayload,
  type EventMutationPayload,
} from "../src/features/event-slice/contracts.js";
import {
  validateCreateEventServerInput,
  validateEventInterestServerInput,
  validateReportEventServerInput,
  validateUpdateEventServerInput,
} from "../src/features/event-slice/event-input.js";
import { validateNewEventSearch } from "../src/features/event-slice/event-search.js";
import {
  cancelEventOperation,
  createEventOperation,
  editEventPageOperation,
  eventInterestOperation,
  newEventPageOperation,
  reportEventOperation,
  updateEventOperation,
} from "../src/features/event-slice/event-operations.server.js";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import { bodyText, requestURL } from "./fetch-stub.js";

const school = {
  id: "school-1",
  name: "Example University",
  slug: "example-university",
  city: "Irvine",
  state: "CA",
};
const game = { id: "game-1", name: "Example Game", slug: "example-game" };
const idempotencyKey = "5b0e7f5c-3f4d-4d8e-9a71-6c2b1e0f9d34";
const event = {
  id: "event-1",
  title: "Campus tournament",
  slug: "campus-tournament",
  description: "Bring your controller.",
  visibility: "public" as const,
  format: "in_person" as const,
  starts_at: "2037-02-20T02:00:00.000Z",
  ends_at: "2037-02-20T05:00:00.000Z",
  timezone: "America/Los_Angeles",
  location_name: "Student Union",
  capacity: 32,
  rsvp_yes_count: 2,
  interest_count: 4,
  lifecycle: "upcoming" as const,
  cost: "unspecified" as const,
  host_school: school,
  games: [{ ...game, has_cover: true }],
  revision: 0,
  updated_at: "2037-02-01T17:00:00Z",
  viewer_can_edit: true,
};

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

function validEventForm(): FormData {
  const form = new FormData();
  form.set("title", "  Campus tournament  ");
  form.set("description", " Bring your controller. ");
  form.set("host_school_id", school.id);
  form.set("host", " team:team-1 ");
  form.append("game_ids", ` ${game.id} `);
  form.set("visibility", "public");
  form.set("format", "in_person");
  form.set("audience", "campus");
  form.set("event_type", "lan");
  form.set("starts_at", "2037-02-19T21:00");
  form.set("ends_at", "2037-02-20T00:00");
  form.set("timezone", "America/New_York");
  form.set("location_name", "Student Union");
  form.set("address", "");
  form.set("online_url", "");
  form.set("private_password", "");
  form.set("capacity", "32");
  form.set("cost", "paid");
  form.set("payment_note", "");
  form.set("payment_url", "");
  form.set("idempotency_key", idempotencyKey);
  return form;
}

test("the Hosted by choice names a team, a club, or neither", () => {
  const hosts = ["team:team-1", "club:club-1", ""].map((host) => {
    const form = validEventForm();
    form.set("host", host);
    form.set("recurrence_rule", "weekly");
    form.set("recurrence_until", "2037-03-19");
    const result = validateCreateEventServerInput(form);
    return result.valid
      ? [result.value.host_team_id, result.value.host_club_id]
      : result;
  });

  assert.deepEqual(hosts, [
    ["team-1", ""],
    ["", "club-1"],
    ["", ""],
  ]);
});

test("event create validation normalizes payloads, local times, and recurrence", () => {
  const form = validEventForm();
  form.set("recurrence_rule", "weekly");
  form.set("recurrence_until", "2037-03-19");
  const result = validateCreateEventServerInput(form);

  assert.equal(result.valid, true);
  if (!result.valid) assert.fail("valid event was rejected");
  assert.deepEqual(result.value, {
    title: "Campus tournament",
    description: "Bring your controller.",
    host_school_id: school.id,
    host_team_id: "team-1",
    host_club_id: "",
    game_ids: [game.id],
    igdb_game_ids: [],
    other_game: "",
    visibility: "public",
    format: "in_person",
    audience: "campus",
    event_type: "lan",
    starts_at: "2037-02-20T02:00:00.000Z",
    ends_at: "2037-02-20T05:00:00.000Z",
    timezone: "America/New_York",
    location_name: "Student Union",
    address: "",
    online_url: "",
    private_password: "",
    capacity: 32,
    cost: "paid",
    payment_note: "",
    payment_url: "",
    recurrence_rule: "weekly",
    recurrence_until: "2037-03-19",
    idempotency_key: idempotencyKey,
  });
});

test("event create rejects a capacity the database cannot store", () => {
  const form = validEventForm();
  form.set("capacity", "2147483648");
  form.set("recurrence_rule", "");
  const result = validateCreateEventServerInput(form);

  assert.deepEqual(!result.valid && result.fieldErrors, {
    capacity: ["Capacity must be 2,147,483,647 or fewer."],
  });
});

test("event create and update require an audience", () => {
  const create = validEventForm();
  create.set("recurrence_rule", "");
  const update = validEventForm();
  update.set("slug", "campus-tournament");
  for (const audience of ["", "everyone"]) {
    create.set("audience", audience);
    update.set("audience", audience);
    for (const result of [
      validateCreateEventServerInput(create),
      validateUpdateEventServerInput(update),
    ]) {
      assert.equal(result.valid, false);
      if (result.valid) assert.fail("event without an audience was accepted");
      assert.deepEqual(result.fieldErrors, {
        audience: ["Choose who this event is for."],
      });
    }
  }
});

test("event create and update require an event type", () => {
  const create = validEventForm();
  create.set("recurrence_rule", "");
  const update = validEventForm();
  update.set("slug", "campus-tournament");
  for (const eventType of ["", "bracket"]) {
    create.set("event_type", eventType);
    update.set("event_type", eventType);
    for (const result of [
      validateCreateEventServerInput(create),
      validateUpdateEventServerInput(update),
    ]) {
      assert.equal(result.valid, false);
      if (result.valid) assert.fail("event without a type was accepted");
      assert.deepEqual(result.fieldErrors, {
        event_type: ["Choose an event type."],
      });
    }
  }
});

test("event cost is unspecified unless the organizer says and rejects unknown values", () => {
  const form = validEventForm();
  form.set("recurrence_rule", "");
  form.delete("cost");
  const unsaid = validateCreateEventServerInput(form);
  if (!unsaid.valid) assert.fail("event without a cost was rejected");
  assert.equal(unsaid.value.cost, "unspecified");

  form.set("cost", "donation");
  const unknown = validateCreateEventServerInput(form);
  if (unknown.valid) assert.fail("unknown cost was accepted");
  assert.deepEqual(unknown.fieldErrors, {
    cost: ["Choose whether the event is free, paid, or not specified."],
  });
});

test("event update rejects recurrence fields and create enforces relationships and DST", () => {
  const update = validEventForm();
  update.set("slug", " campus/tournament ");
  const validUpdate = validateUpdateEventServerInput(update);
  assert.equal(validUpdate.valid, true);
  if (!validUpdate.valid) assert.fail("valid update was rejected");
  assert.equal(validUpdate.value.slug, "campus/tournament");
  assert.equal("recurrence_rule" in validUpdate.value, false);
  assert.equal("recurrence_until" in validUpdate.value, false);

  update.set("recurrence_rule", "weekly");
  const immutable = validateUpdateEventServerInput(update);
  assert.equal(immutable.valid, false);
  if (immutable.valid) assert.fail("recurrence mutation was accepted");
  assert.deepEqual(immutable.fieldErrors.recurrence_rule, [
    "Recurrence settings cannot be changed after an event is created.",
  ]);

  const missingEnd = validEventForm();
  missingEnd.set("recurrence_rule", "weekly");
  const recurrence = validateCreateEventServerInput(missingEnd);
  assert.equal(recurrence.valid, false);
  if (recurrence.valid) assert.fail("incomplete recurrence was accepted");
  assert.deepEqual(recurrence.fieldErrors.recurrence_until, [
    "Choose when the recurrence ends.",
  ]);

  const gap = validEventForm();
  gap.set("starts_at", "2026-03-08T02:30");
  gap.set("ends_at", "2026-03-08T04:00");
  gap.set("timezone", "America/Los_Angeles");
  gap.set("recurrence_rule", "");
  const invalidGap = validateCreateEventServerInput(gap);
  assert.equal(invalidGap.valid, false);
  if (invalidGap.valid) assert.fail("DST gap was accepted");
  assert.deepEqual(invalidGap.fieldErrors.starts_at, [
    "Start time does not exist because clocks move forward. Choose another time.",
  ]);
});

test("private password, reports, interest, and search use strict field validation", () => {
  const privateForm = validEventForm();
  privateForm.set("visibility", "private");
  privateForm.set("recurrence_rule", "");
  const privateEvent = validateCreateEventServerInput(privateForm);
  assert.equal(privateEvent.valid, false);
  if (privateEvent.valid)
    assert.fail("passwordless private event was accepted");
  assert.deepEqual(privateEvent.fieldErrors.private_password, [
    "Private events require a password of at least 8 characters.",
  ]);

  const report = new FormData();
  report.set("slug", " event/one ");
  report.set("reason", "   ");
  const invalidReport = validateReportEventServerInput(report);
  assert.equal(invalidReport.valid, false);
  if (invalidReport.valid) assert.fail("empty report was accepted");
  assert.deepEqual(invalidReport.fieldErrors.reason, ["Reason is required."]);

  const interest = new FormData();
  interest.set("slug", "event/one");
  interest.set("interested", "sometimes");
  assert.equal(validateEventInterestServerInput(interest).valid, false);
  assert.deepEqual(
    validateEventInterestServerInput({ slug: " event/one ", interested: true }),
    {
      valid: true,
      value: { slug: "event/one", interested: true },
    },
  );

  assert.deepEqual(
    validateNewEventSearch({
      school_q: [" Example ", "ignored"],
      event: "failed",
    }),
    { school_q: "Example", event: "failed" },
  );
  assert.deepEqual(validateNewEventSearch({ school_q: "x".repeat(121) }), {});
});

test("new-event page data enforces auth then loads default profile and catalogs", async () => {
  let anonymousCalls = 0;
  const anonymous = await newEventPageOperation(
    { schoolQuery: "" },
    {
      api: client(async () => {
        anonymousCalls += 1;
        return Response.json({});
      }),
      cookieHeader: "analytics=value",
    },
  );
  assert.deepEqual(anonymous, { status: "unauthenticated" });
  assert.equal(anonymousCalls, 0);

  const calls: Array<{ path: string; cookie: string | null }> = [];
  const ready = await newEventPageOperation(
    { schoolQuery: " Example " },
    {
      api: client(async (input, init) => {
        const path =
          new URL(requestURL(input)).pathname +
          new URL(requestURL(input)).search;
        calls.push({ path, cookie: new Headers(init?.headers).get("cookie") });
        if (path === "/me") {
          return Response.json({
            email: "private@example.test",
            id: "viewer-1",
            home_school_id: school.id,
            home_school: { ...school, private_note: "strip" },
            timezone: "America/New_York",
            session: "strip",
          });
        }
        if (path === "/games") {
          return Response.json({ games: [{ ...game, internal_rank: 1 }] });
        }
        if (path === "/me/teams?limit=25") {
          return Response.json({ teams: myTeams });
        }
        if (path === "/me/clubs") return Response.json({ clubs: myClubs });
        return Response.json({
          schools: [{ ...school, internal_note: "strip" }],
          limit: 50,
          offset: 0,
          has_more: false,
        });
      }),
      cookieHeader: "cgn_session=session-value",
      sessionCookieValue: "session-value",
    },
  );

  assert.equal(ready.status, "ready");
  if (ready.status !== "ready") assert.fail("new event page did not load");
  assert.equal(ready.defaultSchoolID, school.id);
  // The profile says Eastern, but the home school is in California.
  assert.equal(ready.defaultTimeZone, "America/Los_Angeles");
  assert.deepEqual(ready.defaultSchool, school);
  assert.deepEqual(ready.games, [game]);
  assert.deepEqual(ready.schools, [school]);
  assert.deepEqual(ready.hostTeams, [
    { id: "team-1", name: "Red Team", slug: "red-team" },
    { id: "team-2", name: "Blue Team", slug: "blue-team" },
  ]);
  assert.deepEqual(ready.hostClubs, [
    {
      id: "club-1",
      name: "Smash Club",
      slug: "smash-club",
      school: { id: school.id, name: school.name },
    },
    {
      id: "club-2",
      name: "Chess Club",
      slug: "chess-club",
      school: { id: school.id, name: school.name },
    },
  ]);
  assert.equal(JSON.stringify(ready).includes("private@example.test"), false);
  assert.equal(JSON.stringify(ready).includes("internal"), false);
  assert.deepEqual(calls[0], {
    path: "/me",
    cookie: "cgn_session=session-value",
  });
  assert.deepEqual(
    Object.fromEntries(
      calls.slice(1).map(({ path, cookie }) => [path, cookie]),
    ),
    {
      "/games": null,
      "/me/teams?limit=25": "cgn_session=session-value",
      "/me/clubs": "cgn_session=session-value",
      "/schools?q=Example&limit=50": null,
    },
  );
});

test("new-event page for someone without a home school has no default school and uses the profile's time zone", async () => {
  const ready = await newEventPageOperation(
    { schoolQuery: "" },
    {
      api: client(async (input) => {
        const { pathname } = new URL(requestURL(input));
        if (pathname === "/me") {
          return Response.json({ id: "viewer-1", timezone: "America/Denver" });
        }
        return Response.json({ games: [game], teams: [], clubs: [] });
      }),
      cookieHeader: "cgn_session=session-value",
      sessionCookieValue: "session-value",
    },
  );
  assert.deepEqual(ready, {
    status: "ready",
    defaultSchoolID: "",
    defaultTimeZone: "America/Denver",
    games: [game],
    hostTeams: [],
    hostClubs: [],
    schools: [],
    schoolSearchFailed: false,
  });
});

const myTeams = [
  { id: "team-1", name: "Red Team", slug: "red-team", viewer_role: "owner" },
  {
    id: "team-2",
    name: "Blue Team",
    slug: "blue-team",
    viewer_role: "captain",
  },
  { id: "team-3", name: "Gold Team", slug: "gold-team", viewer_role: "member" },
];

const myClubs = [
  ["club-1", "Smash Club", "smash-club", "owner"],
  ["club-2", "Chess Club", "chess-club", "editor"],
  ["club-3", "Go Club", "go-club", "member"],
].map(([id, name, slug, viewer_role]) => ({
  id,
  name,
  slug,
  school: { id: school.id, name: school.name, slug: school.slug },
  viewer_role,
}));

test("new-event catalogs keep school failure inline and make game failure fatal", async () => {
  const reported: unknown[] = [];
  const schoolFailure = await newEventPageOperation(
    { schoolQuery: "Example" },
    {
      api: client(async (input) => {
        const path = new URL(requestURL(input)).pathname;
        if (path === "/me") {
          return Response.json({
            id: "viewer-1",
            home_school_id: school.id,
            timezone: "America/Los_Angeles",
          });
        }
        if (path === "/games") return Response.json({ games: [game] });
        return Response.json(
          { error: "private_database_error" },
          { status: 503 },
        );
      }),
      cookieHeader: "cgn_session=value",
      sessionCookieValue: "value",
      reportError: (error) => reported.push(error),
    },
  );
  assert.equal(schoolFailure.status, "ready");
  if (schoolFailure.status !== "ready") assert.fail("school failure was fatal");
  assert.equal(schoolFailure.schoolSearchFailed, true);
  assert.deepEqual(schoolFailure.schools, []);
  assert.deepEqual(
    [schoolFailure.hostTeams, schoolFailure.hostClubs],
    [[], []],
  );

  const gameFailure = await newEventPageOperation(
    { schoolQuery: "" },
    {
      api: client(async (input) =>
        new URL(requestURL(input)).pathname === "/me"
          ? Response.json({
              id: "viewer-1",
              home_school_id: school.id,
              timezone: "America/Los_Angeles",
            })
          : Response.json({ error: "private_database_error" }, { status: 503 }),
      ),
      cookieHeader: "cgn_session=value",
      sessionCookieValue: "value",
      reportError: (error) => reported.push(error),
    },
  );
  assert.equal(gameFailure.status, "ready");
  if (gameFailure.status !== "ready") assert.fail("game failure was fatal");
  assert.deepEqual(gameFailure.games, []);
  // Schools, teams, and clubs in the first read; games, teams, and clubs in
  // the second.
  assert.equal(reported.length, 6);
});

test("edit page distinguishes missing, locked, cancelled, forbidden, ended, and editable events", async () => {
  async function editWith(detailResponse: Response) {
    const calls: string[] = [];
    const result = await editEventPageOperation(
      { slug: "campus/tournament", schoolQuery: "" },
      {
        api: client(async (input) => {
          const path = new URL(requestURL(input)).pathname;
          calls.push(path);
          if (path === "/me") {
            return Response.json({
              id: "viewer-1",
              home_school_id: school.id,
              timezone: "America/Los_Angeles",
            });
          }
          if (path === "/games") return Response.json({ games: [game] });
          if (path === "/me/teams") return Response.json({ teams: myTeams });
          if (path === "/me/clubs") return Response.json({ clubs: myClubs });
          return detailResponse.clone();
        }),
        cookieHeader: "cgn_session=value",
        sessionCookieValue: "value",
      },
    );
    return { calls, result };
  }

  const missing = await editWith(
    Response.json({ error: "event_not_found" }, { status: 404 }),
  );
  assert.deepEqual(missing.result, { status: "not_found" });
  assert.deepEqual(missing.calls, ["/me", "/events/campus%2Ftournament"]);

  const locked = await editWith(
    Response.json({
      slug: "campus/tournament",
      visibility: "private",
      locked: true,
    }),
  );
  assert.deepEqual(locked.result, { status: "denied", reason: "locked" });
  assert.deepEqual(locked.calls, ["/me", "/events/campus%2Ftournament"]);

  const forbidden = await editWith(
    Response.json({ ...event, viewer_can_edit: false }),
  );
  assert.deepEqual(forbidden.result, { status: "denied", reason: "forbidden" });
  assert.deepEqual(forbidden.calls, ["/me", "/events/campus%2Ftournament"]);

  const cancelled = await editWith(
    Response.json({ ...event, cancelled_at: "2031-05-01T12:00:00Z" }),
  );
  assert.deepEqual(cancelled.result, { status: "denied", reason: "cancelled" });

  const ended = await editWith(Response.json({ ...event, lifecycle: "ended" }));
  assert.deepEqual(ended.result, { status: "denied", reason: "ended" });
  assert.deepEqual(ended.calls, ["/me", "/events/campus%2Ftournament"]);

  const editable = await editWith(
    Response.json({ ...event, internal_note: "strip" }),
  );
  assert.equal(editable.result.status, "ready");
  if (editable.result.status !== "ready") assert.fail("editor was denied");
  assert.deepEqual(editable.result.event, event);
  assert.equal(editable.result.viewerID, "viewer-1");
  assert.deepEqual(editable.calls.slice(0, 2), [
    "/me",
    "/events/campus%2Ftournament",
  ]);
  assert.deepEqual(editable.calls.slice(2).sort(), [
    "/games",
    "/me/clubs",
    "/me/teams",
  ]);

  // An event keeps its team after its editor stops leading it, so the form
  // still offers that team first.
  const oldTeam = { id: "team-9", name: "Old Team", slug: "old-team" };
  const teamHosted = await editWith(
    Response.json({ ...event, host_team: oldTeam }),
  );
  if (teamHosted.result.status !== "ready") assert.fail("editor was denied");
  assert.deepEqual(teamHosted.result.hostTeams, [
    oldTeam,
    { id: "team-1", name: "Red Team", slug: "red-team" },
    { id: "team-2", name: "Blue Team", slug: "blue-team" },
  ]);

  const oldClub = { id: "club-9", name: "Old Club", slug: "old-club" };
  const clubHosted = await editWith(
    Response.json({ ...event, host_club: oldClub }),
  );
  if (clubHosted.result.status !== "ready") assert.fail("editor was denied");
  assert.deepEqual(
    clubHosted.result.hostClubs.map((club) => club.id),
    ["club-9", "club-1", "club-2"],
  );
});

test("event writes forward exact auth, method, payload, and safe returned DTOs", async () => {
  const requests: Array<{ path: string; init?: RequestInit; body: unknown }> =
    [];
  const api = client(async (input, init) => {
    requests.push({
      path: new URL(requestURL(input)).pathname,
      init,
      body: init?.body ? JSON.parse(bodyText(init)) : undefined,
    });
    const path = new URL(requestURL(input)).pathname;
    if (path.endsWith("/report")) return Response.json({ id: "report-1" });
    if (init?.method === "DELETE" && !path.endsWith("/interest")) {
      return new Response(null, { status: 204 });
    }
    return Response.json({ ...event, internal_token: "strip" });
  });
  const createForm = validEventForm();
  createForm.set("recurrence_rule", "");
  const createValidated = validateCreateEventServerInput(createForm);
  assert.equal(createValidated.valid, true);
  if (!createValidated.valid) assert.fail("create payload was invalid");
  const payload = createValidated.value;

  const created = await createEventOperation(payload, {
    api,
    cookieHeader: "cgn_session=value",
  });
  const updated = await updateEventOperation(
    { slug: "old/event", ...withoutCreateOnlyFields(payload) },
    { api, cookieHeader: "cgn_session=value" },
  );
  const reported = await reportEventOperation(
    {
      slug: "event/one",
      reason: "Spam listing",
      idempotency_key: idempotencyKey,
    },
    { api, cookieHeader: "cgn_session=value" },
  );
  const interested = await eventInterestOperation(
    { slug: "event/one", interested: true },
    {
      api,
      cookieHeader: "cgn_session=value",
      unlockHeaders: { "X-CGN-Event-Unlock": "unlock-value" },
    },
  );
  const uninterested = await eventInterestOperation(
    { slug: "event/one", interested: false },
    { api, cookieHeader: "cgn_session=value" },
  );
  const cancelled = await cancelEventOperation(
    { slug: "event/one" },
    { api, cookieHeader: "cgn_session=value" },
  );

  assert.equal(created.status, "success");
  if (created.status !== "success") assert.fail("create failed");
  assert.equal(created.redirectTo, "/events/campus-tournament?event=created");
  assert.equal(JSON.stringify(created).includes("internal_token"), false);
  assert.equal(updated.status, "success");
  if (updated.status !== "success") assert.fail("update failed");
  assert.equal(updated.redirectTo, "/events/campus-tournament?event=updated");
  assert.deepEqual(reported, {
    status: "success",
    message: "Report submitted for review.",
  });
  assert.deepEqual(interested, {
    redirectTo: "/events/campus-tournament?event=interest-added",
  });
  assert.deepEqual(uninterested, {
    redirectTo: "/events/campus-tournament?event=interest-removed",
  });
  assert.deepEqual(cancelled, { redirectTo: "/events?event=cancelled" });

  assert.deepEqual(
    requests.map(({ path, init }) => ({
      path,
      method: init?.method,
      cookie: new Headers(init?.headers).get("cookie"),
      unlock: new Headers(init?.headers).get("x-cgn-event-unlock"),
      idempotencyKey: new Headers(init?.headers).get("idempotency-key"),
    })),
    [
      {
        path: "/events",
        method: "POST",
        cookie: "cgn_session=value",
        unlock: null,
        idempotencyKey,
      },
      {
        path: "/events/old%2Fevent",
        method: "PATCH",
        cookie: "cgn_session=value",
        unlock: null,
        idempotencyKey: null,
      },
      {
        path: "/events/event%2Fone/report",
        method: "POST",
        cookie: "cgn_session=value",
        unlock: null,
        idempotencyKey,
      },
      {
        path: "/events/event%2Fone/interest",
        method: "POST",
        cookie: "cgn_session=value",
        unlock: "unlock-value",
        idempotencyKey: null,
      },
      {
        path: "/events/event%2Fone/interest",
        method: "DELETE",
        cookie: "cgn_session=value",
        unlock: null,
        idempotencyKey: null,
      },
      {
        path: "/events/event%2Fone",
        method: "DELETE",
        cookie: "cgn_session=value",
        unlock: null,
        idempotencyKey: null,
      },
    ],
  );
  assert.deepEqual(requests[2]?.body, { reason: "Spam listing" });
  assert.ok(requests[1]);
  assert.equal("slug" in (requests[1].body as object), false);
  assert.equal("recurrence_rule" in (requests[1].body as object), false);
  assert.ok(requests[0]);
  assert.equal("idempotency_key" in (requests[0].body as object), false);
  assert.equal("idempotency_key" in (requests[1].body as object), false);
});

test("event write failures never expose backend error strings", async () => {
  const api = client(async () =>
    Response.json(
      { error: "private_database_connection_secret" },
      { status: 500 },
    ),
  );
  const payload = validPayload();
  const created = await createEventOperation(
    { ...payload, idempotency_key: idempotencyKey },
    {
      api,
      cookieHeader: "cgn_session=value",
      reportError: () => undefined,
    },
  );
  const report = await reportEventOperation(
    { slug: "event", reason: "Spam", idempotency_key: idempotencyKey },
    { api, cookieHeader: "cgn_session=value", reportError: () => undefined },
  );
  const interest = await eventInterestOperation(
    { slug: "event", interested: true },
    { api, cookieHeader: "cgn_session=value", reportError: () => undefined },
  );
  const cancel = await cancelEventOperation(
    { slug: "event" },
    { api, cookieHeader: "cgn_session=value", reportError: () => undefined },
  );

  assert.deepEqual(created, {
    status: "error",
    message: "Something went wrong. Please try again.",
  });
  assert.deepEqual(report, {
    status: "error",
    message: "Something went wrong. Please try again.",
  });
  assert.deepEqual(interest, {
    redirectTo: "/events/event?event=interest-failed",
  });
  assert.deepEqual(cancel, {
    redirectTo: "/events/event?event=cancel-failed",
  });
  assert.equal(
    JSON.stringify([created, report, interest, cancel]).includes("secret"),
    false,
  );
});

function withoutCreateOnlyFields(
  payload: CreateEventPayload,
): EventMutationPayload {
  const {
    recurrence_rule: _rule,
    recurrence_until: _until,
    idempotency_key: _key,
    ...eventPayload
  } = payload;
  return eventPayload;
}

function validPayload(): EventMutationPayload {
  return {
    title: "Campus tournament",
    description: "Bring your controller.",
    host_school_id: school.id,
    host_team_id: "",
    host_club_id: "",
    game_ids: [game.id],
    igdb_game_ids: [],
    other_game: "",
    visibility: "public",
    format: "in_person",
    audience: "campus",
    event_type: "lan",
    starts_at: "2037-02-20T02:00:00.000Z",
    ends_at: "2037-02-20T05:00:00.000Z",
    timezone: "America/Los_Angeles",
    location_name: "Student Union",
    address: "",
    online_url: "",
    private_password: "",
    capacity: 32,
    cost: "unspecified",
    payment_note: "",
    payment_url: "",
  };
}

test("an event takes games from the list, from search, or typed in, or none at all", () => {
  const searched = validEventForm();
  searched.set("recurrence_rule", "");
  searched.delete("game_ids");
  searched.append("igdb_game_ids", "11198");
  searched.set("other_game", "  Campus Trivia  ");
  const accepted = validateCreateEventServerInput(searched);
  if (!accepted.valid) assert.fail(JSON.stringify(accepted.fieldErrors));
  assert.deepEqual(
    {
      game_ids: accepted.value.game_ids,
      igdb_game_ids: accepted.value.igdb_game_ids,
      other_game: accepted.value.other_game,
    },
    { game_ids: [], igdb_game_ids: [11198], other_game: "Campus Trivia" },
  );

  // An informational meeting may be about no game.
  const none = validEventForm();
  none.set("recurrence_rule", "");
  none.delete("game_ids");
  const meeting = validateCreateEventServerInput(none);
  if (!meeting.valid) assert.fail(JSON.stringify(meeting.fieldErrors));
  assert.deepEqual(
    {
      game_ids: meeting.value.game_ids,
      igdb_game_ids: meeting.value.igdb_game_ids,
      other_game: meeting.value.other_game,
    },
    { game_ids: [], igdb_game_ids: [], other_game: "" },
  );
});

test("an edit the API refuses for permission says so", async () => {
  const form = validEventForm();
  form.set("recurrence_rule", "");
  const validated = validateCreateEventServerInput(form);
  if (!validated.valid) assert.fail("payload was invalid");
  const refused = await updateEventOperation(
    {
      slug: "someone-elses-event",
      ...withoutCreateOnlyFields(validated.value),
    },
    {
      api: client(async () =>
        Response.json({ error: "not_event_organizer" }, { status: 403 }),
      ),
      cookieHeader: "cgn_session=value",
      reportError: () => undefined,
    },
  );
  assert.deepEqual(refused, {
    status: "error",
    message: "Only an event organizer can change that event.",
  });
});

test("creating a tournament-type event goes on to its tournament settings", async () => {
  const created = await createEventOperation(
    { ...validPayload(), idempotency_key: idempotencyKey },
    {
      api: client(async () =>
        Response.json({ ...event, event_type: "tournament" }, { status: 201 }),
      ),
      cookieHeader: "cgn_session=value",
    },
  );
  assert.deepEqual(
    created.status === "success" ? created.redirectTo : created,
    "/events/campus-tournament/tournament?settings=created",
  );
});

test("a start time in the past is reported on the start field", async () => {
  const dependencies = {
    api: client(async () =>
      Response.json({ error: "event_starts_in_past" }, { status: 422 }),
    ),
    cookieHeader: "cgn_session=value",
    reportError: () => undefined,
  };
  const payload = { ...validPayload(), idempotency_key: idempotencyKey };
  const message =
    "That start time has passed. Choose a time that is still ahead.";
  const refused = {
    status: "error",
    message,
    fieldErrors: { starts_at: [message] },
  };

  assert.deepEqual(
    [
      await createEventOperation(payload, dependencies),
      await updateEventOperation(
        { slug: "event", ...withoutCreateOnlyFields(payload) },
        dependencies,
      ),
    ],
    [refused, refused],
  );
});
