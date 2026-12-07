// Writes the brand icons for the web app, the Admin Console, and the docs site
// from the Lean mark's geometry, and prints the mark's SVG paths for the
// BrandMark components in apps/web and apps/admin.
//
//   node scripts/generate_brand_icons.ts
//
// The geometry was measured from the "CGN Lean" brand showcase cover: two
// panels slanted 10° like the italic wordmark, each with a centred dot. Player
// 2 sits up and to the right of Player 1.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

type RGBA = readonly [number, number, number, number];
type Point = readonly [number, number];

const appsDir = join(import.meta.dirname, "..", "apps");
const webPublic = join(appsDir, "web", "public");
const adminPublic = join(appsDir, "admin", "public");
const docsImages = join(appsDir, "docs", "public", "img");

const ink: RGBA = [0x12, 0x14, 0x1c, 255];
const paper: RGBA = [0xf5, 0xf5, 0xf2, 255];
const blue: RGBA = [0x2b, 0x68, 0xff, 255];
const white: RGBA = [0xff, 0xff, 0xff, 255];

const slant = Math.tan((10 * Math.PI) / 180);
const panelWidth = 56;
const panelHeight = 90;
const cornerRadius = 7;
const dotRadius = 10;
const p2Offset: Point = [69, -24];
const markHeight = panelHeight - p2Offset[1];
const slantCenterY = markHeight / 2;
const p1Left = slantCenterY * slant;

type Panel = { left: number; top: number };
const p1: Panel = { left: p1Left, top: -p2Offset[1] };
const p2: Panel = { left: p1Left + p2Offset[0] + p2Offset[1] * slant, top: 0 };
const markWidth = Math.ceil(p2.left + panelWidth + slantCenterY * slant);

const skew = ([x, y]: Point): Point => [x - (y - slantCenterY) * slant, y];
const unskew = ([x, y]: Point): Point => [x + (y - slantCenterY) * slant, y];

function dotCenter(panel: Panel): Point {
  return skew([panel.left + panelWidth / 2, panel.top + panelHeight / 2]);
}

const fmt = (n: number): string => String(Math.round(n * 100) / 100);

// A rounded rectangle drawn with cubic corners, so it stays exact under the
// slant, which an SVG arc command cannot express.
function panelPath(panel: Panel): string {
  const k = 0.5523 * cornerRadius;
  const l = panel.left;
  const t = panel.top;
  const r = l + panelWidth;
  const b = t + panelHeight;
  const c = cornerRadius;
  const segments: Point[][] = [
    [[l + c, t]],
    [[r - c, t]],
    [
      [r - c + k, t],
      [r, t + c - k],
      [r, t + c],
    ],
    [[r, b - c]],
    [
      [r, b - c + k],
      [r - c + k, b],
      [r - c, b],
    ],
    [[l + c, b]],
    [
      [l + c - k, b],
      [l, b - c + k],
      [l, b - c],
    ],
    [[l, t + c]],
    [
      [l, t + c - k],
      [l + c - k, t],
      [l + c, t],
    ],
  ];
  return (
    segments
      .map((points, i) => {
        const coords = points.map((p) => skew(p).map(fmt).join(" ")).join(" ");
        if (i === 0) return `M${coords}`;
        return points.length === 1 ? `L${coords}` : `C${coords}`;
      })
      .join("") + "Z"
  );
}

