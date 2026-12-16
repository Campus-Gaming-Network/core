import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import { eventActivityOperation } from "../src/features/event-activity/activity-operations.server.js";
import { getEventActivity } from "../src/features/event-activity/activity.functions.js";
import type { EventActivityEntry } from "../src/features/event-activity/contracts.js";
import { eventActivityLine } from "../src/features/event-activity/presentation.js";
import { getEventDetail } from "../src/features/event-slice/event.functions.js";
import { Route } from "../src/routes/events.$slug_.activity.js";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import { requestURL } from "./fetch-stub.js";
import { routeEvent } from "./route-fixtures.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/event-activity/activity.functions.js", () => ({
  getEventActivity: vi.fn(),
}));
vi.mock("../src/features/event-slice/event.functions.js", () => ({
  getEventDetail: vi.fn(),
}));

beforeEach(() => vi.clearAllMocks());

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

const edit: EventActivityEntry = {
  id: "entry-2",
  action: "event.updated",
  occurred_at: "2037-02-10T18:30:00Z",
  visibility: "public",
  changes: [
    { field: "title", before: "Campus night", after: "Private campus night" },
    {
      field: "starts_at",
      before: "2037-02-20T01:00:00Z",
      after: "2037-02-20T02:00:00Z",
    },
    { field: "online_url" },
    { field: "games", before: [], after: [{ name: "Chess", slug: "chess" }] },
    { field: "capacity", before: null, after: 20 },
  ],
};
const created: EventActivityEntry = {
  id: "entry-1",
  action: "event.created",
  occurred_at: "2037-02-01T17:00:00Z",
  visibility: "editors",
  changes: [],
};

test("an entry reads in words, in the event's time zone, with its author only for editors", () => {
  const timeZone = routeEvent.timezone;
  assert.deepEqual(
    [
      eventActivityLine(
        { ...edit, actor: { name: "Jo", public_id: "public-jo" } },
        timeZone,
      ),
      eventActivityLine({ ...created, actor: null }, timeZone),
      eventActivityLine(edit, timeZone),
    ],
    [
      {
        summary: "Details changed",
        details: [
          "Title changed from “Campus night” to “Private campus night”",
          "Start moved from Feb 19, 2037, 5:00 PM PST to Feb 19, 2037, 6:00 PM PST",
          "Online link changed",
          "Games added: Chess",
          "Capacity changed from no limit to 20",
        ],
        author: "Jo",
        when: "Feb 10, 2037, 10:30 AM PST",
      },
      {
        summary: "Event created",
        details: [],
        author: "Deleted account",
        when: "Feb 1, 2037, 9:00 AM PST",
      },
      {
        summary: "Details changed",
        details: [
          "Title changed from “Campus night” to “Private campus night”",
          "Start moved from Feb 19, 2037, 5:00 PM PST to Feb 19, 2037, 6:00 PM PST",
          "Online link changed",
          "Games added: Chess",
          "Capacity changed from no limit to 20",
        ],
        when: "Feb 10, 2037, 10:30 AM PST",
      },
    ],
  );
});

test("a match result reads by seed, winner's score first, and a correction shows both", () => {
  const entered: EventActivityEntry = {
    id: "entry-3",
    action: "event.match_result",
    occurred_at: "2037-02-20T03:00:00Z",
    visibility: "editors",
    changes: [
      {
        field: "result",
        after: {
          round: 1,
          position: 2,
          scores: [2, 1],
          walkover: false,
          winner_seed: 4,
        },
      },
    ],
  };
  const walkover: EventActivityEntry = {
    ...entered,
    changes: [
      {
        field: "result",
        after: { round: 2, position: 2, walkover: true, winner_seed: 2 },
      },
    ],
  };
  const corrected: EventActivityEntry = {
    ...entered,
    action: "event.match_result_corrected",
    changes: [
      {
        field: "result",
        before: {
          round: 1,
          position: 2,
          scores: [2, 1],
          walkover: false,
          winner_seed: 4,
        },
        after: {
          round: 1,
          position: 2,
          scores: [0, 2],
          walkover: false,
          winner_seed: 5,
        },
      },
    ],
  };
  assert.deepEqual(
    [entered, walkover, corrected]
      .map((entry) => eventActivityLine(entry, routeEvent.timezone))
      .map(({ summary, details }) => ({ summary, details })),
    [
      {
        summary: "Match result entered",
        details: ["Round 1, match 2: Seed 4 won 2–1"],
      },
      {
        summary: "Match result entered",
        details: ["Round 2, match 2: Seed 2 advanced on a walkover"],
      },
      {
        summary: "Match result corrected",
        details: [
          "Round 1, match 2 changed from Seed 4 won 2–1 to Seed 5 won 2–0",
        ],
      },
    ],
  );
});

function organizerEntry(
  action: EventActivityEntry["action"],
  changes: EventActivityEntry["changes"],
): EventActivityEntry {
  return {
    id: action,
    action,
    occurred_at: "2037-02-20T03:00:00Z",
    visibility: "editors",
    changes,
    actor: { name: "Organizer", public_id: "organizer" },
  };
}

