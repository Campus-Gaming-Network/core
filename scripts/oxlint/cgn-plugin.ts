import type { ESTree, Plugin, Rule } from "vite-plus/lint/plugins";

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

// Operands that need no parentheses on the left of &&.
const tightOperands = new Set([
  "Identifier",
  "MemberExpression",
  "CallExpression",
  "ChainExpression",
  "Literal",
  "ThisExpression",
  "UnaryExpression",
]);

function isEmptyObject(node: ESTree.Expression): boolean {
  return node.type === "ObjectExpression" && node.properties.length === 0;
}

const flippedEquality: Record<string, string> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
};

// `a !== b` reads better than `!(a === b)`, and binds tighter than &&.
function negated(
  test: ESTree.Expression,
  text: (node: ESTree.Node) => string,
): string | undefined {
  if (test.type !== "BinaryExpression") return undefined;
  const operator = flippedEquality[test.operator];
  if (!operator) return undefined;
  return `${text(test.left)} ${operator} ${text(test.right)}`;
}

const noEmptyConditionalSpread: Rule = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description: "Spread `cond && { a }` rather than `cond ? { a } : {}`.",
    },
  },
  create(context) {
    return {
      SpreadElement(node) {
        const spread = node.argument;
        if (spread.type !== "ConditionalExpression") return;
        const emptyWhenFalse = isEmptyObject(spread.alternate);
        if (!emptyWhenFalse && !isEmptyObject(spread.consequent)) return;
        context.report({
          node,
          message:
            'Spread `...(condition && { … })` instead of a conditional with an empty object (AGENTS.md, "TypeScript").',
          fix(fixer) {
            const source = context.sourceCode;
            const kept = emptyWhenFalse ? spread.consequent : spread.alternate;
            const test = source.getText(spread.test);
            const guarded = tightOperands.has(spread.test.type)
              ? test
              : `(${test})`;
            const condition = emptyWhenFalse
              ? guarded
              : (negated(spread.test, source.getText.bind(source)) ??
                `!${guarded}`);
            const keptText = source.getText(kept);
            const value =
              kept.type === "ObjectExpression" || tightOperands.has(kept.type)
                ? keptText
                : `(${keptText})`;
            return fixer.replaceText(spread, `${condition} && ${value}`);
          },
        });
      },
    };
  },
};

/** Repository conventions from AGENTS.md that a linter can check. */
const plugin: Plugin = {
  meta: { name: "cgn" },
  rules: {
    "typescript-only": typescriptOnly,
    "no-empty-conditional-spread": noEmptyConditionalSpread,
  },
};

export default plugin;
