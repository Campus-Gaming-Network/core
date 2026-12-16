import assert from "node:assert/strict";
import { createFileRoute } from "@tanstack/react-router";
import { createElement } from "react";
import { test } from "vite-plus/test";
import { yourClubsOperation } from "../src/features/club-slice/club-operations.server.js";
import { YourClubs } from "../src/features/club-slice/your-clubs.js";
import { createApiClient } from "../src/server/api.server.js";
import { requestURL } from "./fetch-stub.js";
import { loadRoute } from "./route-test.js";

const school = { id: "school-1", name: "Lehigh University", slug: "lehigh" };

const pendingRequest = {
  id: "claim-1",
  kind: "request" as const,
  status: "pending" as const,
  name: "Chess Club",
  school,
  created_at: "2026-12-15T18:00:00Z",
};

const rejectedClaim = {
  id: "claim-2",
  kind: "claim" as const,
  status: "rejected" as const,
  name: "Smash Club",
  school,
  club: { name: "Smash Club", slug: "lehigh-smash" },
  review_note: "We could not confirm you run it.",
  created_at: "2026-12-14T18:00:00Z",
  reviewed_at: "2026-12-15T09:00:00Z",
};

test("Your clubs reads the viewer's clubs and club claims with their session", async () => {
  const calls: { url: string; cookie: string | null }[] = [];
  const api = createApiClient({
    baseUrl: "http://api:8080",
    fetcher: async (input, init) => {
      const url = requestURL(input);
      calls.push({ url, cookie: new Headers(init?.headers).get("cookie") });
      return Response.json(
        url.endsWith("/me/clubs")
          ? { clubs: [] }
          : { claims: [{ ...pendingRequest, evidence_text: "private" }] },
      );
    },
  });

  const results = await Promise.all([
    yourClubsOperation({
      api,
      cookieHeader: "cgn_session=session-value",
      sessionCookieValue: "session-value",
    }),
    yourClubsOperation({ api, cookieHeader: "" }),
  ]);

  assert.deepEqual(
    { results, calls },
    {
      results: [
        { status: "found", clubs: [], claims: [pendingRequest] },
        { status: "unauthenticated" },
      ],
      calls: [
        {
          url: "http://api:8080/me/clubs",
          cookie: "cgn_session=session-value",
        },
        {
          url: "http://api:8080/me/club-claims",
          cookie: "cgn_session=session-value",
        },
      ],
    },
  );
});

test("a pending request shows as in review, and a reviewed claim links to its club with the reason", async () => {
  const route = createFileRoute("/settings/profile")({
    component: () =>
      createElement(YourClubs, {
        clubs: [],
        claims: [pendingRequest, rejectedClaim],
      }),
  });
  const { render } = await loadRoute(route, "/settings/profile");
  const markup = render().replaceAll("<!-- -->", "");
  const rows = markup
    .split(/(?=<(?:a|div) class="list-item directory-row")/)
    .slice(1)
    .map((row) => ({
      link: row.match(/^<a [^>]*href="([^"]+)"/)?.[1],
      text: row
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    }));

  assert.deepEqual(rows, [
    {
      link: undefined,
      text: "LU Chess Club In review Request to add Lehigh University",
    },
    {
      link: "/clubs/lehigh-smash",
      text: "LU Smash Club Not approved Claim to manage Lehigh University · Reason: We could not confirm you run it.",
    },
  ]);
});
