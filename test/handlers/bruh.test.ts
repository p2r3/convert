import { expect, test } from "bun:test";
import Formats from "../../src/Formats.ts";
import bruhHandler, { decodeBruh, encodeBruh } from "../../src/handlers/bruh.ts";

test("bruhHandler metadata and initialization guard", async () => {
  const handler = new bruhHandler();
  expect(handler.name).toBe("bruh");
  expect(handler.supportedFormats.map((f) => f.internal)).toEqual(["png", "bruh"]);
  await expect(
    handler.doConvert([], Formats.PNG.builder("png").from(), Formats.BRUH.builder("bruh").to()),
  ).rejects.toThrow("Handler not initialized.");
});

test("encodeBruh and decodeBruh round-trip pixels with little-endian header and newline rows", () => {
  // 2x2 RGBA image: red, green / blue, white
  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128,
  ]);

  const encoded = encodeBruh(rgba, 2, 2);
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  expect(view.getUint32(0, true)).toBe(2);
  expect(view.getUint32(4, true)).toBe(2);
  expect(new TextDecoder().decode(encoded.subarray(8))).toBe("ff000000ff00\n0000ffffffff");

  const decoded = decodeBruh(encoded);
  expect(decoded.width).toBe(2);
  expect(decoded.height).toBe(2);
  expect(Array.from(decoded.rgba)).toEqual([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255,
  ]);
});

test("decodeBruh rejects malformed headers, truncated bodies, and invalid hex", () => {
  expect(() => decodeBruh(new Uint8Array([1, 2, 3]))).toThrow();
  const badDim = new Uint8Array(8);
  expect(() => decodeBruh(badDim)).toThrow();

  const truncated = new Uint8Array(8 + 6);
  const view = new DataView(truncated.buffer);
  view.setUint32(0, 2, true);
  view.setUint32(4, 1, true);
  truncated.set(new TextEncoder().encode("ffffff"), 8);
  expect(() => decodeBruh(truncated)).toThrow();

  const badHex = new Uint8Array(8 + 6);
  new DataView(badHex.buffer).setUint32(0, 1, true);
  new DataView(badHex.buffer).setUint32(4, 1, true);
  badHex.set(new TextEncoder().encode("zzzzzz"), 8);
  expect(() => decodeBruh(badHex)).toThrow();
});
