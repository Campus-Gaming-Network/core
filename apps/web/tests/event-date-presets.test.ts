import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  eventDateFilterLabel,
  eventDatePresets,
  localToday,
} from "../src/features/event-slice/event-date-presets.js";

test("date presets count from today, with the weekend running Friday to Sunday", () => {
  assert.deepEqual(eventDatePresets("2026-11-04"), [
    { label: "This weekend", from: "2026-11-06", to: "2026-11-08" },
    { label: "Next 7 days", from: "2026-11-04", to: "2026-11-10" },
    { label: "Next 30 days", from: "2026-11-04", to: "2026-12-03" },
  ]);
});

test("the weekend preset starts today once the weekend has begun", () => {
  assert.deepEqual(
    ["2026-11-06", "2026-11-28", "2026-11-08"].map(
      (today) => eventDatePresets(today)[0],
    ),
    [
      { label: "This weekend", from: "2026-11-06", to: "2026-11-08" },
      { label: "This weekend", from: "2026-11-28", to: "2026-11-29" },
      { label: "This weekend", from: "2026-11-08", to: "2026-11-08" },
    ],
  );
});

test("the date filter names its shortcut, or the range it was given", () => {
  const label = (from?: string, to?: string) =>
    eventDateFilterLabel({ from, to }, "2026-11-04");
  assert.deepEqual(
    [
      label(),
      label("2026-11-06", "2026-11-08"),
      label("2026-11-06", "2026-11-09"),
      label("2026-11-06", "2026-11-06"),
      label("2026-12-30", "2027-01-02"),
      label("2026-11-06"),
      label(undefined, "2026-11-09"),
    ],
    [
      undefined,
      "This weekend",
      "Nov 6 – Nov 9",
      "Nov 6",
      "Dec 30 – Jan 2, 2027",
      "From Nov 6",
      "Until Nov 9",
    ],
  );
});

test("today is the viewer's calendar day, falling back to Pacific time", () => {
  const lateEvening = new Date("2026-11-03T05:30:00Z");
  assert.deepEqual(
    [
      localToday(lateEvening, "America/Los_Angeles"),
      localToday(lateEvening, "America/New_York"),
      localToday(lateEvening, "Not/A_Zone"),
    ],
    ["2026-11-02", "2026-11-03", "2026-11-02"],
  );
});
