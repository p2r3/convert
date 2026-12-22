import { expect, test } from "bun:test";
import { encodeIndexedBmp } from "../../src/handlers/goldsrcBmp/bmp.ts";
import { groupColors, indexPixels } from "../../src/handlers/goldsrcBmp/palette.ts";
import { fitSize } from "../../src/handlers/goldsrcBmp/size.ts";

test("fitSize snaps to multiples of 16 and keeps within 512", () => {
  expect(fitSize(64, 128)).toEqual({ width: 64, height: 128 });
  expect(fitSize(100, 60)).toEqual({ width: 96, height: 64 });
  expect(fitSize(1, 1)).toEqual({ width: 16, height: 16 });
  expect(fitSize(1920, 1080)).toEqual({ width: 512, height: 288 });
  expect(fitSize(5000, 10)).toEqual({ width: 512, height: 16 });
});

test("transparent pixels use the last index, and opaque blue is kept apart from it", () => {
  const { palette, indices } = indexPixels(
    // opaque red, see-through red, just too transparent, just opaque enough, opaque blue
    new Uint8ClampedArray([
      255, 0, 0, 255, 255, 0, 0, 0, 9, 9, 9, 127, 9, 9, 9, 128, 0, 0, 255, 255,
    ]),
  );
  expect(palette).toHaveLength(256);
  expect(palette[255]).toEqual([0, 0, 255]);
  expect(Array.from(indices)).toEqual([0, 255, 255, 1, 2]);
  expect(palette.slice(0, 3)).toEqual([
    [255, 0, 0],
    [9, 9, 9],
    [0, 0, 254],
  ]);
});

test("255 colors are kept exactly", () => {
  const rgba = new Uint8ClampedArray(255 * 4);
  for (let i = 0; i < 255; i++) rgba.set([i, 255 - i, i ^ 85, 255], i * 4);
  const { palette, indices } = indexPixels(rgba);
  indices.forEach((index, i) => expect(palette[index]).toEqual([i, 255 - i, i ^ 85]));
});

test("more colors are reduced without straying far or touching the last index", () => {
  const rgba = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) rgba.set([x * 4, y * 4, 128, 255], (y * 64 + x) * 4);
  const { palette, indices } = indexPixels(rgba);
  expect(new Set(indices).size).toBe(255);
  expect(indices).not.toContain(255);
  indices.forEach((index, i) => {
    for (let c = 0; c < 3; c++)
      expect(Math.abs(palette[index][c] - rgba[i * 4 + c])).toBeLessThanOrEqual(16);
  });
});

test("groupColors keeps every color exactly once", () => {
  const colors = Array.from({ length: 1000 }, (_, i) => ({
    color: [i % 256, (i * 7) % 256, (i * 31) % 256] as [number, number, number],
    count: i === 0 ? 1_000_000 : 1,
  }));
  const groups = groupColors(colors, 255);
  expect(groups).toHaveLength(255);
  expect(groups.every((group) => group.length > 0)).toBe(true);
  expect(new Set(groups.flat()).size).toBe(1000);
});

test("encodeIndexedBmp writes an 8-bit BMP, bottom row first", () => {
  const { palette } = indexPixels(new Uint8ClampedArray([1, 2, 3, 255]));
  const bmp = encodeIndexedBmp(3, 2, palette, new Uint8Array([10, 11, 12, 20, 21, 22]));
  const view = new DataView(bmp.buffer);
  expect(new TextDecoder().decode(bmp.subarray(0, 2))).toBe("BM");
  expect(view.getUint32(2, true)).toBe(bmp.length);
  expect(view.getUint32(10, true)).toBe(1078);
  expect([view.getInt32(18, true), view.getInt32(22, true)]).toEqual([3, 2]);
  expect(view.getUint16(28, true)).toBe(8);
  expect(view.getUint32(30, true)).toBe(0);
  expect(Array.from(bmp.subarray(54, 58))).toEqual([3, 2, 1, 0]);
  expect(Array.from(bmp.subarray(1074, 1078))).toEqual([255, 0, 0, 0]);
  expect(Array.from(bmp.subarray(1078))).toEqual([20, 21, 22, 0, 10, 11, 12, 0]);
});
