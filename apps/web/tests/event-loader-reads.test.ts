import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import {
  setPrivateNoStoreResponse,
  setViewerResponseCache,
} from "../src/server/request-boundary.server.js";
import { getEventViewerSession } from "../src/features/event-slice/auth.functions.js";
import { getEventDetail } from "../src/features/event-slice/event.functions.js";
import { getEventAttendees } from "../src/features/people-slice/people.functions.js";
import { getEventActivity } from "../src/features/event-activity/activity.functions.js";
import { getTournamentEntries } from "../src/features/tournament-registration/tournament.functions.js";
import { getTournamentMatches } from "../src/features/tournament-bracket/bracket.functions.js";
import { Route as EventRoute } from "../src/routes/events.$slug.js";
import { Route as TournamentRoute } from "../src/routes/events.$slug_.tournament.js";

const responseHeaders = new Map<string, string>();

vi.mock("@tanstack/react-start/server", () => ({
  getResponseHeader: (name: string) => responseHeaders.get(name),
  setResponseHeader: (name: string, value: string) => {
    responseHeaders.set(name, value);
  },
}));
vi.mock("../src/features/event-slice/auth.functions.js", () => ({
  getEventViewerSession: vi.fn(),
}));
vi.mock("../src/features/event-slice/event.functions.js", () => ({
  cancelEvent: vi.fn(),
  getEventDetail: vi.fn(),
  reportEvent: vi.fn(),
  setEventInterest: vi.fn(),
  unlockEvent: vi.fn(),
}));
vi.mock("../src/features/people-slice/people.functions.js", () => ({
  getEventAttendees: vi.fn(),
}));
vi.mock("../src/features/event-activity/activity.functions.js", () => ({
  getEventActivity: vi.fn(),
}));
vi.mock(
  "../src/features/tournament-registration/tournament.functions.js",
  () => ({
    getRegistrationTeams: vi.fn(),
    getTournamentEntries: vi.fn(),
  }),
);
vi.mock("../src/features/tournament-bracket/bracket.functions.js", () => ({
  getTournamentMatches: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  responseHeaders.clear();
});

const privateNoStore = { "cache-control": "private, no-store", vary: "Cookie" };

test("a signed-out read finishing after the private detail read keeps the response private", () => {
  setPrivateNoStoreResponse();
  setViewerResponseCache(false);

  assert.deepEqual(Object.fromEntries(responseHeaders), privateNoStore);
});

test("the private detail read finishing after a signed-out read makes the response private", () => {
  setViewerResponseCache(false);
  setPrivateNoStoreResponse();

  assert.deepEqual(Object.fromEntries(responseHeaders), privateNoStore);
});

test("a signed-out read alone stays publicly revalidated", () => {
  setViewerResponseCache(false);

  assert.deepEqual(Object.fromEntries(responseHeaders), {
    "cache-control": "public, max-age=0, must-revalidate",
    vary: "Cookie",
  });
});

// Hands each read a promise the test settles, so a read that started only
// after another finished would not have been called yet.
function pendingReads(...reads: Array<(...args: never[]) => unknown>) {
  return reads.map((read) => {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((done) => {
      resolve = done;
    });
    vi.mocked(read).mockReturnValue(promise as never);
    return { resolve };
  });
}

const loaderArgs = {
  context: { publicOrigin: "https://cgn.test" },
  params: { slug: "lan-night" },
} as never;

const event = {
  slug: "lan-night",
  title: "LAN night",
  viewer_can_edit: true,
};

test("the event page starts the session and detail reads together, then the rest together", async () => {
  const [session, detail] = pendingReads(getEventViewerSession, getEventDetail);
  const [attendees, activity] = pendingReads(
    getEventAttendees,
    getEventActivity,
  );

  const loader = EventRoute.options.loader;
  assert.ok(typeof loader === "function");
  const loading = loader(loaderArgs);
  assert.equal(vi.mocked(getEventViewerSession).mock.calls.length, 1);
  assert.equal(vi.mocked(getEventDetail).mock.calls.length, 1);

  detail.resolve({ status: "found", event });
  session.resolve({ status: "authenticated", authenticated: true });
  await vi.waitFor(() =>
    assert.equal(vi.mocked(getEventActivity).mock.calls.length, 1),
  );
  assert.equal(vi.mocked(getEventAttendees).mock.calls.length, 1);

  activity.resolve({ status: "found", page: { entries: [] } });
  attendees.resolve({ status: "found", people: [] });
  const data = await loading;

  assert.deepEqual(data.attendees, { status: "found", people: [] });
});

test("tournament settings start the entries, bracket, and detail reads together", async () => {
  vi.mocked(getEventViewerSession).mockResolvedValue({
    status: "authenticated",
    authenticated: true,
  } as never);
  const [entries, bracket, detail] = pendingReads(
    getTournamentEntries,
    getTournamentMatches,
    getEventDetail,
  );

  const loader = TournamentRoute.options.loader;
  assert.ok(typeof loader === "function");
  const loading = loader(loaderArgs);
  await vi.waitFor(() =>
    assert.equal(vi.mocked(getEventDetail).mock.calls.length, 1),
  );
  assert.equal(vi.mocked(getTournamentEntries).mock.calls.length, 1);
  assert.equal(vi.mocked(getTournamentMatches).mock.calls.length, 1);

  detail.resolve({ status: "found", event });
  bracket.resolve({ status: "ready", matches: [] });
  entries.resolve({ status: "unavailable" });
  const data = await loading;

  assert.deepEqual(data.entries, { status: "unavailable" });
});
