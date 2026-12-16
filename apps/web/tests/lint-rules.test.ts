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