test("tournament entries name the entrant and the status move", () => {
  assert.deepEqual(
    [
      organizerEntry("event.tournament_status", [
        { field: "status", before: "draft", after: "registration_open" },
      ]),
      organizerEntry("event.entry_approved", [
        { field: "entrant", after: { name: "Knights" } },
      ]),
      organizerEntry("event.entry_withdrawn", [
        { field: "entrant", after: { name: null } },
      ]),
    ]
      .map((line) => eventActivityLine(line, routeEvent.timezone))
      .map(({ summary, details, author }) => ({ summary, details, author })),
    [
      {
        summary: "Tournament status changed",
        details: ["Status changed from Draft to Registration open"],
        author: "Organizer",
      },
      {
        summary: "Entry approved",
        details: ["Entrant: Knights"],
        author: "Organizer",
      },
      {
        summary: "Entrant withdrew",
        details: ["Entrant: Deleted account"],
        author: "Organizer",
      },
    ],
  );
});

test("the activity read forwards the session and unlock, and maps 404 and failures", async () => {
  const requests: Array<{
    url: string;
    cookie: string | null;
    unlock: string | null;
  }> = [];
  const found = await eventActivityOperation(
    { slug: "campus/night", limit: 3, after: "cursor-a" },
    {
      api: client(async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: requestURL(input),
          cookie: headers.get("cookie"),
          unlock: headers.get("x-cgn-event-unlock"),
        });
        return Response.json({
          entries: [{ ...created, internal: "strip" }],
          next_cursor: "cursor-b",
        });
      }),
      cookieHeader: "cgn_session=value",
      unlockHeaders: { "X-CGN-Event-Unlock": "unlock-token" },
    },
  );
  const reported: unknown[] = [];
  const missing = await eventActivityOperation(
    { slug: "gone", limit: 3 },
    {
      api: client(async () =>
        Response.json({ error: "event_not_found" }, { status: 404 }),
      ),
      cookieHeader: "",
      reportError: (error) => reported.push(error),
    },
  );
  const failed = await eventActivityOperation(
    { slug: "campus-night", limit: 3 },
    {
      api: client(async () =>
        Response.json({ error: "event_unavailable" }, { status: 500 }),
      ),
      cookieHeader: "",
      reportError: (error) => reported.push(error),
    },
  );

  assert.deepEqual(
    { requests, found, missing, failed, reported: reported.length },
    {
      requests: [
        {
          url: "http://api:8080/events/campus%2Fnight/activity?limit=3&after=cursor-a",
          cookie: "cgn_session=value",
          unlock: "unlock-token",
        },
      ],
      found: {
        status: "found",
        page: { entries: [created], next_cursor: "cursor-b" },
      },
      missing: { status: "not_found" },
      failed: { status: "unavailable" },
      reported: 1,
    },
  );
});

async function renderLog(
  entries: EventActivityEntry[],
  href = "/events/campus-night/activity",
  nextCursor?: string,
) {
  vi.mocked(getEventActivity).mockResolvedValue({
    status: "found",
    page: { entries, ...(nextCursor ? { next_cursor: nextCursor } : {}) },
  });
  vi.mocked(getEventDetail).mockResolvedValue({
    status: "found",
    event: routeEvent,
  });
  return loadRoute(Route, "/events/$slug/activity", href);
}

test("an editor's log names who made each change, and an older page links back", async () => {
  const { match, render } = await renderLog(
    [
      { ...edit, actor: { name: "Jo Organizer", public_id: "public-jo" } },
      { ...created, actor: null },
    ],
    "/events/campus-night/activity?after=cursor-a",
    "cursor-b",
  );
  const markup = render();

  assert.deepEqual(vi.mocked(getEventActivity).mock.calls, [
    [{ data: { slug: "campus-night", limit: 20, after: "cursor-a" } }],
  ]);
  assert.match(markup, /Details changed<\/strong> by <!-- -->Jo Organizer/);
  assert.match(markup, /Event created<\/strong> by <!-- -->Deleted account/);
  assert.match(markup, /Games added: Chess/);
  assert.match(markup, /href="\/events\/campus-night\/activity"[^>]*>.*Newest/);
  assert.match(
    markup,
    /href="\/events\/campus-night\/activity\?after=cursor-b"/,
  );
  const meta = match?.meta;
  assert.ok(Array.isArray(meta));
  assert.ok(
    meta.some(
      (tag) => tag?.name === "robots" && tag.content === "noindex,nofollow",
    ),
  );
});

test("anyone else's log shows the public changes without an author", async () => {
  const markup = (await renderLog([edit])).render();
  assert.match(
    markup,
    /Title changed from “Campus night” to “Private campus night”/,
  );
  assert.doesNotMatch(markup, /<\/strong> by /);
  assert.doesNotMatch(markup, /Older|Newest/);
});

test("an event with no updates says so, and a log that is not found is a 404", async () => {
  const empty = (await renderLog([])).render();
  assert.match(empty, /No updates yet\./);

  vi.mocked(getEventActivity).mockResolvedValue({ status: "not_found" });
  const { response } = await loadRoute(
    Route,
    "/events/$slug/activity",
    "/events/locked/activity",
  );
  assert.deepEqual(
    response?.type === "render"
      ? { type: response.type, status: response.status }
      : response,
    { type: "render", status: 404 },
  );
  assert.equal(vi.mocked(getEventDetail).mock.calls.length, 1);
});
