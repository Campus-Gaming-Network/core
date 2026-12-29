import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import type { ApiClient } from "../src/server/api.server.js";
import {
  auditPageSchema,
  reportTargetURL,
  reportsPageSchema,
  supportTicketsPageSchema,
  validateModerationDetailSearch,
  validateQueueMutationServerInput,
  validateOpenQueueSearch,
  validateQueueSearch,
} from "../src/features/moderation/contracts.js";
import {
  getQueueCountsOperation,
  getReportQueueOperation,
  updateQueueItemOperation,
} from "../src/features/moderation/moderation-operations.server.js";
import { AdminApiError } from "../src/server/api.server.js";

const reportID = "11111111-1111-4111-8111-111111111111";
const reporterID = "22222222-2222-4222-8222-222222222222";
const targetID = "33333333-3333-4333-8333-333333333333";
const assigneeID = "44444444-4444-4444-8444-444444444444";
const createdAt = "2026-09-18T16:00:00Z";
const updatedAt = "2026-09-18T16:05:00Z";

const report = {
  id: reportID,
  reporter_user_id: reporterID,
  target_type: "user",
  target_id: targetID,
  reason: '<img src=x onerror="alert(1)">',
  status: "open" as const,
  resolution_note: "",
  retention_started_at: null,
  created_at: createdAt,
  updated_at: updatedAt,
};

