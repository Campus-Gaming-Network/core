import assert from "node:assert/strict";
import { isNotFound } from "@tanstack/react-router";
import { test } from "vite-plus/test";
import { teamMembersInputSchema } from "../src/features/people-slice/contracts.js";
import { slugReadInput } from "../src/slug-input.js";

const validate = slugReadInput(teamMembersInputSchema);

for (const [name, slug] of [
  ["longer than any stored slug", "x".repeat(201)],
  ["that contains NUL", "owls\0"],
  ["that contains an encoded NUL", "owls%00"],
  ["that is blank", " "],
] as const) {
  test(`a page slug ${name} is a missing page`, () => {
    assert.throws(() => validate({ slug }), isNotFound);
  });
}

test("a bad value beside a valid slug is not reported as a missing page", () => {
  assert.throws(
    () => validate({ slug: "owls", limit: 0 }),
    (error) => !isNotFound(error),
  );
  assert.deepEqual(validate({ slug: " owls ", limit: 5 }), {
    slug: "owls",
    limit: 5,
  });
});
