import { expect, test } from "bun:test";
import { Font, Glyph, Path, parse } from "opentype.js";
import { SVGPathData } from "svg-pathdata";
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
      new Glyph({ name: "g" + ch.codePointAt(0), unicode: ch.codePointAt(0), advanceWidth: 600, path }),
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
  const cmds = new SVGPathData(d).toAbs().commands as Array<{ x?: number; y?: number }>;
  const xs = cmds.filter((c) => c.x !== undefined).map((c) => c.x!);
  const ys = cmds.filter((c) => c.y !== undefined).map((c) => c.y!);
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
