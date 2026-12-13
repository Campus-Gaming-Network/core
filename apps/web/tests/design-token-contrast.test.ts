import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "vite-plus/test";
import { designTokens } from "../src/features/styleguide/tokens.js";

const currentDirectory = process.cwd();
const appRoot =
  basename(currentDirectory) === "web"
    ? currentDirectory
    : join(currentDirectory, "apps/web");

type Pair = { foreground: string; background: string; minimum: number };

const text = 4.5;
const nonText = 3;

// Each pair is a color the site draws on another. Text pairs need WCAG AA
// (1.4.3); control edges, focus rings, and underlines need 3:1 (1.4.11).
const pairs: Pair[] = [
  ...["--color-canvas", "--color-surface", "--color-subtle"].flatMap(
    (background) => [
      { foreground: "--color-text", background, minimum: text },
      { foreground: "--color-muted", background, minimum: text },
      { foreground: "--color-link", background, minimum: text },
      { foreground: "--color-border-strong", background, minimum: nonText },
      { foreground: "--color-focus", background, minimum: nonText },
    ],
  ),
  {
    foreground: "--color-danger",
    background: "--color-surface",
    minimum: text,
  },
  {
    foreground: "--color-control-border",
    background: "--color-surface",
    minimum: nonText,
  },
  {
    foreground: "--color-border-strong",
    background: "--color-tag",
    minimum: nonText,
  },
  {
    foreground: "--color-identity-text",
    background: "--color-primary",
    minimum: text,
  },
  {
    foreground: "--color-identity-text",
    background: "--color-primary-dark",
    minimum: text,
  },
  {
    foreground: "--color-identity-text",
    background: "--color-identity",
    minimum: text,
  },
  { foreground: "--color-tag-text", background: "--color-tag", minimum: text },
  { foreground: "--color-link", background: "--color-tag", minimum: text },
  { foreground: "--color-muted", background: "--color-tag", minimum: text },
  {
    foreground: "--color-success",
    background: "--color-success-soft",
    minimum: text,
  },
  {
    foreground: "--color-warning",
    background: "--color-warning-soft",
    minimum: text,
  },
  {
    foreground: "--color-danger-dark",
    background: "--color-danger-soft",
    minimum: text,
  },
  {
    foreground: "--color-mint-text",
    background: "--color-mint",
    minimum: text,
  },
  {
    foreground: "--color-mint-edge",
    background: "--color-surface",
    minimum: nonText,
  },
  {
    foreground: "--color-header-text",
    background: "--color-header",
    minimum: text,
  },
  {
    foreground: "--color-header-muted",
    background: "--color-header",
    minimum: text,
  },
  {
    foreground: "--color-header-accent",
    background: "--color-header",
    minimum: nonText,
  },
  {
    foreground: "--color-focus",
    background: "--color-header",
    minimum: nonText,
  },
  {
    foreground: "--color-footer-text",
    background: "--color-footer",
    minimum: text,
  },
  {
    foreground: "--color-identity-text",
    background: "--color-footer",
    minimum: text,
  },
  {
    foreground: "--color-focus",
    background: "--color-footer",
    minimum: nonText,
  },
];

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (a, b) => b - a,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

test("every token pair the site draws meets its WCAG contrast minimum", () => {
  const css = readFileSync(join(appRoot, "src/styles.css"), "utf8");
  const values = new Map(
    designTokens(css).map((token) => [token.name, token.value.toLowerCase()]),
  );
  const resolve = (name: string): string => {
    const value = values.get(name);
    assert.match(value ?? "", /^#[0-9a-f]{6}$/, `${name} is a six-digit hex`);
    return value ?? "";
  };

  const failures = pairs
    .map((pair) => ({
      ...pair,
      ratio:
        Math.floor(
          contrast(resolve(pair.foreground), resolve(pair.background)) * 100,
        ) / 100,
    }))
    .filter((pair) => pair.ratio < pair.minimum);

  assert.deepEqual(failures, []);
});
