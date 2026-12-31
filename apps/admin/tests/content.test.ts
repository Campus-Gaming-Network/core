import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  catalogCommandPage,
  validateCatalogCommandInput,
} from "../src/features/catalog/catalog-commands.js";
import {
  getEventDetailOperation,
  listEventsOperation,
  runCatalogCommandOperation,
} from "../src/features/catalog/catalog-operations.server.js";
import {
  eventState,
  optionLabel,
  peopleTold,
  teamState,
} from "../src/features/catalog/content-contracts.js";
import {
  catalogAuditPageSchema,
  catalogPageURL,
  validateCatalogSearch,
} from "../src/features/catalog/contracts.js";
import { AdminApiError, type ApiClient } from "../src/server/api.server.js";

const eventID = "11111111-1111-4111-8111-111111111111";
const teamID = "22222222-2222-4222-8222-222222222222";
const ownerID = "33333333-3333-4333-8333-333333333333";
const version = "2026-12-30T12:00:00Z";
const mutation = { cookieHeader: "admin", headers: {} };

function recordingApi(respond: (path: string) => unknown = () => ({})) {
  const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
  const api = (async ({ path, method, body }) => {
    calls.push({ path, method, body });
    const data = respond(path);
    if (data instanceof Error) throw data;
    return { data, response: Response.json({}) };
  }) as ApiClient;
  return { api, calls };
}

function commandForm(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    expected_updated_at: version,
    reason: "Reported slur",
    ...fields,
  })) {
    form.set(name, value);
  }
  return form;
}

test("hide and restore forms reach their named operation with only its own fields", async () => {
  const forms: Record<string, string>[] = [
    {
      command: "event.hide",
      id: eventID,
      category: "offensive",
      later_dates: "on",
      confirmed: "on",
    },
    { command: "event.unhide", id: eventID },
    { command: "team.hide", id: teamID, category: "spam", confirmed: "on" },
    { command: "team.unhide", id: teamID },
  ];
  const results = await Promise.all(
    forms.map(async (fields) => {
      const input = validateCatalogCommandInput(commandForm(fields));
      assert.ok(input.valid);
      const { api, calls } = recordingApi();
      const result = await runCatalogCommandOperation(input.value, {
        api,
        ...mutation,
      });
      return { result, calls };
    }),
  );

  const command = { expected_updated_at: version, reason: "Reported slur" };
  const expected = (
    page: string,
    notice: string,
    call: string,
    body: object,
  ) => ({
    result: { status: "success", redirectTo: `${page}?notice=${notice}` },
    calls: [
      {
        path: `/admin/v1${page}/${call}`,
        method: "POST",
        body: { ...command, ...body },
      },
    ],
  });
  assert.deepEqual(results, [
    expected(`/events/${eventID}`, "event-hidden", "hide", {
      category: "offensive",
      later_dates: true,
    }),
    expected(`/events/${eventID}`, "event-restored", "unhide", {
      later_dates: false,
    }),
    expected(`/teams/${teamID}`, "team-hidden", "hide", { category: "spam" }),
    expected(`/teams/${teamID}`, "team-restored", "unhide", {}),
  ]);
});

function errors(fields: Record<string, string>) {
  const input = validateCatalogCommandInput(commandForm(fields));
  return input.valid ? {} : input.fieldErrors;
}

test("hiding needs a category and a confirmation, and restoring needs neither", () => {
  const missing = {
    category: ["Choose a category."],
    confirmed: ["Confirm that you intend to make this change."],
  };
  assert.deepEqual(
    [
      errors({ command: "event.hide", id: eventID }),
      errors({ command: "team.hide", id: teamID }),
      errors({ command: "event.unhide", id: eventID }),
      errors({ command: "team.unhide", id: teamID }),
    ],
    [missing, missing, {}, {}],
  );
});

test("a failed native form returns to the event or team it came from", () => {
  assert.deepEqual(
    [
      catalogCommandPage("event.hide", eventID, ""),
      catalogCommandPage("team.unhide", teamID, ""),
    ],
    [`/events/${eventID}`, `/teams/${teamID}`],
  );
});

