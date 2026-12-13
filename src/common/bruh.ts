import { decode, encode } from "src/common/index.ts";

export function decodeBruh(bytes: Uint8Array): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
} {
  if (bytes.length < 8) {
    throw new RangeError("Invalid BRUH file: missing 8-byte dimension header.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  if (width === 0 || height === 0) {
    throw new RangeError(`Invalid BRUH dimensions: ${width}x${height}.`);
  }

  const hexBody = decode(bytes.subarray(8)).replace(/[\r\n]/g, "");
  const pixelCount = width * height;
  if (hexBody.length < pixelCount * 6) {
    throw new RangeError(
      `Invalid BRUH file: expected ${pixelCount * 6} hex characters, got ${hexBody.length}.`,
    );
  }

  const rgba = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const chunk = hexBody.slice(i * 6, i * 6 + 6);
    if (!/^[0-9a-fA-F]{6}$/.test(chunk)) {
      throw new SyntaxError(`Invalid BRUH pixel hex at index ${i}: "${chunk}".`);
    }
    const base = i * 4;
    rgba[base] = parseInt(chunk.slice(0, 2), 16);
    rgba[base + 1] = parseInt(chunk.slice(2, 4), 16);
    rgba[base + 2] = parseInt(chunk.slice(4, 6), 16);
    rgba[base + 3] = 255;
  }

  return { width, height, rgba };
}

export function encodeBruh(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new RangeError("Invalid RGBA buffer for BRUH encoding.");
  }

  const rows: string[] = [];
  for (let y = 0; y < height; y++) {
    let row = "";
    for (let x = 0; x < width; x++) {
      const base = (y * width + x) * 4;
      row +=
        rgba[base].toString(16).padStart(2, "0") +
        rgba[base + 1].toString(16).padStart(2, "0") +
        rgba[base + 2].toString(16).padStart(2, "0");
    }
    rows.push(row);
  }

  const body = encode(rows.join("\n"));
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  out.set(body, 8);
  return out;
}
