import assert from "node:assert/strict";
import { createFileRoute } from "@tanstack/react-router";
import { createElement, type ReactNode } from "react";
import { test } from "vite-plus/test";
import { ViewerContext, type ViewerState } from "../src/components/viewer.js";
import { EventCard } from "../src/features/event-slice/event-card.js";
import { EventSummary } from "../src/features/event-slice/event-summary.js";
import { loadRoute } from "./route-test.js";
import { routeEvent } from "./route-fixtures.js";

// 02:00 UTC is 7:00 PM in Denver and 6:00 PM in Los Angeles the evening before.
const denverEvent = {
  ...routeEvent,
  visibility: "public" as const,
  timezone: "America/Denver",
};
const pacificViewer: ViewerState = {
  id: "user-1",
  publicId: "Ab3dEf5hJk",
  name: "Player One",
  timeZone: "America/Los_Angeles",
};

async function render(viewer: ViewerState, page: () => ReactNode) {
  const route = createFileRoute("/settings/profile")({
    component: () => createElement(ViewerContext, { value: viewer }, page()),
  });
  const { render: renderRoute } = await loadRoute(route, "/settings/profile");
  return renderRoute();
}

test("an event card shows a Mountain time event in a Pacific viewer's zone, labeled", async () => {
  const markup = await render(pacificViewer, () =>
    createElement(EventCard, { event: denverEvent }),
  );

  assert.match(markup, /6:00 PM PST/);
  assert.doesNotMatch(markup, /MST/);
});

test("the event page shows the viewer's zone and the time where the event is held", async () => {
  const markup = await render(pacificViewer, () =>
    createElement(EventSummary, {
      event: denverEvent,
      publicOrigin: "https://cgn.test",
      renderedAt: new Date("2037-02-01T12:00:00Z"),
      children: null,
    }),
  );

  const text = markup.replaceAll(/<[^>]*>/g, "");
  assert.match(text, /Feb 19, 6:00 PM – 9:00 PM PSTPacific Standard Time/);
  assert.match(text, /Local time at the event: Feb 19, 7:00 PM – 10:00 PM MST/);
});

test("a signed-out visitor sees each event in its own zone, labeled", async () => {
  const markup = await render(null, () =>
    createElement(EventCard, { event: denverEvent }),
  );

  assert.match(markup, /7:00 PM MST/);
});
