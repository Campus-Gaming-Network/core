import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { getSchoolCatalog } from "../src/features/school-slice/catalog.functions.js";
import { Route } from "../src/routes/schools.$slug.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/school-slice/catalog.functions.js", () => ({
  getSchoolCatalog: vi.fn(),
  getSchoolStats: vi.fn(async () => null),
  getSchoolViewerState: vi.fn(async () => ({
    authenticated: false,
    isHomeSchool: false,
    isFollowing: false,
  })),
}));
vi.mock("../src/features/school-slice/school-follow.functions.js", () => ({
  followSchool: { url: "/test/follow" },
  unfollowSchool: { url: "/test/unfollow" },
}));
vi.mock("../src/features/event-slice/event.functions.js", () => ({
  getEventsBrowse: vi.fn(async () => ({
    events: [],
    limit: 20,
    has_more: false,
    has_previous: false,
    eventsUnavailable: false,
  })),
}));
vi.mock("../src/features/team-slice/team.functions.js", () => ({
  getTeamsBrowse: vi.fn(async () => ({
    teams: [],
    limit: 20,
    has_more: false,
    has_previous: false,
    teamsUnavailable: false,
  })),
}));
vi.mock("../src/features/club-slice/club.functions.js", () => ({
  getSchoolClubs: vi.fn(async () => ({ clubs: [], unavailable: false })),
}));
vi.mock("../src/features/people-slice/people.functions.js", () => ({
  getSchoolMembers: vi.fn(async () => ({ status: "signed_out" })),
}));
vi.mock("../src/features/popular-games/popular-games.functions.js", () => ({
  getPopularGames: vi.fn(async () => ({ status: "ready", games: [] })),
}));

test("the school's own website opens in a new tab", async () => {
  vi.mocked(getSchoolCatalog).mockResolvedValue({
    status: "found",
    school: {
      id: "school-1",
      name: "State University",
      slug: "state-university",
      city: "Columbus",
      state: "OH",
      website_url: "https://www.state.example/",
      is_main_campus: true,
      num_branches: 0,
    },
  });
  const { render } = await loadRoute(
    Route,
    "/schools/$slug",
    "/schools/state-university",
  );
  assert.match(
    render(),
    /<a class="with-arrow" href="https:\/\/www\.state\.example\/" rel="noopener noreferrer" target="_blank">www\.state\.example<svg[^]*?\(opens in a new tab\)<\/span><\/a>/,
  );
});

test("a school with no activity offers events to join before hosting", async () => {
  vi.mocked(getSchoolCatalog).mockResolvedValue({
    status: "found",
    school: {
      id: "school-1",
      name: "State University",
      slug: "state-university",
      city: "Columbus",
      state: "OH",
      is_main_campus: true,
      num_branches: 0,
    },
  });
  const { render } = await loadRoute(
    Route,
    "/schools/$slug",
    "/schools/state-university",
  );
  const empty = render()
    .replaceAll("<!-- -->", "")
    .split('id="school-empty-heading"')[1]
    ?.split("</section>")[0];
  assert.deepEqual(
    [...(empty ?? "").matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(
      ([, href, text]) => [href?.replaceAll("&amp;", "&"), text],
    ),
    [
      [
        "/events?scope=online&format=online&audience=open",
        "Online events open to everyone",
      ],
      ["/events?state=OH", "Events in Ohio"],
      ["/events/new", "Create an event"],
    ],
  );
});
