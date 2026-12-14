import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { InitializationError } from "src/errors.ts";
import {
  blobToCanvas,
  canvasToBlob,
  createCanvas,
  resizeCanvas,
  resolveSize,
  type CanvasBundle,
} from "src/common/canvas.ts";
import { changeExt, decode, encode } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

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

class bruhHandler implements FormatHandler {
  public readonly name = "bruh";
  public supportedFormats = [
    Formats.PNG.builder("png").lossless().fromTo(),
    Formats.BRUH.builder("bruh").lossless().options({ width: true, height: true }).fromTo(),
  ];
  public ready = false;

  #bundle?: CanvasBundle;

  async init() {
    this.#bundle = createCanvas();
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (!this.ready || !this.#bundle) {
      throw new InitializationError("Handler not initialized.");
    }

    const inputIsBruh = inputFormat.mime === Formats.BRUH.mime;
    const outputIsBruh = outputFormat.mime === Formats.BRUH.mime;
    if (
      inputIsBruh === outputIsBruh ||
      (inputFormat.mime !== Formats.PNG.mime && !inputIsBruh) ||
      (outputFormat.mime !== Formats.PNG.mime && !outputIsBruh)
    ) {
      throw new TypeError(
        `Unsupported conversion path: ${inputFormat.internal} -> ${outputFormat.internal}`,
      );
    }

    const { canvas, canvasCtx } = this.#bundle;
    const options = ctx?.options ?? {};
    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      let bytes: Uint8Array<ArrayBuffer>;
      if (inputIsBruh) {
        const { width, height, rgba } = decodeBruh(inputFile.bytes);
        canvas.width = width;
        canvas.height = height;
        canvasCtx.putImageData(new ImageData(rgba, width, height), 0, 0);
        bytes = await canvasToBlob(this.#bundle, outputFormat.mime);
      } else {
        await blobToCanvas(this.#bundle, inputFile.bytes, inputFormat.mime);
        resizeCanvas(this.#bundle, resolveSize(canvas.width, canvas.height, options));
        const pixels = canvasCtx.getImageData(0, 0, canvas.width, canvas.height);
        bytes = encodeBruh(pixels.data, pixels.width, pixels.height);
      }

      const name = changeExt(inputFile.name, outputFormat.extension);
      outputFiles.push({ bytes, name });
    }

    return outputFiles;
  }
}

export default bruhHandler;
