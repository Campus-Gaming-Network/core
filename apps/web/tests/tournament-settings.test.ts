import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import { getEventViewerSession } from "../src/features/event-slice/auth.functions.js";
import type { EventDTO } from "../src/features/event-slice/contracts.js";
import { getEventDetail } from "../src/features/event-slice/event.functions.js";
import { getTournamentMatches } from "../src/features/tournament-bracket/bracket.functions.js";
import type { TournamentMatchDTO } from "../src/features/tournament-bracket/contracts.js";
import type {
  TournamentDTO,
  TournamentEntryDTO,
} from "../src/features/tournament-registration/contracts.js";
import { getTournamentEntries } from "../src/features/tournament-registration/tournament.functions.js";
import {
  validateSeedsInput,
  validateSettingsInput,
} from "../src/features/tournament-settings/contracts.js";
import { statusActions } from "../src/features/tournament-settings/presentation.js";
import {
  deleteSettingsOperation,
  saveSettingsOperation,
  setSeedsOperation,
  setStatusOperation,
} from "../src/features/tournament-settings/settings-operations.server.js";
import { Route } from "../src/routes/events.$slug_.tournament.js";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import { requestURL } from "./fetch-stub.js";
import { routeEvent } from "./route-fixtures.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/event-slice/auth.functions.js", () => ({
  getEventViewerSession: vi.fn(),
}));
vi.mock("../src/features/event-slice/event.functions.js", () => ({
  getEventDetail: vi.fn(),
}));
vi.mock("../src/features/tournament-settings/settings.functions.js", () => ({
  saveTournamentSettings: { url: "/test/save" },
  deleteTournamentSettings: { url: "/test/delete" },
  setTournamentStatus: { url: "/test/status" },
  setTournamentSeeds: { url: "/test/seeds" },
}));
vi.mock(
  "../src/features/tournament-registration/tournament.functions.js",
  () => ({ getTournamentEntries: vi.fn() }),
);
vi.mock("../src/features/tournament-bracket/bracket.functions.js", () => ({
  getTournamentMatches: vi.fn(),
  generateBracket: { url: "/test/generate" },
  recordMatchResult: { url: "/test/result" },
  scheduleMatch: { url: "/test/schedule" },
}));

beforeEach(() => vi.clearAllMocks());

const chess = { id: "game-1", name: "Chess", slug: "chess" };
const draft: TournamentDTO = {
  game: chess,
  entry_type: "team",
  team_size: 5,
  substitutes: 1,
  format: "single_elimination",
  rules: "",
  prizes: "",
  registration_mode: "open",
  status: "draft",
  entry_count: 0,
};
const tournamentEvent: EventDTO = {
  ...routeEvent,
  visibility: "public",
  event_type: "tournament",
  games: [{ ...chess, has_cover: false }],
  viewer_can_edit: true,
};

async function renderPage(
  event: EventDTO,
  href = "/events/campus-night/tournament",
  entries: TournamentEntryDTO[] = [],
  matches: TournamentMatchDTO[] = [],
) {
  vi.mocked(getTournamentEntries).mockResolvedValue({
    status: "ready",
    items: entries,
    requests: [],
  });
  vi.mocked(getTournamentMatches).mockResolvedValue({
    status: "ready",
    matches,
  });
  vi.mocked(getEventViewerSession).mockResolvedValue({
    status: "authenticated",
    authenticated: true,
    hasSessionCookie: true,
  });
  vi.mocked(getEventDetail).mockResolvedValue({ status: "found", event });
  return (await loadRoute(Route, "/events/$slug/tournament", href)).render();
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    slug: "spring-cup",
    game_id: "game-1",
    entry_type: "team",
    team_size: "5",
    substitutes: "1",
    entrant_cap: "16",
    registration_closes_at: "2037-02-19T17:00",
    timezone: "America/Los_Angeles",
    rules: "  Best of three.  ",
    prizes: "",
    ...fields,
  })) {
    data.set(name, value);
  }
  return validateSettingsInput(data);
}

test("team size is required for a team tournament and not for a solo one", async () => {
  const team = await renderPage({ ...tournamentEvent, tournament: draft });
  const solo = await renderPage({
    ...tournamentEvent,
    tournament: { ...draft, entry_type: "solo", team_size: undefined },
  });
  const teamSize = (html: string) => ({
    label: /<span[^>]*>Team size(.*?)<\/span><input/.exec(html)?.[1],
    required: / required=""/.test(
      /<input[^>]*name="team_size"[^>]*>/.exec(html)?.[0] ?? "",
    ),
  });
  assert.deepEqual(
    [teamSize(team), teamSize(solo)],
    [
      { label: "", required: true },
      { label: "", required: false },
    ],
  );
});

