import { defineConfig } from "vite-plus";

export default defineConfig({
  lint: {
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      { name: "cgn", specifier: "./scripts/oxlint/cgn-plugin.ts" },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "typescript/no-explicit-any": "error",
      "cgn/typescript-only": "error",
    },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        // node:test runs each top-level test() and awaits its promise itself.
        files: ["apps/*/tests/**"],
        rules: { "typescript/no-floating-promises": "off" },
      },
    ],
  },
  test: {
    projects: ["apps/web", "apps/admin"],
  },
  // The pre-commit hook (.vite-hooks/pre-commit). Every staged file gets a
  // format check; an app's lint and typecheck run only when that app has
  // staged files, so a docs-only commit runs no app checks. CI stays the gate.
  staged: {
    "*": "vp fmt --check --no-error-on-unmatched-pattern",
    "apps/web/**": () => ["pnpm run lint:web", "pnpm run typecheck:web"],
    "apps/admin/**": () => ["pnpm run lint:admin", "pnpm run typecheck:admin"],
    "scripts/**": () => ["pnpm run lint:scripts", "pnpm run typecheck:scripts"],
    "apps/api/**/*.go": () => ["pnpm run fmt:check:api", "pnpm run vet:api"],
  },
  fmt: {
    ignorePatterns: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.output/**",
      "**/.vite/**",
      "**/.cache/**",
      "**/.vitepress/.temp/**",
      "**/bin/**",
      "**/tmp/**",
      "**/.pnpm-store/**",
      "**/build/**",
      "**/coverage/**",
      "**/dist/**",
      "**/out/**",
      "**/playwright-report*/**",
      "**/test-results/**",
      "**/routeTree.gen.ts",
      "**/public/school-logos/**",
      "apps/api/internal/schools/bundled_logos.json",
      "apps/api/internal/emaillayout/testdata/**",
    ],
    printWidth: 80,
    sortPackageJson: false,
  },
});
