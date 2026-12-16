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
      "cgn/no-empty-conditional-spread": "error",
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