function circlePath([cx, cy]: Point): string {
  const r = dotRadius;
  return `M${fmt(cx - r)} ${fmt(cy)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
}

function insidePanel(panel: Panel, point: Point): boolean {
  const [x, y] = unskew(point);
  const dx = Math.max(
    panel.left + cornerRadius - x,
    0,
    x - (panel.left + panelWidth - cornerRadius),
  );
  const dy = Math.max(
    panel.top + cornerRadius - y,
    0,
    y - (panel.top + panelHeight - cornerRadius),
  );
  if (
    x < panel.left ||
    x > panel.left + panelWidth ||
    y < panel.top ||
    y > panel.top + panelHeight
  )
    return false;
  return dx * dx + dy * dy <= cornerRadius * cornerRadius;
}

function insideCircle([cx, cy]: Point, [x, y]: Point): boolean {
  return (x - cx) ** 2 + (y - cy) ** 2 <= dotRadius ** 2;
}

type Icon = {
  size: number;
  tileRadius: number;
  markWidthShare: number;
};

// Takes a point in the mark's own units, before scaling into an icon.
function sampleMark(point: Point): RGBA | undefined {
  if (insidePanel(p2, point))
    return insideCircle(dotCenter(p2), point) ? white : blue;
  if (insidePanel(p1, point))
    return insideCircle(dotCenter(p1), point) ? ink : paper;
  return undefined;
}

function insideTile(icon: Icon, [x, y]: Point): boolean {
  const r = icon.tileRadius;
  const s = icon.size;
  const dx = Math.max(r - x, 0, x - (s - r));
  const dy = Math.max(r - y, 0, y - (s - r));
  return x >= 0 && y >= 0 && x <= s && y <= s && dx * dx + dy * dy <= r * r;
}

function rasterize(icon: Icon): Buffer {
  const { size } = icon;
  const scale = (size * icon.markWidthShare) / markWidth;
  const offsetX = (size - markWidth * scale) / 2;
  const offsetY = (size - markHeight * scale) / 2;
  const samples = 8;
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = px + (sx + 0.5) / samples;
          const y = py + (sy + 0.5) / samples;
          if (!insideTile(icon, [x, y])) continue;
          const color =
            sampleMark([(x - offsetX) / scale, (y - offsetY) / scale]) ?? ink;
          r += color[0];
          g += color[1];
          b += color[2];
          a += 255;
        }
      }
      const n = samples * samples;
      const covered = a / 255;
      const i = (py * size + px) * 4;
      if (covered > 0) {
        pixels[i] = Math.round(r / covered);
        pixels[i + 1] = Math.round(g / covered);
        pixels[i + 2] = Math.round(b / covered);
      }
      pixels[i + 3] = Math.round(a / n);
    }
  }
  return encodePNG(size, pixels);
}

// Below 32 px the vector's slant and dots blur, so 16 px is drawn by hand on
// the pixel grid: straight panels, Player 2 three pixels higher, 2×2 dots.
const hinted16 = [
  ".tTTTTTTTTTTTTt.",
  "tTTTTTTTTTTTTTTt",
  "TTTTTTTTTbBBBBbT",
  "TTTTTTTTTBBBBBBT",
  "TTTTTTTTTBBBBBBT",
  "TpPPPPpTTBBWWBBT",
  "TPPPPPPTTBBWWBBT",
  "TPPPPPPTTBBBBBBT",
  "TPPDDPPTTBBBBBBT",
  "TPPDDPPTTBBBBBBT",
  "TPPPPPPTTbBBBBbT",
  "TPPPPPPTTTTTTTTT",
  "TPPPPPPTTTTTTTTT",
  "TpPPPPpTTTTTTTTT",
  "tTTTTTTTTTTTTTTt",
  ".tTTTTTTTTTTTTt.",
];

function mix(a: RGBA, b: RGBA): RGBA {
  return [
    Math.round((a[0] + b[0]) / 2),
    Math.round((a[1] + b[1]) / 2),
    Math.round((a[2] + b[2]) / 2),
    255,
  ];
}

function hintedPixels(): Buffer {
  const palette: Record<string, RGBA> = {
    ".": [0, 0, 0, 0],
    t: [ink[0], ink[1], ink[2], 110],
    T: ink,
    P: paper,
    p: mix(paper, ink),
    D: ink,
    B: blue,
    b: mix(blue, ink),
    W: white,
  };
  const pixels = Buffer.alloc(16 * 16 * 4);
  hinted16.forEach((row, y) => {
    if (row.length !== 16)
      throw new Error(`hinted row ${y} is ${row.length} pixels wide`);
    [...row].forEach((ch, x) => pixels.set(palette[ch], (y * 16 + x) * 4));
  });
  return pixels;
}

function encodePNG(size: number, rgba: Buffer): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const hex = (c: RGBA): string =>
  `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

function faviconSVG(icon: Icon): string {
  const scale = (icon.size * icon.markWidthShare) / markWidth;
  const offsetX = (icon.size - markWidth * scale) / 2;
  const offsetY = (icon.size - markHeight * scale) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icon.size} ${icon.size}" width="${icon.size}" height="${icon.size}">`,
    `  <rect width="${icon.size}" height="${icon.size}" rx="${icon.tileRadius}" fill="${hex(ink)}"/>`,
    `  <g transform="translate(${fmt(offsetX)} ${fmt(offsetY)}) scale(${Math.round(scale * 10000) / 10000})">`,
    `    <path fill="${hex(paper)}" d="${panelPath(p1)}"/>`,
    `    <circle cx="${fmt(dotCenter(p1)[0])}" cy="${fmt(dotCenter(p1)[1])}" r="${dotRadius}" fill="${hex(ink)}"/>`,
    `    <path fill="${hex(blue)}" d="${panelPath(p2)}"/>`,
    `    <circle cx="${fmt(dotCenter(p2)[0])}" cy="${fmt(dotCenter(p2)[1])}" r="${dotRadius}" fill="${hex(white)}"/>`,
    `  </g>`,
    `</svg>`,
    ``,
  ].join("\n");
}

