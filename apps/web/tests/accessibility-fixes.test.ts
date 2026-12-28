import assert from "node:assert/strict";
import { createFileRoute } from "@tanstack/react-router";
import { createElement, type ReactNode } from "react";
import { test } from "vite-plus/test";
import { FilterForm, SortSelect } from "../src/components/filter-toolbar.js";
import { validateUpdateProfileInput } from "../src/features/account-slice/contracts.js";
import { EventCard } from "../src/features/event-slice/event-card.js";
import { ProfileGamesEditor } from "../src/features/profile-games/profile-games-editor.js";
import { loadRoute } from "./route-test.js";
import { routeEvent } from "./route-fixtures.js";

async function render(href: string, page: () => ReactNode) {
  const route = createFileRoute("/settings/profile")({ component: page });
  const { render: renderRoute } = await loadRoute(
    route,
    "/settings/profile",
    href,
  );
  return renderRoute();
}

function attribute(markup: string, element: RegExp, name: string) {
  const tag = element.exec(markup)?.[0] ?? "";
  return new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
}

test("an event row's link is named by the event title and described by its time and host", async () => {
  const markup = await render("/settings/profile", () =>
    createElement(EventCard, { event: routeEvent }),
  );

  const link = /<a [^>]*class="list-item directory-row"[^>]*>/;
  const nameID = attribute(markup, link, "aria-labelledby");
  const describedIDs = attribute(markup, link, "aria-describedby")?.split(" ");
  assert.ok(nameID && describedIDs);
  assert.match(
    markup,
    new RegExp(`<strong[^>]*id="${nameID}"[^>]*>Private campus night</strong>`),
  );
  assert.deepEqual(
    describedIDs.map(
      (id) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(markup)?.[1],
    ),
    ["6:00 PM PST", "Example University · Online"],
  );
});

test("the game pickers' listboxes are not tab stops, and each Game not listed field names its list", async () => {
  const markup = await render("/settings/profile", () =>
    createElement(ProfileGamesEditor, {
      page: {
        status: "ready",
        suggestions: [],
        lists: { favorite: [], like: [], want_to_play: [] },
      },
    }),
  );

  const listboxes = markup.match(/<ul[^>]*role="listbox"[^>]*>/g) ?? [];
  assert.equal(listboxes.length, 3);
  for (const listbox of listboxes) assert.match(listbox, /tabindex="-1"/);
  const otherGameLabels = [
    ...markup
      .replaceAll("<!-- -->", "")
      .matchAll(
        /<span>Game not listed\?(?:<span class="visually-hidden">([^<]*)<\/span>)?<\/span>/g,
      ),
  ].map((match) => match[1]?.trim());
  assert.deepEqual(otherGameLabels, [
    "Add it to Favorite games",
    "Add it to Games I like",
    "Add it to Want to play",
  ]);
});

test("Sort is a menu of links that keep the other filters, not a select that reloads on change", async () => {
  const markup = await render("/settings/profile", () =>
    createElement(FilterForm, {
      action: "/events",
      formKey: "events",
      children: createElement(SortSelect, {
        options: [
          { label: "Soonest first" },
          { value: "recent", label: "Recently added" },
        ],
        search: { format: "online", sort: "recent" },
        to: "/events",
        value: "recent",
      }),
    }),
  );

  assert.doesNotMatch(markup, /<select/);
  assert.match(markup, /<input type="hidden" name="sort" value="recent"\/>/);
  const links = [
    ...markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)</g),
  ].map(([, href, label]) => ({ href: href.replaceAll("&amp;", "&"), label }));
  assert.deepEqual(links, [
    { href: "/events?format=online", label: "Soonest first" },
    { href: "/events?format=online&sort=recent", label: "Recently added" },
  ]);
});

test("a social link label with no URL gets one error, not two", () => {
  const result = validateUpdateProfileInput({
    name: "Player One",
    bio: "",
    timezone: "America/Los_Angeles",
    social_links: [{ label: "Twitch", url: "" }],
  });

  assert.ok(!result.valid);
  assert.deepEqual(result.fieldErrors.social_url_0, [
    "Social link URL is required.",
  ]);
});
