import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import { getAccountDashboard } from "../src/features/account-slice/account.functions.js";
import { Route as AccountRoute } from "../src/routes/account.js";
import { Route as SchoolsRoute } from "../src/routes/account_.schools.js";
import { loadRoute } from "./route-test.js";
import { routeAccount, routeEvent } from "./route-fixtures.js";

vi.mock("../src/features/account-slice/account.functions.js", () => ({
  getAccountDashboard: vi.fn(),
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