test("restoring something whose owner is gone says why, with or without JavaScript", async () => {
  const input = validateCatalogCommandInput(
    commandForm({ command: "team.unhide", id: teamID }),
  );
  assert.ok(input.valid);
  const { api } = recordingApi(
    () => new AdminApiError(409, "content_owner_deleted"),
  );
  assert.deepEqual(
    await runCatalogCommandOperation(input.value, { api, ...mutation }),
    {
      status: "error",
      message:
        "This cannot be restored because its owner's account has been deleted.",
      notice: "owner-deleted",
    },
  );
});

test("the event list passes on its owner and time filters and keeps them across pages", async () => {
  const search = validateCatalogSearch("events")({
    q: "cup",
    state: "deleted",
    owner: ownerID,
    when: "past",
  });
  const { api, calls } = recordingApi();
  await listEventsOperation(search, { api, cookieHeader: "admin" });
  const filters = `q=cup&state=deleted&owner=${ownerID}&when=past`;
  assert.deepEqual(
    {
      path: calls[0]?.path,
      next: catalogPageURL("/events", search, "after", "next"),
      rejected: validateCatalogSearch("events")({
        owner: "someone",
        when: "someday",
      }),
      teams: validateCatalogSearch("teams")({ owner: ownerID, when: "past" }),
    },
    {
      path: `/admin/v1/events?limit=25&${filters}`,
      next: `/events?${filters}&after=next`,
      rejected: { owner: undefined, when: undefined },
      teams: { owner: ownerID, when: undefined },
    },
  );
});

test("an event page reads the reports about that event, and a missing event is missing", async () => {
  const page = { reports: ["one"], next_cursor: "", audit_entries: [] };
  const { api, calls } = recordingApi(() => page);
  const dependencies = { api, cookieHeader: "admin" };
  const read = await getEventDetailOperation(
    { id: eventID },
    dependencies,
    true,
  );
  const unread = await getEventDetailOperation(
    { id: eventID },
    dependencies,
    false,
  );
  const paths = [
    `/admin/v1/events/${eventID}`,
    `/admin/v1/events/${eventID}/audit?limit=25`,
  ];
  assert.deepEqual(
    {
      reports: [read.reports, unread.reports],
      paths: calls.map((call) => call.path),
    },
    {
      reports: [["one"], undefined],
      paths: [
        ...paths,
        `/admin/v1/reports?target_type=event&target_id=${eventID}&limit=100`,
        ...paths,
      ],
    },
  );

  const missing = new AdminApiError(404, "admin_record_not_found");
  const { api: missingApi } = recordingApi((path) =>
    path.startsWith("/admin/v1/reports")
      ? new AdminApiError(400, "invalid_report_filter")
      : missing,
  );
  await assert.rejects(
    getEventDetailOperation(
      { id: "nope" },
      { api: missingApi, cookieHeader: "admin" },
      true,
    ),
    missing,
  );
});

test("a hidden event reads as hidden even when it was cancelled first", () => {
  assert.deepEqual(
    {
      events: [
        eventState({ hidden_at: null, cancelled_at: null }),
        eventState({ hidden_at: null, cancelled_at: version }),
        eventState({ hidden_at: version, cancelled_at: version }),
      ],
      teams: [
        teamState({ hidden_at: null, deleted_at: version }),
        teamState({ hidden_at: version, deleted_at: null }),
      ],
    },
    {
      events: ["published", "cancelled", "hidden"],
      teams: ["deleted", "hidden"],
    },
  );
});

test("a hide form counts the people it will tell", () => {
  assert.deepEqual([0, 1, 1200].map(peopleTold), [
    "nobody",
    "1 person",
    "1,200 people",
  ]);
});

test("options read as words, including one the console does not know", () => {
  assert.deepEqual(["in_person", "lan", "new_kind"].map(optionLabel), [
    "In person",
    "LAN",
    "New kind",
  ]);
});

test("an event's history lists organizers' changes without an entry's ID", () => {
  const { audit_entries } = catalogAuditPageSchema.parse({
    audit_entries: [
      {
        id: eventID,
        action: "event.updated",
        before: { title: "Old" },
        after: { title: "New" },
        metadata: {},
        created_at: version,
      },
      {
        id: teamID,
        action: "event.entry_removed",
        before: null,
        after: { entry_id: ownerID },
        metadata: null,
        created_at: version,
      },
    ],
    next_cursor: "",
    previous_cursor: "",
  });
  assert.deepEqual(
    audit_entries.map((entry) => entry.changed_fields),
    [["title"], []],
  );
});
