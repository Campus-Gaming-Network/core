import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  EventFacts,
  EventTypeTag,
} from "../src/features/event-slice/event-facts.js";

test("an event of type other shows no type tag", () => {
  assert.equal(
    renderToStaticMarkup(createElement(EventTypeTag, { type: "other" })),
    "",
  );
  assert.equal(
    renderToStaticMarkup(
      createElement(EventFacts, {
        event: { event_type: "other", audience: "open" },
      }),
    ),
    renderToStaticMarkup(
      createElement(EventFacts, {
        event: { event_type: undefined, audience: "open" },
      }),
    ),
  );
});

test("each event type has a color of its own, and the audience stays gray", () => {
  const types = [
    "game_night",
    "lan",
    "tournament",
    "watch_party",
    "tryout",
    "meeting",
    "workshop",
  ] as const;
  const classes = types.map(
    (type) =>
      renderToStaticMarkup(createElement(EventTypeTag, { type })).match(
        /^<span class="([^"]+)"/,
      )?.[1],
  );
  assert.ok(classes.every((name) => name?.startsWith("tag tag--tint-")));
  assert.equal(new Set(classes).size, types.length);
  assert.match(
    renderToStaticMarkup(
      createElement(EventFacts, {
        event: { event_type: undefined, audience: "members" },
      }),
    ),
    /^<span class="tag">/,
  );
});
