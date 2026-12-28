// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, test, vi } from "vite-plus/test";
import { GameSelect } from "../src/components/game-select.js";
import { requestURL } from "./fetch-stub.js";

const props = {
  errorId: "games-error",
  fallback: createElement("p", null, "fallback"),
  label: "Games",
  otherGameErrorId: "other-game-error",
  suggestions: [{ id: "g1", name: "Chess" }],
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Mounts the picker, types `query`, and answers its searches. */
async function search(
  query: string,
  respond: (pathname: string) => Response,
  extraProps: Partial<Parameters<typeof GameSelect>[0]> = {},
) {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requested: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(requestURL(input), "http://web");
    requested.push(url.pathname + url.search);
    return respond(url.pathname);
  });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () =>
    root.render(createElement(GameSelect, { ...props, ...extraProps })),
  );
  const offered = () =>
    [...container.querySelectorAll(".picker__option .picker__option-text")].map(
      (option) => option.textContent,
    );
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
  assert.ok(input);
  await act(async () => input.focus());
  const suggested = offered();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  const result = {
    requested: requested.sort(),
    suggested,
    offered: offered(),
    status: container.querySelector('[role="status"]')?.textContent,
  };
  await act(async () => root.unmount());
  container.remove();
  return result;
}

const valorant = () =>
  Response.json({
    games: [{ id: "g3", name: "Valorant", slug: "valorant" }],
  });

test("the picker offers suggestions, then keeps catalog matches when IGDB fails", async () => {
  assert.deepEqual(
    await search("va", (pathname) =>
      pathname.endsWith("/catalog-search")
        ? valorant()
        : Response.json({ error: "igdb_unavailable" }, { status: 503 }),
    ),
    {
      requested: [
        "/api/games/catalog-search?q=va",
        "/api/games/igdb-search?q=va",
      ],
      suggested: ["Chess"],
      offered: ["Valorant"],
      status:
        "1 on CGN. We can't search for more games right now; type the game's name below instead.",
    },
  );
});

test("a catalog-only picker never searches IGDB", async () => {
  assert.deepEqual(await search("va", valorant, { catalogOnly: true }), {
    requested: ["/api/games/catalog-search?q=va"],
    suggested: ["Chess"],
    offered: ["Valorant"],
    status: "1 game found.",
  });
});

test("the server's markup names saved games apart from the no-JavaScript list's choices", () => {
  const markup = renderToString(
    createElement(GameSelect, {
      ...props,
      initialGames: [{ id: "hidden-game", name: "Hidden" }],
    }),
  );
  assert.match(
    markup,
    /<input[^>]*name="kept_game_ids"[^>]*value="hidden-game"/,
  );
  assert.match(
    markup,
    /<noscript><input[^>]*name="games_listed"[^>]*\/><p>fallback<\/p><\/noscript>/,
  );
  assert.doesNotMatch(markup, /name="game_ids"/);
});
