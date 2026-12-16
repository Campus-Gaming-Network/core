import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import { heroGamesOperation } from "../src/features/popular-games/hero-games-operations.server.js";
import { popularGamesOperation } from "../src/features/popular-games/popular-games-operations.server.js";
import { requestURL } from "./fetch-stub.js";

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

test("popular games read the ranking overall and for one school", async () => {
  const urls: string[] = [];
  const api = client(async (input) => {
    urls.push(requestURL(input));
    return Response.json({
      games: [
        {
          id: "game-1",
          name: "Valorant",
          slug: "valorant",
          cover_url: "https://cgn.example/api/games/valorant/cover",
          upcoming_events: 3,
          extra: true,
        },
        { id: "game-2", name: "Chess", slug: "chess", upcoming_events: 2 },
      ],
    });
  });

  const results = await Promise.all([
    popularGamesOperation({}, { api }),
    popularGamesOperation({ school: "home-school" }, { api }),
  ]);

  const games = [
    {
      id: "game-1",
      name: "Valorant",
      slug: "valorant",
      cover_url: "https://cgn.example/api/games/valorant/cover",
      upcoming_events: 3,
    },
    { id: "game-2", name: "Chess", slug: "chess", upcoming_events: 2 },
  ];
  assert.deepEqual(
    { results, urls },
    {
      results: [
        { status: "ready", games },
        { status: "ready", games },
      ],
      urls: [
        "http://api:8080/popular-games",
        "http://api:8080/popular-games?school=home-school",
      ],
    },
  );
});

test("an unreadable ranking hides the panel instead of failing the page", async () => {
  const results = await Promise.all([
    popularGamesOperation(
      {},
      {
        api: client(async () =>
          Response.json({ error: "games_unavailable" }, { status: 500 }),
        ),
        reportError: () => {},
      },
    ),
    popularGamesOperation(
      {},
      {
        api: client(async () =>
          Response.json({
            games: [{ id: "game-1", name: "Chess", slug: "chess" }],
          }),
        ),
        reportError: () => {},
      },
    ),
  ]);

  assert.deepEqual(results, [
    { status: "unavailable" },
    { status: "unavailable" },
  ]);
});

test("the home hero shows only games with a stored cover, preferred games first", async () => {
  const api = client(async () =>
    Response.json({
      games: [
        { id: "1", name: "Chess", slug: "chess" },
        { id: "2", name: "Fall Guys", slug: "fall-guys", cover_url: "x" },
        { id: "3", name: "Fortnite", slug: "fortnite", cover_url: "x" },
        { id: "4", name: "Minecraft", slug: "minecraft" },
        { id: "5", name: "Overwatch", slug: "overwatch", cover_url: "x" },
        {
          id: "6",
          name: "Rocket League",
          slug: "rocket-league",
          cover_url: "x",
        },
      ],
    }),
  );

  assert.deepEqual(await heroGamesOperation({ api }), [
    { slug: "rocket-league", coverURL: "/api/games/rocket-league/cover" },
    { slug: "fortnite", coverURL: "/api/games/fortnite/cover" },
    { slug: "fall-guys", coverURL: "/api/games/fall-guys/cover" },
  ]);
});
