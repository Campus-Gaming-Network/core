import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import * as z from "zod";
import {
  ApiContractError,
  ApiError,
  createApiClient,
  safeApiErrorMessage,
} from "../src/server/api.server.js";
import { createGoBFFClient } from "../src/server/bff.server.js";
import {
  proxySecretHeader,
  visitorIPHeader,
} from "../src/server/visitor-identity.server.js";

test("BFF requests sanitize internal headers and assert trusted visitor identity", async () => {
  let call: { input: string | URL | Request; init?: RequestInit } | undefined;
  const api = createGoBFFClient({
    incomingHeaders: new Headers({ "x-real-ip": "203.0.113.42" }),
    proxySecret: "server-proxy-secret",
    trustRailwayHeaders: true,
    baseUrl: "http://api:8080/",
    fetcher: async (input, init) => {
      call = { input, init };
      return Response.json({ ok: true, secret: "strip-me" });
    },
  });

  const result = await api({
    path: "test",
    method: "POST",
    cookieHeader: "cgn_session=session-value",
    headers: {
      [visitorIPHeader]: "192.0.2.99",
      [proxySecretHeader]: "browser-secret",
    },
    body: { choice: "yes" },
    responseSchema: z.object({ ok: z.boolean() }),
  });

  const outgoing = new Headers(call?.init?.headers);
  assert.equal(call?.input, "http://api:8080/test");
  assert.equal(call?.init?.cache, "no-store");
  assert.equal(call?.init?.body, JSON.stringify({ choice: "yes" }));
  assert.equal(outgoing.get("cookie"), "cgn_session=session-value");
  assert.equal(outgoing.get(visitorIPHeader), "203.0.113.42");
  assert.equal(outgoing.get(proxySecretHeader), "server-proxy-secret");
  assert.deepEqual(result.data, { ok: true });
});

test("all successful API payloads pass their Zod contract", async () => {
  const api = createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async () => Response.json({ ok: "not-a-boolean" }),
  });

  await assert.rejects(
    () => api({ path: "/test", responseSchema: z.object({ ok: z.boolean() }) }),
    (error: unknown) =>
      error instanceof ApiContractError && error.path === "/test",
  );
});

test("upstream errors retain status internally but expose only allowlisted messages", async () => {
  const api = createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async () =>
      Response.json({ error: "database-password-was-wrong" }, { status: 500 }),
  });

  let caught: unknown;
  try {
    await api({ path: "/test", responseSchema: z.undefined() });
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof ApiError);
  assert.equal(caught.status, 500);
  assert.equal(
    safeApiErrorMessage(caught),
    "Something went wrong. Please try again.",
  );
  assert.equal(safeApiErrorMessage(caught).includes("password"), false);
});

test("only a rejected session cookie reports the session as ended", async () => {
  const answers = {
    "rejected session": {
      cookieHeader: "cgn_session=revoked",
      status: 401,
      error: "authentication_required",
    },
    "no session sent": {
      cookieHeader: "",
      status: 401,
      error: "authentication_required",
    },
    "another 401": {
      cookieHeader: "cgn_session=valid",
      status: 401,
      error: "invalid_event_password",
    },
    "upstream outage": {
      cookieHeader: "cgn_session=valid",
      status: 503,
      error: "database_unavailable",
    },
  };

  const rejected: string[] = [];
  await Promise.all(
    Object.entries(answers).map(([name, { cookieHeader, status, error }]) =>
      assert.rejects(() =>
        createApiClient({
          baseUrl: "http://api:8080",
          fetcher: async () => Response.json({ error }, { status }),
          onSessionRejected: () => rejected.push(name),
        })({ path: "/me", cookieHeader, responseSchema: z.undefined() }),
      ),
    ),
  );

  assert.deepEqual(rejected, ["rejected session"]);
});

test("API responses arrive without bidi controls that would reorder the page", async () => {
  const [rightToLeftOverride, firstStrongIsolate, popIsolate] = [
    0x202e, 0x2068, 0x2069,
  ].map((code) => String.fromCharCode(code));
  const api = createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async () =>
      Response.json({
        team: { name: `abc${rightToLeftOverride}DDDD` },
        members: [`${firstStrongIsolate}gnp.exe${popIsolate}`],
      }),
  });

  const result = await api({
    path: "teams/knights",
    responseSchema: z.object({
      team: z.object({ name: z.string() }),
      members: z.array(z.string()),
    }),
  });

  assert.deepEqual(result.data, {
    team: { name: "abcDDDD" },
    members: ["gnp.exe"],
  });
});