const tile = (size: number): Icon => ({
  size,
  tileRadius: (size * 14) / 64,
  markWidthShare: 0.72,
});

// The bare mark for the docs site's navigation bar, which has a light and a
// dark theme: Player 1 is ink on light and paper on dark.
function markSVG(player1: RGBA, player1Dot: RGBA): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${markWidth} ${markHeight}">`,
    `  <path fill="${hex(player1)}" d="${panelPath(p1)}"/>`,
    `  <circle cx="${fmt(dotCenter(p1)[0])}" cy="${fmt(dotCenter(p1)[1])}" r="${dotRadius}" fill="${hex(player1Dot)}"/>`,
    `  <path fill="${hex(blue)}" d="${panelPath(p2)}"/>`,
    `  <circle cx="${fmt(dotCenter(p2)[0])}" cy="${fmt(dotCenter(p2)[1])}" r="${dotRadius}" fill="${hex(white)}"/>`,
    `</svg>`,
    ``,
  ].join("\n");
}

for (const dir of [webPublic, adminPublic]) {
  writeFileSync(join(dir, "favicon.svg"), faviconSVG(tile(64)));
  writeFileSync(join(dir, "favicon-16.png"), encodePNG(16, hintedPixels()));
  writeFileSync(join(dir, "favicon-32.png"), rasterize(tile(32)));
}
writeFileSync(join(webPublic, "icon-192.png"), rasterize(tile(192)));
writeFileSync(join(webPublic, "icon-512.png"), rasterize(tile(512)));
// iOS rounds the corners itself and shows any transparency as black.
writeFileSync(
  join(webPublic, "apple-touch-icon.png"),
  rasterize({ size: 180, tileRadius: 0, markWidthShare: 0.62 }),
);
writeFileSync(join(docsImages, "favicon.svg"), faviconSVG(tile(64)));
writeFileSync(join(docsImages, "mark-light.svg"), markSVG(ink, white));
writeFileSync(join(docsImages, "mark-dark.svg"), markSVG(paper, ink));

console.log(`viewBox="0 0 ${markWidth} ${markHeight}"`);
console.log(`p1 path: ${panelPath(p1)}`);
console.log(`p1 dot:  ${circlePath(dotCenter(p1))}`);
console.log(`p2 path: ${panelPath(p2)}`);
console.log(
  `p2 dot:  cx=${fmt(dotCenter(p2)[0])} cy=${fmt(dotCenter(p2)[1])} r=${dotRadius}`,
);
