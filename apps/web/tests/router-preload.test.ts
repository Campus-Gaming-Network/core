import assert from "node:assert/strict";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, test, vi } from "vite-plus/test";
import { preloadOptions } from "../src/router.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function hoverThenClick(
  beforeClick: (router: { invalidate: () => Promise<void> }) => unknown,
) {
  let loads = 0;
  const root = createRootRoute();
  const home = createRoute({ getParentRoute: () => root, path: "/" });
  // Pages in the app set staleTime 0, so only the preload keeps data fresh.
  const page = createRoute({
    getParentRoute: () => root,
    path: "/page",
    staleTime: 0,
    loader: () => ++loads,
  });
  const router = createRouter({
    ...preloadOptions,
    routeTree: root.addChildren([home, page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    isServer: false,
  });
  await router.load();
  await router.preloadRoute({ to: "/page" });
  await beforeClick(router);
  await router.navigate({ href: "/page" });
  return loads;
}

test("a click after a hover uses the preload, unless it has expired or a mutation invalidated it", async () => {
  // A browser router reads window; the tests run without a DOM.
  vi.stubGlobal("window", {
    origin: "null",
    addEventListener() {},
    removeEventListener() {},
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2037-02-19T18:00:00Z"));
  assert.deepEqual(
    [
      await hoverThenClick(() => {}),
      await hoverThenClick(() =>
        vi.setSystemTime(
          Date.now() + preloadOptions.defaultPreloadStaleTime + 1,
        ),
      ),
      await hoverThenClick((router) => router.invalidate()),
    ],
    [1, 2, 2],
  );
});
