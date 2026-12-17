import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { getEventsViewer } from "../src/features/event-slice/auth.functions.js";
import { getEventsBrowse } from "../src/features/event-slice/event.functions.js";
import { Route } from "../src/routes/events.index.js";
import { routeEvent } from "./route-fixtures.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/event-slice/event.functions.js", () => ({
  getEventsBrowse: vi.fn(async () => ({
    events: [],
    limit: 25,
    count: 0,
    has_more: false,
    has_previous: false,
  })),
}));
vi.mock("../src/features/event-slice/auth.functions.js", () => ({
  getEventsViewer: vi.fn(),
}));
vi.mock("../src/features/school-slice/catalog.functions.js", () => ({
  getSchoolFilterChoices: vi.fn(async () => ({
    schools: [],
    schoolSearchFailed: false,
  })),
  getGameFilterChoices: vi.fn(async () => ({
    games: [],
    gameSearchFailed: false,
  })),
}));

function emptyStateLinks(markup: string): string[][] {
  const empty = markup
    .replaceAll("<!-- -->", "")
    .split("No public events found")[1]
    ?.split("</section>")[0];
  return [
    ...(empty ?? "").matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g),
  ].map(([, href, text]) => [href?.replaceAll("&amp;", "&") ?? "", text ?? ""]);
}

test("an empty My school tab offers online and same-state events before hosting", async () => {
  vi.mocked(getEventsViewer).mockResolvedValue({
    status: "authenticated",
    authenticated: true,
    timeZone: "America/New_York",
    homeSchool: {
      name: "State University",
      slug: "state-university",
      state: "OH",
    },
    hasSessionCookie: true,
  });
  const { render } = await loadRoute(
    Route,
    "/events/",
    "/events?scope=my-school&school=state-university",
  );
  const markup = render().replaceAll("<!-- -->", "");
  assert.match(markup, /Nothing is scheduled at State University yet\./);
  assert.deepEqual(emptyStateLinks(markup), [
    [
      "/events?scope=online&format=online&audience=open",
      "Online events open to everyone",
    ],
    ["/events?state=OH", "Events in Ohio"],
    ["/events/new", "Create an event"],
  ]);
});

test("an empty Online tab does not link to itself", async () => {
  vi.mocked(getEventsViewer).mockResolvedValue({
    status: "unauthenticated",
    authenticated: false,
    hasSessionCookie: false,
  });
  const { render } = await loadRoute(
    Route,
    "/events/",
    "/events?scope=online&format=online",
  );
  assert.deepEqual(emptyStateLinks(render()), [
    ["/events/new", "Create an event"],
  ]);
});

async function followedPage(authenticated: boolean, followsNoSchools: boolean) {
  vi.mocked(getEventsViewer).mockResolvedValue(
    authenticated
      ? {
          status: "authenticated",
          authenticated: true,
          timeZone: "America/New_York",
          hasSessionCookie: true,
        }
      : {
          status: "unauthenticated",
          authenticated: false,
          hasSessionCookie: false,
        },
  );
  vi.mocked(getEventsBrowse).mockResolvedValueOnce({
    events: [],
    limit: 25,
    count: 0,
    has_more: false,
    has_previous: false,
    eventsUnavailable: false,
    ...(followsNoSchools ? { followsNoSchools: true } : {}),
  });
  const markup = (await loadRoute(Route, "/events/", "/events?followed=only"))
    .render()
    .replaceAll("<!-- -->", "");
  return {
    toggle: markup.includes("Schools I follow"),
    named: markup.includes("Nothing matches Schools: Followed."),
    followPrompt: /<a [^>]*href="\/schools"[^>]*>Find schools to follow/.test(
      markup,
    ),
  };
}

test("only a signed-in viewer gets the followed-schools filter, and following none says how to follow", async () => {
  assert.deepEqual(
    [
      await followedPage(true, false),
      await followedPage(true, true),
      await followedPage(false, true),
    ],
    [
      { toggle: true, named: true, followPrompt: false },
      { toggle: true, named: false, followPrompt: true },
      { toggle: false, named: false, followPrompt: false },
    ],
  );
});

test("on a tab, the results announcement names the tab its own filter comes from", async () => {
  vi.mocked(getEventsViewer).mockResolvedValue({
    status: "unauthenticated",
    authenticated: false,
    hasSessionCookie: false,
  });
  const { render } = await loadRoute(
    Route,
    "/events/",
    "/events?scope=tournaments&type=tournament&cost=free",
  );
  assert.match(
    render().replaceAll("<!-- -->", ""),
    /<p aria-live="polite" class="visually-hidden" role="status">0 events found in Tournaments with 1 filter applied\.<\/p>/,
  );
});

test("the events results and filter search name themselves once", async () => {
  vi.mocked(getEventsBrowse).mockResolvedValueOnce({
    events: [routeEvent],
    limit: 25,
    count: 1,
    has_more: false,
    has_previous: false,
    eventsUnavailable: false,
  });
  vi.mocked(getEventsViewer).mockResolvedValue({
    status: "unauthenticated",
    authenticated: false,
    hasSessionCookie: false,
  });
  const { render } = await loadRoute(Route, "/events/", "/events");
  const markup = render();
  assert.equal(markup.match(/role="region"|<section aria-label/g)?.length, 1);
  assert.match(markup, /<input[^>]*aria-label="Game"[^>]*role="combobox"/);
  assert.doesNotMatch(
    markup,
    /<label class="visually-hidden" for="[^"]*">Game</,
  );
});

test("a state from the URL shows as the chosen State filter and submits once", async () => {
  vi.mocked(getEventsViewer).mockResolvedValue({
    status: "unauthenticated",
    authenticated: false,
    hasSessionCookie: false,
  });
  const { render } = await loadRoute(Route, "/events/", "/events?state=OH");
  // The no-JavaScript school and game search is its own form and keeps the
  // state too.
  const markup = render().replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
  assert.equal(markup.match(/name="state"/g)?.length, 1);
  assert.match(
    markup,
    /<select[^>]*name="state"[^>]*>[\s\S]*?<option value="OH" selected="">Ohio<\/option>/,
  );
});
