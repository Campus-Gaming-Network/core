import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { getRouter } from "../src/router.js";

for (const path of [
  "/users",
  "/schools",
  "/clubs",
  "/events",
  "/teams",
  "/games",
  "/club-claims",
]) {
  test(`${path} searches for text that looks like a number or a boolean`, () => {
    const router = getRouter();
    assert.deepEqual(
      ["2048", "true"].map((value) => {
        const search = router.options.parseSearch(`?q=${value}`);
        return router.matchRoutes(path, search).at(-1)?.search;
      }),
      [{ q: "2048" }, { q: "true" }],
    );
  });
}

// The server redirects to the URL the router builds from a parsed query, so a
// query that does not survive the trip redirects somewhere else or forever.
test("a query reads back as the same text after the router writes it", () => {
  const { parseSearch, stringifySearch } = getRouter().options;
  const query = "?q=2048&tag=a&tag=1&empty=&quoted=%22x%22";
  const search = parseSearch(query);
  assert.deepEqual(
    { search, written: stringifySearch({ ...search, dropped: undefined }) },
    {
      search: { q: "2048", tag: ["a", "1"], empty: "", quoted: '"x"' },
      written: query,
    },
  );
});
