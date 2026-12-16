import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vite-plus/test";
import { EventScheduleFields } from "../src/features/event-slice/event-schedule-fields.js";

function selectedZone(props: {
  mode: "create" | "edit";
  hostTimeZone?: string;
  event?: Parameters<typeof EventScheduleFields>[0]["event"];
}): string | undefined {
  const markup = renderToStaticMarkup(
    createElement(EventScheduleFields, {
      ...props,
      defaultTimeZone: "America/Los_Angeles",
      attempted: false,
      errors: () => undefined,
    }),
  );
  return /<option value="([^"]+)" selected="">/.exec(markup)?.[1];
}

test("a new event takes the host school's zone; an existing event keeps its own", () => {
  assert.deepEqual(
    [
      selectedZone({ mode: "create", hostTimeZone: "America/New_York" }),
      selectedZone({ mode: "create" }),
      selectedZone({
        mode: "edit",
        hostTimeZone: "America/New_York",
        event: {
          timezone: "America/Chicago",
          starts_at: "2030-01-01T18:00:00Z",
          ends_at: "2030-01-01T20:00:00Z",
        } as Parameters<typeof EventScheduleFields>[0]["event"],
      }),
    ],
    ["America/New_York", "America/Los_Angeles", "America/Chicago"],
  );
});
