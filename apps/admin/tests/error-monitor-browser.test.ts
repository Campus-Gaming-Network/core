import assert from "node:assert/strict";
import { flush } from "@sentry/browser";
import { afterEach, test, vi } from "vite-plus/test";

import {
  reportBrowserError,
  startBrowserErrorMonitoring,
} from "../src/error-monitor.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a browser error report tells Sentry not to record the visitor's IP address", async () => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(init.body);
    return new Response("{}");
  });
  startBrowserErrorMonitoring({
    dsn: "https://public@sentry.example.test/1",
    environment: "local",
    release: undefined,
  });

  reportBrowserError(new Error("browser failure"));
  await flush();

  assert.equal(sent.length, 1);
  // An envelope is JSON lines: its header, the item's header, and the event.
  const event = JSON.parse(sent[0]?.split("\n")[2] ?? "") as {
    sdk: { settings: unknown };
    user?: unknown;
  };
  assert.deepEqual(
    { settings: event.sdk.settings, user: event.user },
    { settings: { infer_ip: "never" }, user: undefined },
  );
});
