import assert from "node:assert/strict";
import { createFileRoute } from "@tanstack/react-router";
import { createElement } from "react";
import { test } from "vite-plus/test";
import { HomeSchoolForm } from "../src/features/account-slice/home-school-form.js";
import { settingsNotices } from "../src/features/account-slice/presentation.js";
import { loadRoute } from "./route-test.js";

const current = {
  id: "school-1",
  name: "Home University",
  slug: "home-university",
  city: "Irvine",
  state: "CA",
  logo_url: "/school-logos/home-university.png",
};

async function renderSchoolCard(
  notice?: (typeof settingsNotices)[keyof typeof settingsNotices],
) {
  const route = createFileRoute("/settings/profile")({
    component: () =>
      createElement(HomeSchoolForm, {
        current,
        notice,
        query: "",
        schools: [],
        searchFailed: false,
      }),
  });
  const { render } = await loadRoute(route, "/settings/profile");
  return render();
}

test("the School card shows the school's logo, one Change control, and no submit until another school is chosen", async () => {
  const markup = await renderSchoolCard();

  assert.match(markup, /<img[^>]+src="\/school-logos\/home-university\.png"/);
  assert.equal(markup.match(/>Change</g)?.length, 1);
  assert.match(
    markup,
    /<div class="school-change__submit" hidden=""><button[^>]*type="submit"[^>]*>Change school<\/button><\/div>/,
  );
});

test("a school change's outcome is shown inside the School card the redirect scrolls to", async () => {
  const markup = await renderSchoolCard(settingsNotices["school-changed"]);

  const section = markup.slice(markup.indexOf('id="school"'));
  assert.ok(markup.includes('id="school"'));
  assert.match(section, /Your school was saved\./);
});

test("someone without a school is offered to add one", async () => {
  const route = createFileRoute("/settings/profile")({
    component: () =>
      createElement(HomeSchoolForm, {
        query: "",
        schools: [],
        searchFailed: false,
      }),
  });
  const { render } = await loadRoute(route, "/settings/profile");
  assert.match(render(), /<button[^>]*type="submit"[^>]*>Add school<\/button>/);
});
