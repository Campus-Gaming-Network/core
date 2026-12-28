import assert from "node:assert/strict";
import { createFileRoute } from "@tanstack/react-router";
import { createElement } from "react";
import { test } from "vite-plus/test";
import { SignupForm } from "../src/features/auth-flow-slice/auth-forms.js";
import { loadRoute } from "./route-test.js";

test("without JavaScript the no-school box can be sent with no school chosen", async () => {
  const route = createFileRoute("/signup")({
    component: () =>
      createElement(SignupForm, {
        schools: [],
        policies: { termsVersion: "terms-v1", privacyVersion: "privacy-v1" },
      }),
  });
  const { render } = await loadRoute(route, "/signup");
  const markup = render();

  // A required select would make the browser block the form.
  const select = /<select[^>]*name="home_school_id"[^>]*>/.exec(markup)?.[0];
  assert.ok(select);
  assert.doesNotMatch(select, /required/);
  assert.match(markup, /<input[^>]*type="checkbox"[^>]*name="no_home_school"/);
});