test("the settings form becomes the API's request: whole numbers, team fields for teams only, the close time in the event's zone, and an http bracket link", () => {
  const solo = {
    game_id: "game-1",
    entry_type: "solo",
    substitutes: 0,
    format: "single_elimination",
    rules: "Best of three.",
    prizes: "",
    bracket_url: "",
    registration_mode: "open" as const,
  };
  assert.deepEqual(
    [
      form({ bracket_url: " https://challonge.com/spring " }),
      form({ entry_type: "solo", entrant_cap: "", registration_closes_at: "" }),
      form({ team_size: "1" }),
      form({ substitutes: "6" }),
      form({ entrant_cap: "513" }),
      form({ entry_type: "duo" }),
      form({ bracket_url: "javascript:alert(1)" }),
      form({
        registration_mode: "approval",
        entry_type: "solo",
        entrant_cap: "",
        registration_closes_at: "",
        bracket_url: "",
      }),
      form({ registration_mode: "invite" }),
    ],
    [
      {
        valid: true,
        value: {
          slug: "spring-cup",
          settings: {
            ...solo,
            entry_type: "team",
            team_size: 5,
            substitutes: 1,
            entrant_cap: 16,
            registration_closes_at: "2037-02-20T01:00:00.000Z",
            bracket_url: "https://challonge.com/spring",
          },
        },
      },
      { valid: true, value: { slug: "spring-cup", settings: solo } },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
      {
        valid: true,
        value: {
          slug: "spring-cup",
          settings: { ...solo, registration_mode: "approval" },
        },
      },
      { valid: false, slug: "spring-cup" },
    ],
  );
});

function labels(tournament: TournamentDTO, ended = false) {
  return statusActions(tournament, { ended }).map((action) =>
    action.kind === "delete" ? "Delete settings" : action.label,
  );
}

test("the status panel offers only the moves the API allows", () => {
  const open = { ...draft, status: "registration_open" as const };

  assert.deepEqual(
    [
      labels(draft),
      labels(open),
      labels({ ...open, entry_count: 1 }),
      labels({ ...open, entry_count: 2 }),
      labels({ ...draft, status: "in_progress" }),
      labels({ ...draft, status: "in_progress" }, true),
      labels(open, true),
      labels({ ...open, registration_mode: "approval", request_count: 1 }),
      labels({ ...draft, status: "completed" }),
    ],
    [
      ["Open registration", "Delete settings", "Cancel tournament"],
      ["Back to draft", "Cancel tournament"],
      ["Cancel tournament"],
      ["Start tournament", "Cancel tournament"],
      ["Mark complete", "Cancel tournament"],
      ["Mark complete"],
      [],
      ["Cancel tournament"],
      [],
    ],
  );
});

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

