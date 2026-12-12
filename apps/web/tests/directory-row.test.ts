import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DirectoryRow } from "../src/components/directory-row.js";
import { StatusLabel } from "../src/components/status-label.js";

// The text of the span with the given class, its nested spans included,
// with each separate piece of text joined by " / ".
function textOf(markup: string, className: string): string {
  const start = markup.indexOf(`<span class="${className}">`);
  assert.notEqual(start, -1, `${className} is rendered`);
  let depth = 0;
  let end = start;
  for (const tag of markup.slice(start).matchAll(/<\/?span\b[^>]*>/g)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) {
      end = start + (tag.index ?? 0);
      break;
    }
  }
  return markup
    .slice(start, end)
    .replaceAll(/<[^>]+>/g, "|")
    .split("|")
    .filter(Boolean)
    .join(" / ");
}

test("a directory row puts status badges beside the name and counts on the tag line", () => {
  const markup = renderToStaticMarkup(
    createElement(DirectoryRow, {
      counts: "24 of 32 going",
      detail: "7:00 – 10:00 PM",
      identity: "DEC 11",
      meta: ["State University", undefined, "Student Union 204"],
      name: "Friday fighters night",
      status: createElement(StatusLabel, { status: "full", children: "Full" }),
      tags: ["Game night", "Game night", "Host campus only"],
    }),
  );

  assert.deepEqual(
    {
      title: textOf(markup, "directory-row__title"),
      tags: textOf(markup, "directory-row__tags"),
      meta: markup.match(/directory-row__meta">([^<]*)/)?.[1],
      badge: markup.match(/class="(tag tag--[a-z]+)">Full/)?.[1],
    },
    {
      title: "Friday fighters night / Full",
      tags: "Game night / Host campus only / 24 of 32 going",
      meta: "State University · Student Union 204",
      badge: "tag tag--strong",
    },
  );
});
