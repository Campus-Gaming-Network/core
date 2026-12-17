import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { shortName } from "../src/components/short-name.js";

test("a person is greeted by their first name, past a leading title", () => {
  assert.deepEqual(
    [
      "Dr. Ruth Okafor",
      "prof Ana Diaz",
      " Marcus  Lee ",
      "Dr.",
      "Drew Park",
      "",
    ].map(shortName),
    ["Ruth", "Ana", "Marcus", "Dr.", "Drew", ""],
  );
});
