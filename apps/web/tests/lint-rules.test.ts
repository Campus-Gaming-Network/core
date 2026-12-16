import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import plugin from "../../../scripts/oxlint/cgn-plugin.ts";

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester();

tester.run("cgn/typescript-only", plugin.rules["typescript-only"], {
  valid: [{ code: "export const ready = true;", filename: "ready.ts" }],
  invalid: [
    { code: "export const ready = true;", filename: "ready.mjs", errors: 1 },
  ],
});

tester.run(
  "cgn/no-empty-conditional-spread",
  plugin.rules["no-empty-conditional-spread"],
  {
    valid: [
      { code: "const a = { ...(name && { name }) };", filename: "a.ts" },
      {
        code: "const a = { ...(wide ? { w: 2 } : { w: 1 }) };",
        filename: "a.ts",
      },
    ],
    invalid: [
      {
        code: "const a = { ...(a || b ? { name } : {}) };",
        filename: "a.ts",
        errors: 1,
        output: "const a = { ...((a || b) && { name }) };",
      },
      {
        code: "const a = { ...(origin === undefined ? {} : { origin }) };",
        filename: "a.ts",
        errors: 1,
        output: "const a = { ...(origin !== undefined && { origin }) };",
      },
    ],
  },
);
