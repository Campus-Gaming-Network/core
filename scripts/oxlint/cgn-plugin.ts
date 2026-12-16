import type { Plugin, Rule } from "vite-plus/lint/plugins";

const typescriptOnly: Rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Repository code is TypeScript, never .js, .mjs, or .cjs.",
    },
  },
  create(context) {
    return {
      Program(node) {
        if (!/\.[cm]?js$/.test(context.filename)) return;
        context.report({
          node,
          message:
            'Write this file as TypeScript (AGENTS.md, "TypeScript": do not add .js, .mjs, or .cjs files).',
        });
      },
    };
  },
};

/** Repository conventions from AGENTS.md that a linter can check. */
const plugin: Plugin = {
  meta: { name: "cgn" },
  rules: { "typescript-only": typescriptOnly },
};

export default plugin;
