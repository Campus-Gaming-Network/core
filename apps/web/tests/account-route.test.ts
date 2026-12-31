import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import {
  getAccountDashboard,
  getEventPage,
} from "../src/features/account-slice/account.functions.js";
import { Route as AccountRoute } from "../src/routes/account.js";
import { Route as EventsRoute } from "../src/routes/account_.events.js";
import { Route as SchoolsRoute } from "../src/routes/account_.schools.js";
import { loadRoute } from "./route-test.js";
import { routeAccount, routeEvent } from "./route-fixtures.js";

vi.mock("../src/features/account-slice/account.functions.js", () => ({
  getAccountDashboard: vi.fn(),
  getEventPage: vi.fn(),
}));
beforeEach(() => vi.clearAllMocks());

test("the old account page sends its links to Your events", async () => {
  const { response } = await loadRoute(AccountRoute, "/account");
  assert.equal(
    response?.type === "redirect" && response.redirect.headers.get("location"),
    "/account/events",
  );
});

test("Your schools redirects a signed-out viewer to login with a return path", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue({
    status: "unauthenticated",
  });
  const { response } = await loadRoute(SchoolsRoute, "/account/schools");
  assert.equal(
    response?.type === "redirect" && response.redirect.headers.get("location"),
    "/login?next=%2Faccount%2Fschools",
  );
});

test("Your schools lists the home school, followed schools, and their events with private, noindex metadata", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue({
    ...routeAccount,
    homeSchool: { id: "school-1", name: "Home University", slug: "home" },
    followedSchools: [
      { id: "school-2", name: "Followed College", slug: "followed" },
    ],
    dashboardEvents: {
      upcoming_rsvps: [],
      upcoming_entries: [],
      interested_events: [],
      followed_school_events: [routeEvent],
    },
  });
  const { match, render } = await loadRoute(SchoolsRoute, "/account/schools");
  assert.deepEqual(match?.headers, {
    "cache-control": "private, no-store",
    vary: "Cookie",
  });
  assert.ok(
    match?.meta?.some(
      (tag) => tag?.name === "robots" && tag.content === "noindex,nofollow",
    ),
  );
  const markup = render();
  assert.match(markup, /href="\/schools\/home"/);
  assert.match(markup, /href="\/schools\/followed"/);
  assert.match(markup, /href="\/events\/campus-night"/);
});

test("Your schools says what failed instead of claiming there are no follows or events", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue({
    ...routeAccount,
    unavailable: { dashboardEvents: true, followedSchools: true, teams: false },
  });
  const { render } = await loadRoute(SchoolsRoute, "/account/schools");
  const markup = render();
  assert.match(markup, /The schools you follow are unavailable right now/);
  assert.match(markup, /Events at the schools you follow are unavailable/);
  assert.doesNotMatch(markup, /You are not following any schools yet/);
  assert.doesNotMatch(markup, /Nothing is coming up/);
});

test("an outage fails Your schools instead of treating the viewer as signed out", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue({
    status: "error",
    message: "Account details are unavailable.",
  });
  const { response } = await loadRoute(SchoolsRoute, "/account/schools");
  assert.equal(response?.type === "render" && response.status, 500);
});

test("Your events lists tournaments the viewer entered or asked to join, with their status", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue({
    ...routeAccount,
    dashboardEvents: {
      ...routeAccount.dashboardEvents,
      upcoming_entries: [
        {
          ...routeEvent,
          id: "event-2",
          slug: "spring-cup",
          viewer_entry_status: "registered",
        },
        {
          ...routeEvent,
          id: "event-3",
          slug: "summer-cup",
          viewer_entry_status: "pending",
        },
      ],
    },
  });
  vi.mocked(getEventPage).mockResolvedValue({
    status: "found",
    events: [],
    nextCursor: "",
  });
  const markup = (await loadRoute(EventsRoute, "/account/events")).render();
  const section = markup.slice(
    markup.indexOf('id="tournaments"'),
    markup.indexOf('id="maybe"'),
  );
  assert.match(
    section,
    /href="\/events\/spring-cup".*>Registered<.*href="\/events\/summer-cup".*>Requested</s,
  );
});

test("Your events lists past events, linking a tournament to its bracket, and says what shows there when empty", async () => {
  vi.mocked(getAccountDashboard).mockResolvedValue(routeAccount);
  const ended = { ...routeEvent, lifecycle: "ended" as const };
  vi.mocked(getEventPage).mockImplementation(async ({ data }) =>
    data.list === "past"
      ? {
          status: "found",
          events: [
            {
              ...ended,
              id: "event-2",
              slug: "spring-cup",
              event_type: "tournament",
            },
            {
              ...ended,
              id: "event-3",
              slug: "game-night",
              event_type: "game_night",
            },
          ],
          nextCursor: "",
        }
      : { status: "found", events: [], nextCursor: "" },
  );
  const past = (await loadRoute(EventsRoute, "/account/events")).render();
  const section = past.slice(
    past.indexOf('id="past"'),
    past.indexOf('id="created"'),
  );
  assert.match(section, /href="\/events\/spring-cup\/bracket"/);
  assert.match(section, /href="\/events\/game-night"/);

  vi.mocked(getEventPage).mockResolvedValue({
    status: "found",
    events: [],
    nextCursor: "",
  });
  const empty = (await loadRoute(EventsRoute, "/account/events")).render();
  assert.match(empty, /Events you went to show here after they end\./);
});
