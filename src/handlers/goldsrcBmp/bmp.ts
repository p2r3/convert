import type { Color } from "./palette.ts";

const FILE_HEADER_SIZE = 14;
const INFO_HEADER_SIZE = 40;

/**
 * Writes an uncompressed 8-bit BMP.
 *
 * file header | image info | palette       | pixels
 * 14 bytes    | 40 bytes   | 256 x 4 bytes | 1 byte each, bottom row first
 */
export function encodeIndexedBmp(
  width: number,
  height: number,
  palette: Color[],
  indices: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const pixelOffset = FILE_HEADER_SIZE + INFO_HEADER_SIZE + palette.length * 4;
  const stride = Math.ceil(width / 4) * 4; // rows are padded to 4 bytes
  const bytes = new Uint8Array(pixelOffset + stride * height);
  const view = new DataView(bytes.buffer);

  // file header
  bytes[0] = 0x42; // B
  bytes[1] = 0x4d; // M
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, pixelOffset, true);

  // info header
  view.setUint32(14, INFO_HEADER_SIZE, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true); // planes
  view.setUint16(28, 8, true); // bits per pixel
  view.setUint32(34, stride * height, true);
  view.setUint32(46, palette.length, true);

  // palette, in BGR order with an unused fourth byte
  palette.forEach(([r, g, b], i) => {
    bytes.set([b, g, r, 0], FILE_HEADER_SIZE + INFO_HEADER_SIZE + i * 4);
  });

  // pixels, bottom row first
  for (let y = 0; y < height; y++) {
    const row = indices.subarray(y * width, (y + 1) * width);
    bytes.set(row, pixelOffset + (height - 1 - y) * stride);
  }
  return bytes;
}
