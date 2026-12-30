import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  validateCatalogCommandInput,
  type CatalogCommandInput,
} from "../src/features/catalog/catalog-commands.js";
import {
  validateGameFormInput,
  validateSchoolFormInput,
} from "../src/features/catalog/catalog-forms.js";
import {
  catalogDetailInputSchema,
  catalogAuditPageSchema,
  validateCatalogSearch,
} from "../src/features/catalog/contracts.js";
import {
  approvedBundledLogoURL,
  approvedLogoURL,
  maximumLogoBytes,
  validateLogoUploadInput,
} from "../src/features/catalog/logo-uploads.js";
import {
  hasRecentStepUp,
  safeReturnPath,
} from "../src/features/catalog/step-up.js";
import {
  getGameDetailOperation,
  getUserDetailOperation,
  runCatalogCommandOperation,
  saveGameOperation,
  saveSchoolOperation,
  uploadSchoolLogoOperation,
} from "../src/features/catalog/catalog-operations.server.js";
import { isNotFound } from "@tanstack/react-router";
import {
  AdminApiError,
  orNotFound,
  type ApiClient,
} from "../src/server/api.server.js";

const schoolID = "11111111-1111-4111-8111-111111111111";
const userID = "22222222-2222-4222-8222-222222222222";
const grantID = "33333333-3333-4333-8333-333333333333";
const version = "2026-09-20T12:00:00Z";
const currentVersion = "2026-09-20T12:05:00Z";

function recordingApi(
  respond: (options: { path: string; method?: string }) => unknown = () => ({}),
) {
  const calls: Array<{ path: string; method?: string; body?: unknown }> = [];
  const api = (async (options) => {
    calls.push({
      path: options.path,
      method: options.method,
      body: options.body,
    });
    const data = respond(options);
    if (data instanceof Error) throw data;
    return { data, response: Response.json({}) };
  }) as ApiClient;
  return { api, calls };
}

const mutation = { cookieHeader: "admin", headers: {} };

test("school forms convert text fields into the typed API record", () => {
  // Seeded aliases list every searched name; the longest is past 500.
  const seededAlias = `${"Example|".repeat(70)}EU`;
  const form = new FormData();
  for (const [name, value] of Object.entries({
    id: schoolID,
    expected_updated_at: version,
    unitid: "123456",
    name: " Example University ",
    alias: seededAlias,
    short_name: "EU",
    slug: "example-university",
    city: "Irvine",
    state: "CA",
    zip: "92617",
    website_url: "https://example.edu",
    latitude: "33.64",
    longitude: "-117.84",
    is_main_campus: "on",
    num_branches: "2",
    reason: "Correct the campus name",
  })) {
    form.set(name, value);
  }

  assert.deepEqual(validateSchoolFormInput(form), {
    valid: true,
    value: {
      id: schoolID,
      expected_updated_at: version,
      unitid: 123456,
      name: "Example University",
      alias: seededAlias,
      short_name: "EU",
      slug: "example-university",
      city: "Irvine",
      state: "CA",
      zip: "92617",
      website_url: "https://example.edu",
      latitude: 33.64,
      longitude: -117.84,
      is_main_campus: true,
      num_branches: 2,
      reason: "Correct the campus name",
    },
  });
});

test("school forms reject a lone coordinate, a bad slug, and a missing reason", () => {
  const result = validateSchoolFormInput({
    id: "",
    expected_updated_at: "",
    name: "Example",
    slug: "Not A Slug",
    latitude: "33",
    num_branches: "0",
  });

  assert.equal(result.valid, false);
  if (result.valid) return;
  assert.deepEqual(result.fieldErrors, {
    slug: ["Use lowercase letters, numbers, and single hyphens."],
    reason: ["Give a reason for the audit log."],
    longitude: ["Enter both coordinates, or leave both blank."],
  });
});