test("settings operations send the settings and status, and map each refusal to a notice", async () => {
  const requests: Array<{ url: string; method: string; body: unknown }> = [];
  const recording = client(async (input, init) => {
    requests.push({
      url: requestURL(input),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    return Response.json(draft);
  });
  const refusing = (code: string) =>
    client(async () => Response.json({ error: code }, { status: 409 }));
  const reported: unknown[] = [];
  const dependencies = {
    cookieHeader: "cgn_session=value",
    reportError: (error: unknown) => reported.push(error),
  };
  const settings = {
    game_id: "game-1",
    entry_type: "solo" as const,
    substitutes: 0,
    format: "single_elimination" as const,
    rules: "",
    prizes: "",
    bracket_url: "",
    registration_mode: "open" as const,
  };

  const outcomes = [
    await saveSettingsOperation(
      { slug: "spring-cup", settings },
      { ...dependencies, api: recording },
    ),
    await setStatusOperation(
      { slug: "spring-cup", status: "registration_open" },
      { ...dependencies, api: recording },
    ),
    await deleteSettingsOperation(
      { slug: "spring-cup" },
      { ...dependencies, api: recording },
    ),
    ...(await Promise.all(
      [
        "event_has_rsvps",
        "tournament_game_not_on_event",
        "tournament_needs_entrants",
        "tournament_has_entries",
        "tournament_update_failed",
      ].map((code) =>
        saveSettingsOperation(
          { slug: "spring-cup", settings },
          { ...dependencies, api: refusing(code) },
        ),
      ),
    )),
  ];

  assert.deepEqual(
    { requests, outcomes, reported: reported.length },
    {
      requests: [
        {
          url: "http://api:8080/events/spring-cup/tournament",
          method: "PUT",
          body: settings,
        },
        {
          url: "http://api:8080/events/spring-cup/tournament/status",
          method: "POST",
          body: { status: "registration_open" },
        },
        {
          url: "http://api:8080/events/spring-cup/tournament",
          method: "DELETE",
          body: undefined,
        },
      ],
      outcomes: [
        "saved",
        "registration_open",
        "deleted",
        "has-rsvps",
        "game",
        "needs-entrants",
        "has-entries",
        "failed",
      ].map((notice) => ({
        status: "success",
        redirectTo: `/events/spring-cup/tournament?settings=${notice}`,
      })),
      reported: 5,
    },
  );
});

test("the settings page sends a signed-out viewer through login", async () => {
  vi.mocked(getEventViewerSession).mockResolvedValue({
    status: "unauthenticated",
    authenticated: false,
    hasSessionCookie: false,
  });
  const { response } = await loadRoute(
    Route,
    "/events/$slug/tournament",
    "/events/campus-night/tournament",
  );
  assert.deepEqual(
    response?.type === "redirect"
      ? {
          href: response.redirect.options.href,
          statusCode: response.redirect.status,
        }
      : undefined,
    { href: "/login?next=/events/campus-night/tournament", statusCode: 307 },
  );
});

test("an organizer creates settings with a native form; a non-organizer and a non-tournament event get no form", async () => {
  const create = await renderPage(tournamentEvent);
  assert.match(
    create,
    /<form class="form-stack sectioned-form" action="\/test\/save" method="post"><input type="hidden" name="slug" value="campus-night"\/><input type="hidden" name="timezone" value="America\/Los_Angeles"\/>/,
  );
  assert.match(create, /<option value="game-1" selected="">Chess<\/option>/);
  assert.match(
    create,
    /max="2037-02-19T18:00" type="datetime-local" aria-labelledby="[^"]+" name="registration_closes_at"/,
  );
  assert.match(create, />Create tournament</);
  assert.match(create, /type="radio" name="entry_type"/);
  assert.match(
    create,
    /type="radio" name="registration_mode" checked="" value="open"/,
  );
  assert.doesNotMatch(create, /Status:/);

  const outsider = await renderPage({
    ...tournamentEvent,
    viewer_can_edit: false,
  });
  assert.match(
    outsider,
    /Only the event&#x27;s organizers can set up its tournament\./,
  );
  assert.doesNotMatch(outsider, /action="\/test\/save"/);

  const meeting = await renderPage({
    ...tournamentEvent,
    event_type: "meeting",
  });
  assert.match(meeting, /This event isn&#x27;t a tournament\./);
  assert.match(meeting, /href="\/events\/campus-night\/edit"/);
  assert.doesNotMatch(meeting, /action="\/test\/save"/);
});

test("with settings, the page shows the status moves, fixes the entry type once anyone registers, and shows a refusal", async () => {
  const markup = await renderPage(
    {
      ...tournamentEvent,
      tournament: { ...draft, status: "registration_open", entry_count: 1 },
    },
    "/events/campus-night/tournament?settings=needs-entrants",
  );

  assert.match(markup, /Status: Registration open/);
  assert.match(
    markup,
    /<form action="\/test\/status" method="post"><input type="hidden" name="slug" value="campus-night"\/><input type="hidden" name="status" value="cancelled"\/>/,
  );
  assert.doesNotMatch(
    markup,
    /value="in_progress"|value="draft"|\/test\/delete/,
  );
  assert.match(markup, /Starting needs at least two entrants\./);
  assert.match(
    markup,
    /<input type="hidden" name="entry_type" value="team"\/><input type="hidden" name="team_size" value="5"\/>/,
  );
  assert.doesNotMatch(markup, /type="radio" name="entry_type"/);
  assert.match(markup, />Save settings</);

  const requested = await renderPage({
    ...tournamentEvent,
    tournament: {
      ...draft,
      status: "registration_open",
      registration_mode: "approval",
      request_count: 1,
    },
  });
  assert.match(
    requested,
    /<input type="hidden" name="entry_type" value="team"\/>/,
  );
  assert.match(requested, /1 request is waiting\./);

  const ended = await renderPage({
    ...tournamentEvent,
    lifecycle: "ended",
    tournament: { ...draft, status: "in_progress", entry_count: 4 },
  });
  assert.match(ended, /value="completed"/);
  assert.doesNotMatch(ended, /action="\/test\/save"|value="cancelled"/);
});

const seedID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seeded: TournamentEntryDTO[] = ["Ana", "Ben", "Cal"].map(
  (name, index) => ({
    id: seedID(index + 1),
    status: "registered",
    seed: index + 1,
    player: { public_id: `public-${name.toLowerCase()}`, name },
    registered_at: "2037-02-01T17:00:00Z",
  }),
);

test("the seeding form becomes the entries in seed order, and refuses a repeated, missing, or out-of-range seed", () => {
  const seeds = (...values: string[]) => {
    const data = new FormData();
    data.set("slug", "spring-cup");
    for (const [index, value] of values.entries()) {
      data.append("entry_id", seedID(index + 1));
      data.append("seed", value);
    }
    return validateSeedsInput(data);
  };
  assert.deepEqual(
    [
      seeds("3", "1", "2"),
      seeds("1", "1", "2"),
      seeds("1", "", "2"),
      seeds("1", "2", "4"),
    ],
    [
      {
        valid: true,
        value: {
          slug: "spring-cup",
          entry_ids: [seedID(2), seedID(3), seedID(1)],
        },
      },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
      { valid: false, slug: "spring-cup" },
    ],
  );
});

function refusingAPI(code: string) {
  return createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async () =>
      Response.json(
        { error: code },
        { status: code === "invalid_seed_order" ? 422 : 409 },
      ),
  });
}

