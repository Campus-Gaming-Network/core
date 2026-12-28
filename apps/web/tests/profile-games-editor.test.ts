// @vitest-environment happy-dom
import assert from "node:assert/strict";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { test, vi } from "vite-plus/test";
import { ProfileGamesEditor } from "../src/features/profile-games/profile-games-editor.js";
import { validateAddProfileGamesInput } from "../src/features/profile-games/contracts.js";

const { submissions } = vi.hoisted(() => ({
  submissions: [] as unknown[],
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (serverFunction: unknown) => serverFunction,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHydrated: () => true,
  useRouter: () => ({
    invalidate: async () => undefined,
    navigate: async () => undefined,
  }),
}));
vi.mock("../src/features/profile-games/profile-games.functions.js", () => {
  const add = async ({ data }: { data: FormData }) => {
    const validated = validateAddProfileGamesInput(data);
    submissions.push(validated);
    return validated.valid
      ? { status: "success", redirectTo: "/settings/profile" }
      : { ...validated, status: "error" };
  };
  return {
    addProfileGames: Object.assign(add, { url: "/add" }),
    moveProfileGame: { url: "/move" },
    removeProfileGame: { url: "/remove" },
  };
});

test("choosing a search result and pressing the button adds the game once, without an error", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const gameID = "44444444-4444-4444-8444-444444444444";
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(ProfileGamesEditor, {
        page: {
          status: "ready",
          lists: { favorite: [], like: [], want_to_play: [] },
          suggestions: [{ id: gameID, name: "Valorant", slug: "valorant" }],
        },
      }),
    ),
  );
  const form = container.querySelector<HTMLFormElement>('form[action="/add"]');
  assert.ok(form);

  await act(async () =>
    form.querySelector<HTMLInputElement>('[role="combobox"]')?.focus(),
  );
  await act(async () =>
    form.querySelector<HTMLElement>('[role="option"]')?.click(),
  );
  assert.deepEqual(submissions, []);
  await act(async () =>
    form.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(),
  );

  assert.deepEqual(submissions, [
    {
      valid: true,
      value: {
        list: "favorite",
        game_ids: [gameID],
        igdb_game_ids: [],
        other_game: "",
      },
    },
  ]);
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.equal(container.querySelector('[aria-label="Chosen games"]'), null);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