test("commands require a reason, a version, and confirmation where defined", () => {
  const base = {
    command: "school.delete",
    id: schoolID,
    expected_updated_at: version,
    reason: "Duplicate record",
  };

  const unconfirmed = validateCatalogCommandInput(base);
  assert.equal(unconfirmed.valid, false);
  if (!unconfirmed.valid) {
    assert.deepEqual(unconfirmed.fieldErrors, {
      confirmed: ["Confirm that you intend to make this change."],
    });
  }

  assert.equal(
    validateCatalogCommandInput({ ...base, confirmed: "on" }).valid,
    true,
  );
  // A first school-admin grant has no version to send; a restore does.
  assert.equal(
    validateCatalogCommandInput({
      command: "school_grant.grant",
      id: schoolID,
      user_id: userID,
      reason: "Esports coordinator",
    }).valid,
    true,
  );
  const reactivate = validateCatalogCommandInput({
    command: "school.reactivate",
    id: schoolID,
    reason: "Restored",
  });
  assert.equal(reactivate.valid, false);
  if (!reactivate.valid) {
    assert.deepEqual(reactivate.fieldErrors, {
      expected_updated_at: ["Reload the page and try again."],
    });
  }
});

test("each command calls its named Admin API operation and returns to its page", async () => {
  const cases: Array<{
    input: Partial<CatalogCommandInput> & Pick<CatalogCommandInput, "command">;
    request: { path: string; method: string; body: unknown };
    redirectTo: string;
  }> = [
    {
      input: { command: "school.deactivate" },
      request: {
        path: `/admin/v1/schools/${schoolID}/deactivate`,
        method: "POST",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: `/schools/${schoolID}?notice=deactivated`,
    },
    {
      input: { command: "school.delete" },
      request: {
        path: `/admin/v1/schools/${schoolID}`,
        method: "DELETE",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: `/schools/${schoolID}?notice=deleted`,
    },
    {
      input: { command: "school.logo_remove" },
      request: {
        path: `/admin/v1/schools/${schoolID}/logo`,
        method: "DELETE",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: `/schools/${schoolID}?notice=logo-removed`,
    },
    {
      input: {
        command: "school_grant.grant",
        user_id: userID,
        expected_updated_at: "",
      },
      request: {
        path: `/admin/v1/schools/${schoolID}/admin-grants`,
        method: "POST",
        body: { reason: "Reason", user_id: userID },
      },
      redirectTo: `/schools/${schoolID}?notice=grant-added`,
    },
    {
      input: { command: "school_grant.revoke", grant_id: grantID },
      request: {
        path: `/admin/v1/schools/${schoolID}/admin-grants/${grantID}/revoke`,
        method: "POST",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: `/schools/${schoolID}?notice=grant-revoked`,
    },
    {
      input: { command: "game.refresh" },
      request: {
        path: `/admin/v1/games/${schoolID}/refresh`,
        method: "POST",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: `/games/${schoolID}?notice=refreshed`,
    },
    {
      input: { command: "user.trust", staff_faculty: "true" },
      request: {
        path: `/admin/v1/users/${schoolID}/trust-grants`,
        method: "PATCH",
        body: {
          expected_updated_at: version,
          reason: "Reason",
          staff_faculty: true,
        },
      },
      redirectTo: `/users/${schoolID}?notice=trust-changed`,
    },
    {
      input: { command: "site_grant.grant", id: userID, user_id: userID },
      request: {
        path: "/admin/v1/site-admin-grants",
        method: "POST",
        body: {
          expected_updated_at: version,
          reason: "Reason",
          user_id: userID,
        },
      },
      redirectTo: `/users/${userID}?notice=site-admin-granted`,
    },
    {
      input: { command: "site_grant.revoke", id: grantID },
      request: {
        path: `/admin/v1/site-admin-grants/${grantID}/revoke`,
        method: "POST",
        body: { expected_updated_at: version, reason: "Reason" },
      },
      redirectTo: "/access/site-admins?notice=site-admin-revoked",
    },
  ];

  await Promise.all(
    cases.map(async ({ input, request, redirectTo }) => {
      const { api, calls } = recordingApi();
      const result = await runCatalogCommandOperation(
        {
          id: schoolID,
          grant_id: "",
          user_id: "",
          user_email: "",
          expected_updated_at: version,
          staff_faculty: "",
          confirmed: true,
          reason: "Reason",
          ...input,
        },
        { api, ...mutation },
      );
      assert.deepEqual(
        { result, calls },
        { result: { status: "success", redirectTo }, calls: [request] },
        input.command,
      );
    }),
  );
});

test("commands route step-up, ended sessions, conflicts, and dependency errors", async () => {
  const command: CatalogCommandInput = {
    command: "user.suspend",
    id: userID,
    grant_id: "",
    user_id: "",
    user_email: "",
    expected_updated_at: version,
    staff_faculty: "",
    confirmed: true,
    reason: "Abuse report confirmed",
  };
  const outcomes = await Promise.all(
    [
      new AdminApiError(403, "recent_auth_required"),
      new AdminApiError(401, "admin_session_required"),
      new AdminApiError(409, "catalog_dependencies_exist"),
    ].map((error) =>
      runCatalogCommandOperation(command, {
        api: recordingApi(() => error).api,
        ...mutation,
      }),
    ),
  );
  assert.deepEqual(outcomes, [
    {
      status: "step-up-required",
      redirectTo: `/step-up?return=${encodeURIComponent(`/users/${userID}`)}`,
    },
    { status: "session-ended" },
    {
      status: "error",
      message:
        "This record is still referenced by events, teams, follows, or grants. Deactivate it instead.",
    },
  ]);

  const { api, calls } = recordingApi(({ method }) =>
    method === "POST"
      ? new AdminApiError(409, "admin_record_conflict")
      : { updated_at: currentVersion },
  );
  const conflict = await runCatalogCommandOperation(command, {
    api,
    ...mutation,
  });
  assert.deepEqual(conflict, {
    status: "error",
    message:
      "This record changed after you opened it. Your entries are still in the form; review the current page, then submit again.",
    currentUpdatedAt: currentVersion,
  });
  assert.deepEqual(
    calls.map(({ path, method }) => ({ path, method })),
    [
      { path: `/admin/v1/users/${userID}/suspend`, method: "POST" },
      { path: `/admin/v1/users/${userID}`, method: undefined },
    ],
  );
});

test("creating a school sends the record without a version", async () => {
  const { api, calls } = recordingApi(() => ({ id: schoolID }));
  const result = await saveSchoolOperation(
    {
      id: "",
      expected_updated_at: "",
      unitid: null,
      name: "Example University",
      alias: "",
      short_name: "",
      slug: "example-university",
      city: "",
      state: "",
      zip: "",
      website_url: "",
      latitude: null,
      longitude: null,
      is_main_campus: true,
      num_branches: 0,
      reason: "New campus",
    },
    { api, ...mutation },
  );

  assert.deepEqual(
    { result, calls },
    {
      result: {
        status: "success",
        redirectTo: `/schools/${schoolID}?notice=created`,
      },
      calls: [
        {
          path: "/admin/v1/schools",
          method: "POST",
          body: {
            unitid: null,
            name: "Example University",
            alias: "",
            short_name: "",
            slug: "example-university",
            city: "",
            state: "",
            zip: "",
            website_url: "",
            latitude: null,
            longitude: null,
            is_main_campus: true,
            num_branches: 0,
            reason: "New campus",
          },
        },
      ],
    },
  );
});

test("audit entries reach the browser as changed field names and a reason", () => {
  assert.deepEqual(
    catalogAuditPageSchema.parse({
      audit_entries: [
        {
          id: grantID,
          actor_user_id: userID,
          admin_session_id: schoolID,
          action: "user.suspended",
          entity_type: "user",
          entity_id: userID,
          before: { account_status: "active", email: "private@example.test" },
          after: { account_status: "suspended", email: "private@example.test" },
          metadata: { operator_reason: "Abuse", operator_identity: "op" },
          created_at: version,
        },
      ],
      next_cursor: "",
      previous_cursor: "",
    }),
    {
      audit_entries: [
        {
          id: grantID,
          actor_user_id: userID,
          action: "user.suspended",
          created_at: version,
          reason: "Abuse",
          changed_fields: ["account_status"],
        },
      ],
      next_cursor: "",
      previous_cursor: "",
    },
  );
});

test("searches accept only each list's states and one cursor direction", () => {
  assert.deepEqual(
    validateCatalogSearch("users")({ q: " ab ", state: "suspended" }),
    { q: "ab", state: "suspended" },
  );
  assert.deepEqual(
    validateCatalogSearch("users")({
      q: "a",
      state: "inactive",
      after: "x",
      before: "y",
    }),
    // Rejected values are cleared by name so the raw ones do not survive.
    { q: undefined, state: undefined, after: undefined, before: undefined },
  );
});

test("step-up returns stay on this app and last ten minutes", () => {
  assert.equal(safeReturnPath(`/users/${userID}`), `/users/${userID}`);
  for (const unsafe of [
    "//evil.example",
    "/\\evil.example",
    "https://evil.example",
    "users",
    "",
  ]) {
    assert.equal(safeReturnPath(unsafe), "/", unsafe);
  }

  const stepUpAt = "2026-09-20T12:00:00Z";
  const start = Date.parse(stepUpAt);
  assert.equal(hasRecentStepUp(stepUpAt, start + 9 * 60_000), true);
  assert.equal(hasRecentStepUp(stepUpAt, start + 10 * 60_000), false);
  assert.equal(hasRecentStepUp(undefined, start), false);
});

test("logo uploads need a version, a reason, and a file within 5 MB", () => {
  const form = new FormData();
  form.set("id", schoolID);
  form.set("expected_updated_at", version);
  form.set("reason", " Official logo ");
  const file = new File([new Uint8Array(8)], "logo.gif", { type: "text/html" });
  form.set("file", file);
  assert.deepEqual(validateLogoUploadInput(form), {
    valid: true,
    value: {
      id: schoolID,
      expected_updated_at: version,
      reason: "Official logo",
      file,
    },
  });

  const missing = new FormData();
  missing.set("id", schoolID);
  missing.set("expected_updated_at", version);
  assert.deepEqual(validateLogoUploadInput(missing), {
    valid: false,
    id: schoolID,
    message: "Check the highlighted fields and try again.",
    fieldErrors: {
      reason: ["Give a reason for the audit log."],
      file: ["Choose a PNG or JPEG file."],
    },
  });

  form.set("file", new File([new Uint8Array(maximumLogoBytes + 1)], "big.png"));
  assert.deepEqual(validateLogoUploadInput(form), {
    valid: false,
    id: schoolID,
    message: "Check the highlighted fields and try again.",
    fieldErrors: {
      file: [
        "The file is larger than 5 MB. Export a smaller PNG or JPEG and try again.",
      ],
    },
    notice: "logo-too-large",
  });
});

test("an upload forwards only the bytes, version, and reason", async () => {
  const { api, calls } = recordingApi(() => ({ id: schoolID }));
  const result = await uploadSchoolLogoOperation(
    {
      id: schoolID,
      expected_updated_at: version,
      reason: "Official logo",
      file: new File(["png-bytes"], "../evil.svg", { type: "image/svg+xml" }),
    },
    { api, ...mutation },
  );
  const [call] = calls;
  const body = call?.body as FormData;
  const file = body.get("file") as File;
  assert.deepEqual(
    {
      result,
      path: call?.path,
      method: call?.method,
      fields: [...body.keys()],
      reason: body.get("reason"),
      version: body.get("expected_updated_at"),
      file: { name: file.name, type: file.type, text: await file.text() },
    },
    {
      result: {
        status: "success",
        redirectTo: `/schools/${schoolID}?notice=logo-updated`,
      },
      path: `/admin/v1/schools/${schoolID}/logo`,
      method: "POST",
      fields: ["expected_updated_at", "reason", "file"],
      reason: "Official logo",
      version,
      file: { name: "logo", type: "", text: "png-bytes" },
    },
  );
});

test("rejected logos explain the reason and name a no-JavaScript notice", async () => {
  const outcomes = await Promise.all(
    [
      new AdminApiError(413, "logo_too_large"),
      new AdminApiError(415, "logo_unsupported_type"),
      new AdminApiError(422, "logo_invalid_image"),
      new AdminApiError(422, "logo_dimensions_exceeded"),
      new AdminApiError(429, "rate_limited"),
      new AdminApiError(503, "logo_storage_unavailable"),
    ].map((error) =>
      uploadSchoolLogoOperation(
        {
          id: schoolID,
          expected_updated_at: version,
          reason: "Official logo",
          file: new File(["x"], "logo.png"),
        },
        { api: recordingApi(() => error).api, ...mutation },
      ),
    ),
  );
  assert.deepEqual(outcomes, [
    {
      status: "error",
      message:
        "The file is larger than 5 MB. Export a smaller PNG or JPEG and try again.",
      notice: "logo-too-large",
    },
    {
      status: "error",
      message:
        "Upload a PNG or JPEG image. SVG, GIF, WebP, and animated images are not accepted.",
      notice: "logo-unsupported",
    },
    {
      status: "error",
      message:
        "The file could not be read as a complete PNG or JPEG image. Export it again and retry.",
      notice: "logo-invalid",
    },
    {
      status: "error",
      message:
        "The image is larger than 4096 × 4096 pixels or 16 megapixels. Resize it and try again.",
      notice: "logo-dimensions",
    },
    {
      status: "error",
      message: "Too many attempts. Wait up to 15 minutes, then try again.",
      notice: "rate-limited",
    },
    {
      status: "error",
      message: "Logo storage is unavailable right now. Try again later.",
    },
  ]);
});

test("only API-generated keys under the asset origin render as logos", () => {
  const base = "https://assets.example.test";
  const key = `school-logos/${schoolID}/${"a1".repeat(16)}.png`;
  assert.equal(approvedLogoURL(`${base}/${key}`, base), `${base}/${key}`);
  for (const unsafe of [
    `https://assets.example.test.evil.example/${key}`,
    `https://evil.example/${key}`,
    `javascript:alert(1)//${base}/${key}`,
    `${base}/school-logos/../${key}`,
    `${base}/${key}?download=1`,
    `${base}/${key.replace(".png", ".svg")}`,
    "",
  ]) {
    assert.equal(approvedLogoURL(unsafe, base), "", unsafe);
  }
  assert.equal(approvedLogoURL(`${base}/${key}`, undefined), "");
});

test("a school-admin grant resolves the exact email to its account", async () => {
  const input: CatalogCommandInput = {
    command: "school_grant.grant",
    id: schoolID,
    grant_id: "",
    user_id: "",
    user_email: "ada@example.test",
    expected_updated_at: "",
    staff_faculty: "",
    confirmed: true,
    reason: "Club advisor",
  };
  const users = [
    { id: grantID, email: "ada@example.test.other" },
    { id: userID, email: "Ada@example.test" },
  ];

  const found = recordingApi(() => ({ users }));
  assert.deepEqual(
    {
      result: await runCatalogCommandOperation(input, {
        api: found.api,
        ...mutation,
      }),
      calls: found.calls,
    },
    {
      result: {
        status: "success",
        redirectTo: `/schools/${schoolID}?notice=grant-added`,
      },
      calls: [
        {
          path: "/admin/v1/users?limit=25&q=ada%40example.test",
          method: undefined,
          body: undefined,
        },
        {
          path: `/admin/v1/schools/${schoolID}/admin-grants`,
          method: "POST",
          body: { reason: "Club advisor", user_id: userID },
        },
      ],
    },
  );

  const missing = recordingApi(() => ({ users: users.slice(0, 1) }));
  assert.deepEqual(
    await runCatalogCommandOperation(input, { api: missing.api, ...mutation }),
    {
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: { user_email: ["No account uses that email address."] },
    },
  );
});

const importedGame = {
  id: schoolID,
  name: "Rocket League",
  slug: "rocket-league",
  is_active: false,
  created_at: version,
  updated_at: version,
  deleted_at: null,
  igdb_id: 11198,
  last_synced_at: version,
  has_cover: true,
  user_submitted: false,
};

test("the game form only corrects a stored game", async () => {
  const fields = {
    name: "Rocket League",
    slug: "rocket-league",
    cover_url: "",
    is_active: "on",
    reason: "Fix the title",
  };
  const created = validateGameFormInput({
    ...fields,
    id: "",
    expected_updated_at: "",
  });
  const edited = validateGameFormInput({
    ...fields,
    id: schoolID,
    expected_updated_at: version,
  });
  assert.equal(created.valid, false);
  assert.ok(edited.valid);

  const { api, calls } = recordingApi(() => importedGame);
  const result = await saveGameOperation(edited.value, { api, ...mutation });
  assert.deepEqual(
    { result, calls },
    {
      result: {
        status: "success",
        redirectTo: `/games/${schoolID}?notice=saved`,
      },
      calls: [
        {
          path: `/admin/v1/games/${schoolID}`,
          method: "PATCH",
          body: {
            name: "Rocket League",
            slug: "rocket-league",
            cover_url: "",
            is_active: true,
            reason: "Fix the title",
            expected_updated_at: version,
          },
        },
      ],
    },
  );
});

test("IGDB failures during a refresh explain themselves and name a no-JavaScript notice", async () => {
  const outcomes = await Promise.all(
    [
      new AdminApiError(503, "igdb_not_configured"),
      new AdminApiError(503, "igdb_rate_limited"),
      new AdminApiError(502, "igdb_unavailable"),
    ].map((error) =>
      runCatalogCommandOperation(
        {
          command: "game.refresh",
          id: schoolID,
          grant_id: "",
          user_id: "",
          user_email: "",
          expected_updated_at: version,
          staff_faculty: "",
          confirmed: false,
          reason: "Cover changed",
        },
        { api: recordingApi(() => error).api, ...mutation },
      ),
    ),
  );
  assert.deepEqual(outcomes, [
    {
      status: "error",
      message:
        "IGDB is not configured for this environment. Set the IGDB credentials on the API.",
      notice: "igdb-not-configured",
    },
    {
      status: "error",
      message: "IGDB is limiting requests right now. Try again shortly.",
      notice: "igdb-rate-limited",
    },
    {
      status: "error",
      message: "IGDB could not be reached. Try again later.",
      notice: "igdb-unavailable",
    },
  ]);
});

test("a stored cover reaches the page as a data URL", async () => {
  const { api, calls } = recordingApi(({ path }) =>
    path.endsWith("/cover")
      ? { content_type: "image/jpeg", data: "/9j/4A==" }
      : path.includes("/audit")
        ? { audit_entries: [], next_cursor: "", previous_cursor: "" }
        : importedGame,
  );
  const detail = await getGameDetailOperation(
    { id: schoolID },
    { api, cookieHeader: "admin" },
  );
  assert.deepEqual(
    { coverImage: detail.coverImage, paths: calls.map((call) => call.path) },
    {
      coverImage: "data:image/jpeg;base64,/9j/4A==",
      paths: [
        `/admin/v1/games/${schoolID}`,
        `/admin/v1/games/${schoolID}/audit?limit=25`,
        `/admin/v1/games/${schoolID}/cover`,
      ],
    },
  );
});

test("only synced bundled logo files under the asset origin render as logos", () => {
  const base = "https://assets.example.test";
  const file = "100654-athletics-6d724cd04d41.png";
  const url = `${base}/bundled/school-logos/${file}`;
  assert.equal(approvedBundledLogoURL(url, base), url);
  for (const unsafe of [
    `https://other.example.test/bundled/school-logos/${file}`,
    `${base}/school-logos/${file}`,
    `${base}/bundled/school-logos/../${file}`,
    `${base}/bundled/school-logos/${file}?x=1`,
    `${base}/bundled/school-logos/100654-athletics-6d724cd04d41.gif`,
    `${base}/bundled/school-logos/`,
    "",
  ]) {
    assert.equal(approvedBundledLogoURL(unsafe, base), "", unsafe);
  }
  assert.equal(approvedBundledLogoURL(url, undefined), "");
});

test("a user page reads the reports, events, and teams the operator may read, and no others", async () => {
  const user = { id: userID, name: "Reported Player" };
  const audit = { audit_entries: [], next_cursor: "", previous_cursor: "" };
  const { api, calls } = recordingApi(({ path }) =>
    path.includes("/audit")
      ? audit
      : path.endsWith("after=second-page")
        ? { reports: ["older"], next_cursor: "", previous_cursor: "first" }
        : path.startsWith("/admin/v1/reports")
          ? { reports: ["newer"], next_cursor: "second-page" }
          : path.startsWith("/admin/v1/events")
            ? "their events"
            : path.startsWith("/admin/v1/teams")
              ? "their teams"
              : user,
  );

  const everything = await getUserDetailOperation(
    { id: userID },
    { api, cookieHeader: "admin" },
    { reports: true, events: true, teams: true },
  );
  const nothing = await getUserDetailOperation(
    { id: userID },
    { api, cookieHeader: "admin" },
    { reports: false, events: false, teams: false },
  );

  const userPaths = [
    `/admin/v1/users/${userID}`,
    `/admin/v1/users/${userID}/audit?limit=25`,
  ];
  assert.deepEqual(
    { everything, nothing, paths: calls.map((call) => call.path) },
    {
      everything: {
        user,
        audit,
        reports: ["newer", "older"],
        events: "their events",
        teams: "their teams",
      },
      nothing: {
        user,
        audit,
        reports: undefined,
        events: undefined,
        teams: undefined,
      },
      paths: [
        ...userPaths,
        `/admin/v1/reports?target_user=${userID}&limit=100`,
        `/admin/v1/events?limit=25&state=active&owner=${userID}`,
        `/admin/v1/teams?limit=25&state=active&owner=${userID}`,
        `/admin/v1/reports?target_user=${userID}&limit=100&after=second-page`,
        ...userPaths,
      ],
    },
  );
});

test("a missing user is reported as missing even when the report filter rejects the ID first", async () => {
  const missing = new AdminApiError(404, "admin_record_not_found");
  const gate: { open?: () => void } = {};
  const afterReports = new Promise<void>((resolve) => {
    gate.open = resolve;
  });
  const api = (async ({ path }: { path: string }) => {
    if (path.startsWith("/admin/v1/reports")) {
      gate.open?.();
      throw new AdminApiError(400, "invalid_report_filter");
    }
    if (path === "/admin/v1/users/abc") {
      await afterReports;
      throw missing;
    }
    return {
      data: { audit_entries: [], next_cursor: "", previous_cursor: "" },
      response: new Response(),
    };
  }) as ApiClient;

  await assert.rejects(
    getUserDetailOperation(
      { id: "abc" },
      { api, cookieHeader: "admin" },
      { reports: true, events: true, teams: true },
    ),
    (error) => error === missing,
  );
});

test("a record the API cannot find becomes the router's not-found result", async () => {
  const missing = new AdminApiError(404, "admin_unavailable");
  const { api } = recordingApi(() => missing);

  await assert.rejects(
    orNotFound(
      getGameDetailOperation({ id: "abc" }, { api, cookieHeader: "" }),
    ),
    isNotFound,
  );
  assert.deepEqual(catalogDetailInputSchema.parse({ id: "abc" }), {
    id: "abc",
  });

  const unavailable = new AdminApiError(503, "admin_unavailable");
  await assert.rejects(orNotFound(Promise.reject(unavailable)), unavailable);
});
