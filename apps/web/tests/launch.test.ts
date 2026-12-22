import assert from "node:assert/strict";
import { afterEach, test, vi } from "vite-plus/test";
import * as z from "zod";
import { parseLaunchSignup } from "../src/features/launch-slice/contracts.js";
import { joinLaunchListOperation } from "../src/features/launch-slice/launch-operations.server.js";
import { createGoBFFClient } from "../src/server/bff.server.js";
import {
  environmentValidationIssues,
  launchMode,
} from "../src/server/environment.server.js";
import { launchGateResponse } from "../src/server/launch-gate.server.js";
import { requestURL } from "./fetch-stub.js";

const site = "https://campus.example.test";
const settings = {
  contactEmail: "hello@campus.example.test",
  resendAPIKey: "test-key",
  segmentID: "segment-1",
};
const signup = { email: "player@example.test", trapped: false };

afterEach(() => {
  vi.unstubAllEnvs();
});

function resend(...statuses: number[]) {
  const calls: Array<{ url: string; body: unknown }> = [];
  return {
    calls,
    fetcher: async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: requestURL(input),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      const status = statuses[calls.length - 1] ?? 500;
      return Response.json(
        status < 400
          ? { id: "contact-1" }
          : { name: "validation_error", message: "player@example.test" },
        { status },
      );
    },
  };
}

const createCall = {
  url: "https://api.resend.com/contacts",
  body: { email: "player@example.test", segments: [{ id: "segment-1" }] },
};
const addCall = {
  url: "https://api.resend.com/contacts/player%40example.test/segments/segment-1",
  body: null,
};

test("a new address joins the launch segment and counts as a goal", async () => {
  const { calls, fetcher } = resend(201);
  const goals: unknown[] = [];
  const result = await joinLaunchListOperation(signup, {
    settings,
    fetcher,
    sendGoal: (goal) => goals.push(goal),
  });
  assert.deepEqual(
    { result, calls, goals },
    {
      result: { status: "joined" },
      calls: [createCall],
      goals: [{ name: "Launch signup" }],
    },
  );
});

test("an address Resend already holds gets the same answer as a new one", async () => {
  const { calls, fetcher } = resend(409, 200);
  const result = await joinLaunchListOperation(signup, { settings, fetcher });
  assert.deepEqual(
    { result, calls },
    { result: { status: "joined" }, calls: [createCall, addCall] },
  );
});

for (const { name, statuses } of [
  { name: "a full contact plan", statuses: [403] },
  { name: "an address Resend refuses", statuses: [422, 404] },
]) {
  test(`${name} fails and is reported without the address`, async () => {
    const { calls, fetcher } = resend(...statuses);
    const reports: unknown[] = [];
    const result = await joinLaunchListOperation(signup, {
      settings,
      fetcher,
      reportError: (error) => reports.push(error),
    });
    assert.equal(result.status, "failed");
    assert.equal(calls.length, statuses.length);
    assert.deepEqual(reports.map(String), [
      `Error: Resend refused a launch signup: ${statuses[0]} validation_error`,
    ]);
  });
}

test("a filled trap field looks successful but reaches nobody", async () => {
  const { calls, fetcher } = resend(201);
  const form = new FormData();
  form.set("email", " Player@Example.test ");
  form.set("website", "https://spam.example");
  const trapped = parseLaunchSignup(form);
  assert.deepEqual(trapped, { email: "player@example.test", trapped: true });
  assert.deepEqual(
    await joinLaunchListOperation(trapped, { settings, fetcher }),
    { status: "joined" },
  );
  assert.deepEqual(calls, []);
});

test("launch mode sends every address but its own back to the launch page", () => {
  const environment = { LAUNCH_MODE: "true" };
  const gate = (path: string, handler: "router" | "serverFn" = "router") => {
    const response = launchGateResponse(
      new Request(`${site}${path}`),
      handler,
      environment,
    );
    return response && [response.status, response.headers.get("location")];
  };
  for (const path of ["/signup", "/events/lan-night", "/api/schools", "//x"]) {
    assert.deepEqual(gate(path), [302, "/"], path);
  }
  for (const path of ["/", "/?launch=joined", "/privacy", "/api/health"]) {
    assert.equal(gate(path), undefined, path);
  }
  assert.equal(gate("/_serverFn/abc", "serverFn"), undefined);
  assert.equal(
    launchGateResponse(new Request(`${site}/signup`), "router", {}),
    undefined,
  );
});

test("no server function reaches the API in launch mode", async () => {
  let calls = 0;
  const call = () =>
    createGoBFFClient({
      incomingHeaders: new Headers(),
      fetcher: async () => {
        calls += 1;
        return Response.json({});
      },
    })({ path: "/me", responseSchema: z.object({}) });

  vi.stubEnv("LAUNCH_MODE", "true");
  await assert.rejects(call, /not_launched/);
  assert.equal(calls, 0);

  vi.stubEnv("LAUNCH_MODE", "");
  await call();
  assert.equal(calls, 1);
});

test("production launch mode needs its own settings and none for the API", () => {
  const environment = {
    DEPLOYMENT_ENV: "production",
    SITE_URL: site,
    LAUNCH_MODE: "true",
  };
  assert.deepEqual(environmentValidationIssues(environment), [
    "LAUNCH_CONTACT_EMAIL must be set",
    "LAUNCH_RESEND_API_KEY must be set",
    "LAUNCH_RESEND_SEGMENT_ID must be set",
  ]);
  assert.deepEqual(
    environmentValidationIssues({
      ...environment,
      LAUNCH_CONTACT_EMAIL: settings.contactEmail,
      LAUNCH_RESEND_API_KEY: settings.resendAPIKey,
      LAUNCH_RESEND_SEGMENT_ID: settings.segmentID,
    }),
    [],
  );
});

test("a misspelled launch mode stops the server instead of opening the site", () => {
  assert.deepEqual(environmentValidationIssues({ LAUNCH_MODE: "yes" }), [
    "LAUNCH_MODE must be true or false",
  ]);
  assert.equal(launchMode({ LAUNCH_MODE: " TRUE " }), true);
});
