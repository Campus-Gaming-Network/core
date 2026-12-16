import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { getRouter } from "../src/router.js";

// The router merges a validator's result over the raw query, so only a real
// route match shows whether a rejected value still reaches the loader.
function match(path: string, search: Record<string, unknown>) {
  const found = getRouter().matchRoutes(path, search).at(-1);
  assert.ok(found);
  return found;
}

const long = "x".repeat(3000);

for (const [path, rejected] of [
  [
    "/events",
    {
      type: "zzz",
      format: "zzz",
      audience: "public",
      cost: "zzz",
      repeats: "zzz",
      from: "zzz",
      q: long,
      school_q: long,
      game_q: long,
      after: long,
    },
  ],
  ["/clubs", { type: "zzz", q: long, game_q: long, after: long }],
  ["/teams", { game: long, school_q: long, after: long }],
  ["/schools", { page: "zzz" }],
  ["/events", { q: "a\0b", school: "\0", from: "0000-01-01" }],
  ["/clubs", { q: ["a\0b", "chess"] }],
  ["/events/lan/people", { response: "zzz", after: long }],
  ["/events/lan/activity", { after: long }],
  ["/events/lan/edit", { school_q: long }],
  ["/teams/owls/people", { before: long }],
  ["/notifications", { after: long }],
  ["/account/events", { created: long, past: long }],
] as const) {
  test(`${path} loads as if the query values it rejects were absent`, () => {
    assert.deepEqual(
      JSON.parse(JSON.stringify(match(path, rejected).loaderDeps)),
      JSON.parse(JSON.stringify(match(path, {}).loaderDeps)),
    );
  });
}

test("a directory keeps valid filters and campaign tags beside a rejected value", () => {
  const { search } = match("/events", {
    type: "zzz",
    format: "online",
    utm_source: "flyer",
  });
  assert.deepEqual(search, {
    type: undefined,
    format: "online",
    utm_source: "flyer",
  });
});

test("a schools page loads from its URL and from a page link", () => {
  const { parseSearch } = getRouter().options;
  for (const search of [
    parseSearch("?state=IL&page=2"),
    { state: "IL", page: 2 },
  ]) {
    assert.deepEqual(match("/schools", search).loaderDeps, {
      query: "",
      state: "IL",
      page: 2,
    });
  }
});

for (const [path, key] of [
  ["/events", "q"],
  ["/events", "school_q"],
  ["/clubs", "q"],
  ["/teams", "game_q"],
  ["/schools", "q"],
  ["/signup", "q"],
  ["/teams/new", "school_q"],
  ["/events/new", "school_q"],
] as const) {
  test(`${path} searches for a ${key} that looks like a number or a boolean`, () => {
    const { parseSearch } = getRouter().options;
    assert.deepEqual(
      ["2048", "true"].map(
        (value) => match(path, parseSearch(`?${key}=${value}`)).search,
      ),
      [{ [key]: "2048" }, { [key]: "true" }],
    );
  });
}

// The server redirects to the URL the router builds from a parsed query, so a
// query that does not survive the trip redirects somewhere else or forever.
test("a query reads back as the same text after the router writes it", () => {
  const { parseSearch, stringifySearch } = getRouter().options;
  const query = "?q=2048&game=true&tag=a&tag=1&empty=&quoted=%22x%22&sum=1%2B1";
  const search = parseSearch(query);
  assert.deepEqual(
    { search, written: stringifySearch({ ...search, dropped: undefined }) },
    {
      search: {
        q: "2048",
        game: "true",
        tag: ["a", "1"],
        empty: "",
        quoted: '"x"',
        sum: "1+1",
      },
      written: query,
    },
  );
});
