import { expect, test } from "bun:test";
import { Font, Glyph, Path, parse } from "opentype.js";
import { SVGPathData } from "svg-pathdata";
import { decompress } from "woff2-encoder";
import Formats from "../../src/Formats.ts";
import fontHandler from "../../src/handlers/font.ts";

const DEMO_TEXT = [
  "The quick brown fox jumps over the lazy dog.",
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz",
  "0123456789 !@#$%^&*() -=_+[]{};':\",./<>?\\|`~",
];

// Every glyph is a 500 x 700 box, so the output proves the input font was used (no default font has this shape).
function makeTestFont(): Uint8Array {
  const chars = new Set<string>(DEMO_TEXT.join(""));
  const glyphs = [new Glyph({ name: ".notdef", advanceWidth: 600, path: new Path() })];
  for (const ch of chars) {
    const path = new Path();
    path.moveTo(0, 0);
    path.lineTo(500, 0);
    path.lineTo(500, 700);
    path.lineTo(0, 700);
    path.close();
    glyphs.push(
      new Glyph({
        name: "g" + ch.codePointAt(0),
        unicode: ch.codePointAt(0),
        advanceWidth: 600,
        path,
      }),
    );
  }
  const font = new Font({
    familyName: "TestBoxes",
    styleName: "Regular",
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  });
  return new Uint8Array(font.toArrayBuffer());
}

test("TTF to SVG draws the demo text as outlines of the input font", async () => {
  const handler = new fontHandler();
  await handler.init();
  const [svg] = await handler.doConvert(
    [{ name: "t.ttf", bytes: makeTestFont() }],
    Formats.TTF.builder("ttf").from(),
    Formats.SVG.builder("svg").to(),
  );
  const text = new TextDecoder().decode(svg.bytes);
  expect(text).not.toContain("<text");
  const paths = text.match(/<path /g) ?? [];
  expect(paths.length).toBe(3);

  // first path: first glyph "T" sits at x 32..48 (500 units at 32px), y 9.6..32 (700 units, baseline 32)
  const d = /<path d="([^"]+)"/.exec(text)![1];
  const cmds = new SVGPathData(d).toAbs().commands;
  const xs = cmds.flatMap((c) => ("x" in c ? [c.x] : []));
  const ys = cmds.flatMap((c) => ("y" in c ? [c.y] : []));
  const firstGlyphXs = xs.slice(0, 4);
  const firstGlyphYs = ys.slice(0, 4);
  expect(Math.min(...firstGlyphXs)).toBeCloseTo(32, 3);
  expect(Math.max(...firstGlyphXs)).toBeCloseTo(48, 3);
  expect(Math.min(...firstGlyphYs)).toBeCloseTo(9.6, 3);
  expect(Math.max(...firstGlyphYs)).toBeCloseTo(32, 3);
});

test("SVG output still round-trips to a font", async () => {
  const handler = new fontHandler();
  await handler.init();
  const [svg] = await handler.doConvert(
    [{ name: "t.ttf", bytes: makeTestFont() }],
    Formats.TTF.builder("ttf").from(),
    Formats.SVG.builder("svg").to(),
  );
  const [otf] = await handler.doConvert(
    [svg],
    Formats.SVG.builder("svg").from(),
    Formats.OTF.builder("otf").to(),
  );
  const font = parse(otf.bytes.slice().buffer);
  expect(font.charToGlyphIndex("T")).toBeGreaterThan(0);
});

/** Reads the tables of a TTF or OTF file. */
function readTables(font: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = new Map<string, Uint8Array>();
  for (let i = 0; i < view.getUint16(4); i++) {
    const entry = 12 + i * 16;
    const tag = new TextDecoder().decode(font.subarray(entry, entry + 4));
    const offset = view.getUint32(entry + 8);
    tables.set(tag, font.slice(offset, offset + view.getUint32(entry + 12)));
  }
  return tables;
}

/** Returns the font with the given tables added, or replaced if it already has them. */
function withTables(font: Uint8Array, extra: Record<string, number[]>): Uint8Array {
  const tables = readTables(font);
  for (const [tag, words] of Object.entries(extra))
    tables.set(tag, new Uint8Array(words.flatMap((word) => [word >> 8, word & 0xff])));

  const sorted = [...tables].toSorted(([a], [b]) => (a < b ? -1 : 1));
  let offset = 12 + sorted.length * 16;
  const size = sorted.reduce((sum, [, data]) => sum + Math.ceil(data.length / 4) * 4, offset);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(font.subarray(0, 4));
  view.setUint16(4, sorted.length);
  for (const [i, [tag, data]] of sorted.entries()) {
    const entry = 12 + i * 16;
    out.set(new TextEncoder().encode(tag), entry);
    view.setUint32(entry + 8, offset);
    view.setUint32(entry + 12, data.length);
    out.set(data, offset);
    offset += Math.ceil(data.length / 4) * 4;
  }
  return out;
}

const tag = (text: string) => [0, 2].map((i) => (text.charCodeAt(i) << 8) | text.charCodeAt(i + 1));

// One pair: glyph 1 followed by glyph 2 moves 100 units closer
const KERN = [0, 1, 0, 20, 1, 1, 6, 0, 0, 1, 2, 0x10000 - 100];

// A substitution behind an extension lookup (type 7), which opentype.js can read but not write
// oxfmt-ignore
const GSUB_EXTENSION = [
  1, 0, 10, 30, 44, // header: offsets of the three lists
  1, ...tag("DFLT"), 8, 4, 0, 0, 0xffff, 1, 0, // scripts
  1, ...tag("liga"), 8, 0, 1, 0, // features
  1, 4, 7, 0, 1, 8, 1, 1, 0, 8, 1, 6, 1, 1, 1, 1, // lookups
];

async function toWoff2(bytes: Uint8Array, internal: "ttf" | "otf"): Promise<Uint8Array> {
  const handler = new fontHandler();
  await handler.init();
  const [woff2] = await handler.doConvert(
    [{ name: `t.${internal}`, bytes: new Uint8Array(bytes) }],
    handler.supportedFormats.find((f) => f.from && f.internal === internal),
    Formats.WOFF2.builder("woff2").to(),
  );
  expect(woff2.name).toBe("t.woff2");
  return decompress(woff2.bytes);
}

test("OTF to WOFF2 keeps the kerning", async () => {
  const input = withTables(makeTestFont(), { kern: KERN });
  const output = await toWoff2(input, "otf");
  expect(readTables(output).get("kern")).toEqual(readTables(input).get("kern")!);
  const font = parse(output.slice().buffer);
  expect(font.getKerningValue(font.glyphs.get(1), font.glyphs.get(2))).toBe(-100);
});

test("OTF to WOFF2 works for fonts with extension lookups", async () => {
  const input = withTables(makeTestFont(), { GSUB: GSUB_EXTENSION });
  const output = await toWoff2(input, "otf");
  expect(readTables(output).get("GSUB")).toEqual(readTables(input).get("GSUB")!);
});

test("TTF to WOFF2 keeps every table of a real font", async () => {
  const path = require.resolve("pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf");
  const input = await Bun.file(path).bytes();
  const output = await toWoff2(input, "ttf");
  // still TrueType outlines, not converted to CFF
  expect(output.subarray(0, 4)).toEqual(input.subarray(0, 4));
  // signatures don't survive compression, so WOFF2 drops them
  const tags = [...readTables(input).keys()].filter((name) => name !== "DSIG");
  expect([...readTables(output).keys()].toSorted()).toEqual(tags.toSorted());
});