test("saving seeds sends the order and maps a bad order or a locked bracket to a notice", async () => {
  const requests: Array<{ url: string; method: string; body: unknown }> = [];
  const api = createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async (input, init) => {
      requests.push({
        url: requestURL(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return Response.json({ entries: seeded });
    },
  });
  const dependencies = {
    cookieHeader: "cgn_session=value",
    reportError: () => {},
  };
  const input = { slug: "spring-cup", entry_ids: [seedID(2), seedID(1)] };
  assert.deepEqual(
    {
      outcomes: [
        await setSeedsOperation(input, { ...dependencies, api }),
        await setSeedsOperation(input, {
          ...dependencies,
          api: refusingAPI("invalid_seed_order"),
        }),
        await setSeedsOperation(input, {
          ...dependencies,
          api: refusingAPI("tournament_bracket_locked"),
        }),
      ].map((result) => result.redirectTo),
      requests,
    },
    {
      outcomes: ["seeded", "seeds", "seeds-locked"].map(
        (notice) => `/events/spring-cup/tournament?settings=${notice}`,
      ),
      requests: [
        {
          url: "http://api:8080/events/spring-cup/tournament/seeds",
          method: "PUT",
          body: { entry_ids: [seedID(2), seedID(1)] },
        },
      ],
    },
  );
});

test("organizers seed with a native form while registration is open or the tournament runs, until a match has a result", async () => {
  const open = {
    ...tournamentEvent,
    tournament: {
      ...draft,
      status: "registration_open" as const,
      entry_count: 3,
    },
  };
  const editable = await renderPage(
    open,
    "/events/campus-night/tournament?settings=seeded",
    seeded,
  );
  const locked = await renderPage(
    { ...open, tournament: { ...open.tournament, status: "in_progress" } },
    undefined,
    seeded,
    [
      {
        id: seedID(10),
        round: 1,
        position: 1,
        entrants: [null, null],
        status: "complete",
        winner_entry_id: seedID(1),
      },
    ],
  );
  const drafting = await renderPage({ ...tournamentEvent, tournament: draft });

  assert.match(
    editable,
    /<form class="seeds-form" action="\/test\/seeds" method="post">/,
  );
  assert.equal(
    editable.match(/name="seed" value="\d"/g)?.join(" "),
    'name="seed" value="1" name="seed" value="2" name="seed" value="3"',
  );
  assert.match(editable, /Seeds saved\./);
  assert.match(locked, /A match has a result, so the seeds are fixed\./);
  assert.doesNotMatch(locked, /seeds-form/);
  assert.doesNotMatch(drafting, /Seeds</);
});

function entrantCap(markup: string): string | undefined {
  return /<input[^>]*name="entrant_cap"[^>]*>/
    .exec(markup)?.[0]
    .match(/value="(\d+)"/)?.[1];
}

test("a new tournament's entrant cap starts from the event capacity", async () => {
  const capped = await renderPage({ ...tournamentEvent, capacity: 24 });
  const saved = await renderPage({
    ...tournamentEvent,
    capacity: 24,
    tournament: { ...draft, entrant_cap: 16 },
  });
  const huge = await renderPage({ ...tournamentEvent, capacity: 1000 });
  assert.deepEqual([capped, saved, huge].map(entrantCap), [
    "24",
    "16",
    undefined,
  ]);
});
