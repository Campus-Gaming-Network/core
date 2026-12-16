import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  reportContentNativeDestination,
  validateReportContentServerInput,
} from "../src/features/content-report/contracts.js";
import { reportContentOperation } from "../src/features/content-report/content-report-operations.server.js";
import { createApiClient, type Fetcher } from "../src/server/api.server.js";
import { bodyText, requestURL } from "./fetch-stub.js";

const idempotencyKey = "5b0e7f5c-3f4d-4d8e-9a71-6c2b1e0f9d34";

function client(fetcher: Fetcher) {
  return createApiClient({ baseUrl: "http://api:8080", fetcher });
}

test("a team report posts the reason to the team's report route with the form's key", async () => {
  const calls: { url: string; key: string | null; body: string }[] = [];
  const result = await reportContentOperation(
    {
      target: "team",
      slug: "spam/team",
      reason: "Offensive name",
      idempotency_key: idempotencyKey,
    },
    {
      api: client(async (input, init) => {
        calls.push({
          url: requestURL(input),
          key: new Headers(init?.headers).get("idempotency-key"),
          body: bodyText(init),
        });
        return Response.json({ id: "report-1" }, { status: 201 });
      }),
      cookieHeader: "cgn_session=value",
    },
  );

  assert.deepEqual(result, {
    status: "success",
    message: "Report submitted for review.",
  });
  assert.deepEqual(calls, [
    {
      url: "http://api:8080/teams/spam%2Fteam/report",
      key: idempotencyKey,
      body: JSON.stringify({ reason: "Offensive name" }),
    },
  ]);
});

test("a second open report on a club says so instead of a generic failure", async () => {
  const result = await reportContentOperation(
    {
      target: "club",
      slug: "spam-club",
      reason: "Spam",
      idempotency_key: idempotencyKey,
    },
    {
      api: client(async () =>
        Response.json({ error: "report_already_open" }, { status: 409 }),
      ),
      cookieHeader: "cgn_session=value",
      reportError: () => {},
    },
  );

  assert.deepEqual(result, {
    status: "error",
    notice: "already_open",
    message:
      "You already reported this, and moderators have not finished reviewing it.",
  });
});

test("report input is trimmed, and an invalid form still returns to its own page", () => {
  const form = new FormData();
  form.set("target", "club");
  form.set("slug", " spam-club ");
  form.set("reason", " Spam ");
  form.set("idempotency_key", idempotencyKey);
  assert.deepEqual(validateReportContentServerInput(form), {
    valid: true,
    value: {
      target: "club",
      slug: "spam-club",
      reason: "Spam",
      idempotency_key: idempotencyKey,
    },
  });

  form.set("reason", "  ");
  const invalid = validateReportContentServerInput(form);
  assert.deepEqual(invalid, {
    valid: false,
    message: "Check the highlighted fields and try again.",
    fieldErrors: { reason: ["Reason is required."] },
    target: "club",
    slug: "spam-club",
  });
  assert.equal(
    reportContentNativeDestination(
      invalid.valid ? undefined : invalid.target,
      invalid.valid ? undefined : invalid.slug,
      "failed",
    ),
    "/clubs/spam-club?report=failed",
  );

  form.set("target", "event");
  const unknownTarget = validateReportContentServerInput(form);
  assert.equal(
    reportContentNativeDestination(
      unknownTarget.valid ? undefined : unknownTarget.target,
      unknownTarget.valid ? undefined : unknownTarget.slug,
      "failed",
    ),
    "/",
  );
});