test("queue contracts strip detail-only moderation text", () => {
  const parsedReports = reportsPageSchema.parse({
    reports: [{ ...report, contact_email: "private@example.test" }],
    next_cursor: "",
    previous_cursor: "",
  });

  assert.deepEqual(parsedReports, {
    reports: [
      {
        id: reportID,
        reporter_user_id: reporterID,
        target_type: "user",
        target_id: targetID,
        status: "open",
        retention_started_at: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    next_cursor: "",
    previous_cursor: "",
  });

  const parsedTickets = supportTicketsPageSchema.parse({
    support_tickets: [
      {
        id: reportID,
        submitter_user_id: reporterID,
        subject: "Account help",
        status: "open",
        retention_started_at: null,
        created_at: createdAt,
        updated_at: updatedAt,
        contact_email: "private@example.test",
        name: "Private name",
        message: "Private message",
        resolution_note: "Private note",
      },
    ],
    next_cursor: "",
    previous_cursor: "",
  });
  assert.deepEqual(parsedTickets, {
    support_tickets: [
      {
        id: reportID,
        submitter_user_id: reporterID,
        subject: "Account help",
        status: "open",
        retention_started_at: null,
        created_at: createdAt,
        updated_at: updatedAt,
      },
    ],
    next_cursor: "",
    previous_cursor: "",
  });
});

test("moderation search validation rejects mixed cursors and unknown filters", () => {
  assert.deepEqual(
    validateQueueSearch({
      status: "open",
      assignee: "unassigned",
      user: "reporter@example.test",
      after: "after-cursor",
      before: "before-cursor",
    }),
    {},
  );
  assert.deepEqual(validateQueueSearch({ status: "pending" }), {});
  assert.deepEqual(validateQueueSearch({ user: "reporter@example.test" }), {
    user: "reporter@example.test",
  });
  assert.deepEqual(validateQueueSearch({ user: "r" }), {});
  assert.deepEqual(
    validateModerationDetailSearch({
      audit_after: "after-cursor",
      notice: "conflict",
    }),
    { audit_after: "after-cursor", notice: "conflict" },
  );
});

test("native and enhanced queue mutation inputs share one validator", () => {
  const form = new FormData();
  form.set("kind", "report");
  form.set("id", reportID);
  form.set("expected_updated_at", updatedAt);
  form.set("status", "in_review");
  form.set("assigned_to_user_id", assigneeID);
  form.set("resolution_note", "Investigating");

  const fromForm = validateQueueMutationServerInput(form);
  const fromObject = validateQueueMutationServerInput({
    kind: "report",
    id: reportID,
    expected_updated_at: updatedAt,
    status: "in_review",
    assigned_to_user_id: assigneeID,
    resolution_note: "Investigating",
  });

  assert.deepEqual(fromForm, fromObject);
});

test("report queue reads use bounded filters and isolated cookies", async () => {
  let received:
    | { path: string; cookieHeader?: string; method?: string }
    | undefined;
  const api = (async (options) => {
    received = options;
    return {
      data: { reports: [], next_cursor: "", previous_cursor: "" },
      response: Response.json({}),
    };
  }) as ApiClient;

  const result = await getReportQueueOperation(
    {
      status: "open",
      assignee: "unassigned",
      user: "reporter@example.test",
      after: "opaque cursor",
    },
    { api, cookieHeader: "admin_session=opaque" },
  );

  assert.deepEqual(result, {
    reports: [],
    next_cursor: "",
    previous_cursor: "",
  });
  assert.deepEqual(received, {
    path: "/admin/v1/reports?limit=25&status=open&assignee=unassigned&user=reporter%40example.test&after=opaque+cursor",
    cookieHeader: "admin_session=opaque",
    responseSchema: reportsPageSchema,
  });
});

test("stale updates return current state while preserving submitted form data", async () => {
  const calls: Array<{ method?: string; body?: unknown }> = [];
  const api = (async (options) => {
    calls.push({ method: options.method, body: options.body });
    if (options.method === "PATCH") {
      throw new AdminApiError(409, "queue_item_conflict");
    }
    return {
      data: { ...report, status: "in_review", updated_at: createdAt },
      response: Response.json({}),
    };
  }) as ApiClient;
  const input = {
    kind: "report" as const,
    id: reportID,
    expected_updated_at: updatedAt,
    status: "closed" as const,
    assigned_to_user_id: assigneeID,
    resolution_note: "Keep this operator input",
  };

  const result = await updateQueueItemOperation(input, {
    api,
    cookieHeader: "admin_session=opaque; admin_csrf=csrf",
    headers: { Origin: "https://admin.example.test" },
  });

  assert.deepEqual(result, {
    status: "conflict",
    message:
      "This item changed after you opened it. Your entries are still in the form. Review the current state, then submit again.",
    current: { ...report, status: "in_review", updated_at: createdAt },
  });
  assert.deepEqual(calls, [
    {
      method: "PATCH",
      body: {
        expected_updated_at: updatedAt,
        status: "closed",
        assigned_to_user_id: assigneeID,
        resolution_note: "Keep this operator input",
      },
    },
    { method: undefined, body: undefined },
  ]);
});

test("rate-limited queue updates tell the operator to wait without reporting an error", async () => {
  const reported: unknown[] = [];
  const result = await updateQueueItemOperation(
    {
      kind: "report",
      id: reportID,
      expected_updated_at: updatedAt,
      status: "closed",
      assigned_to_user_id: assigneeID,
      resolution_note: "Keep this operator input",
    },
    {
      api: (async () => {
        throw new AdminApiError(429, "rate_limited");
      }) as ApiClient,
      cookieHeader: "admin_session=opaque; admin_csrf=csrf",
      headers: { Origin: "https://admin.example.test" },
      reportError: (error) => reported.push(error),
    },
  );

  assert.deepEqual(
    { result, reported },
    {
      result: {
        status: "error",
        message: "Too many attempts. Wait up to 15 minutes, then try again.",
      },
      reported: [],
    },
  );
});

test("queues default to open items unless all statuses are chosen", () => {
  assert.deepEqual(validateOpenQueueSearch({}), { status: "open" });
  assert.deepEqual(validateOpenQueueSearch({ status: "all" }), {
    status: "all",
  });
  assert.deepEqual(validateOpenQueueSearch({ status: "closed" }), {
    status: "closed",
  });
});

test("a report's history accepts the entry written when its assignee deletes their account", () => {
  const entry = {
    id: targetID,
    actor_user_id: reporterID,
    actor_name: "Deleted user",
    action: "report.assignee_deleted",
    entity_type: "report",
    entity_id: reportID,
    before: {
      status: "open",
      assigned_to_user_id: reporterID,
      retention_started_at: null,
    },
    after: {
      status: "open",
      assigned_to_user_id: null,
      retention_started_at: null,
    },
    metadata: {},
    created_at: "2026-10-17T12:00:00Z",
  };

  assert.deepEqual(
    auditPageSchema.parse({
      audit_entries: [entry],
      next_cursor: "",
      previous_cursor: "",
    }).audit_entries,
    [entry],
  );
});

test("report targets link to their public page, and reported users do not", () => {
  const origin = "https://campus.example";
  assert.deepEqual(
    ["event", "team", "club", "user"].map((target_type) =>
      reportTargetURL(origin, { target_type, target_slug: "spam/one" }),
    ),
    [
      "https://campus.example/events/spam%2Fone",
      "https://campus.example/teams/spam%2Fone",
      "https://campus.example/clubs/spam%2Fone",
      undefined,
    ],
  );
  assert.equal(
    reportTargetURL(undefined, { target_type: "team", target_slug: "spam" }),
    undefined,
  );
});

test("the overview counts only the queues the operator may read", async () => {
  const requested: string[] = [];
  const api = (async ({ path }) => {
    requested.push(path);
    return { data: { pending: 2 }, response: Response.json({}) };
  }) as ApiClient;

  const counts = await getQueueCountsOperation(
    { reports: false, support: false, claims: true },
    { api, cookieHeader: "admin_session=opaque" },
  );

  assert.deepEqual(
    { counts, requested },
    {
      counts: {
        reports: undefined,
        support: undefined,
        claims: { pending: 2 },
      },
      requested: ["/admin/v1/club-claim-counts"],
    },
  );
});
