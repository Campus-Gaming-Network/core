import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  catalogGamesFromSummaries,
  chosenGameFields,
  gameOptions,
  gameSelectMessage,
  mergeGames,
} from "../src/features/game-picker/game-select-helpers.js";

const catalog = catalogGamesFromSummaries([
  {
    id: "g1",
    name: "Rocket League",
    slug: "rocket-league",
    cover_url: "https://cgn.example/api/games/rocket-league/cover",
  },
  { id: "g2", name: "League of Legends", slug: "league-of-legends" },
  { id: "g3", name: "Valorant", slug: "valorant" },
]);

test("catalog games keep a site-relative cover only when the API serves one", () => {
  assert.deepEqual(catalog, [
    {
      id: "g1",
      name: "Rocket League",
      coverURL: "/api/games/rocket-league/cover",
    },
    { id: "g2", name: "League of Legends" },
    { id: "g3", name: "Valorant" },
  ]);
});

test("a game both searches find is offered once, as the catalog's game", () => {
  const valorant = { id: "g3", name: "Valorant" };
  const zelda = { igdb_id: 1022, name: "Zelda" };
  assert.deepEqual(
    gameOptions({
      catalog: [{ id: "g1", name: "Rocket League" }, valorant],
      igdb: [
        { igdb_id: 7, name: "VALORANT", game_id: "g3" },
        { igdb_id: 8, name: "Held Elsewhere", game_id: "g9" },
        zelda,
      ],
      excludeIDs: ["g1"],
    }),
    [
      { kind: "catalog", game: valorant },
      { kind: "catalog", game: { id: "g9", name: "Held Elsewhere" } },
      { kind: "igdb", match: zelda },
    ],
  );
});

test("a chosen game that is not suggested stays in a merged list, first", () => {
  const hidden = { id: "g9", name: "Hidden" };
  const chess = { id: "g1", name: "Chess" };
  const valorant = { id: "g3", name: "Valorant" };
  assert.deepEqual(mergeGames([hidden, chess], [chess, valorant]), [
    hidden,
    chess,
    valorant,
  ]);
});

test("a catalog game is submitted by catalog id, any other by IGDB id", () => {
  assert.deepEqual(
    [
      chosenGameFields({
        kind: "catalog",
        game: { id: "g3", name: "Valorant" },
      }),
      chosenGameFields({
        kind: "igdb",
        match: { igdb_id: 1022, name: "Zelda" },
      }),
    ],
    [
      { name: "game_ids", value: "g3" },
      { name: "igdb_game_ids", value: "1022" },
    ],
  );
});

test("the field's message follows the query, both searches, and the IGDB limit", () => {
  const base = {
    catalogState: "done",
    catalogCount: 2,
    igdbState: "done",
    igdbCount: 3,
    igdbChosen: 0,
    query: "ro",
  } as const;
  const none = { ...base, catalogCount: 0, igdbCount: 0 };
  assert.deepEqual(
    [
      gameSelectMessage({ ...base, query: "" }),
      gameSelectMessage({ ...base, catalogState: "loading" }),
      gameSelectMessage({ ...base, igdbCount: 0, igdbState: "loading" }),
      gameSelectMessage(base),
      gameSelectMessage({ ...base, igdbCount: 0, igdbState: "error" }),
      gameSelectMessage({ ...base, igdbCount: 0, igdbState: "limited" }),
      gameSelectMessage({ ...none, query: "z", igdbState: "idle" }),
      gameSelectMessage({ ...none, query: "zz" }),
      gameSelectMessage({
        ...none,
        query: "zz",
        igdbState: "idle",
        catalogOnly: true,
      }),
      gameSelectMessage({ ...none, catalogState: "error" }),
      gameSelectMessage({
        ...none,
        catalogState: "error",
        igdbState: "idle",
        catalogOnly: true,
      }),
      gameSelectMessage({ ...base, igdbChosen: 5 }),
    ],
    [
      "",
      "Searching…",
      "2 on CGN. Searching for more…",
      "5 games found.",
      "2 on CGN. We can't search for more games right now; type the game's name below instead.",
      "2 on CGN. Too many searches. Please try again later.",
      "Keep typing to search for more games.",
      "No games match “zz”. Type the game's name below instead.",
      "No games match “zz”.",
      "We can't search for games right now; type the game's name below instead.",
      "We can't search for games right now. Please try again later.",
      "You have added 5 games new to CGN, the most for one save. Games already on CGN can still be added.",
    ],
  );
});
