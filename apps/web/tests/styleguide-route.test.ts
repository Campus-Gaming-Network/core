import assert from "node:assert/strict";
import { beforeEach, test, vi } from "vite-plus/test";
import { getStyleguideAvailable } from "../src/features/styleguide/styleguide.functions.js";
import { Route } from "../src/routes/styleguide.js";
import { loadRoute } from "./route-test.js";

vi.mock("../src/features/styleguide/styleguide.functions.js", () => ({
  getStyleguideAvailable: vi.fn(),
}));
beforeEach(() => vi.clearAllMocks());

test("the style guide is not found in production and renders elsewhere", async () => {
  vi.mocked(getStyleguideAvailable).mockResolvedValue(false);
  const production = await loadRoute(Route, "/styleguide");
  vi.mocked(getStyleguideAvailable).mockResolvedValue(true);
  const staging = await loadRoute(Route, "/styleguide");

  assert.deepEqual(
    [production.match?.status, staging.match?.status],
    ["notFound", "success"],
  );
});
