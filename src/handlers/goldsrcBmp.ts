import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";
import Formats from "src/Formats.ts";
import { InitializationError } from "src/errors.ts";
import { changeExt } from "src/common/index.ts";
import {
  blobToCanvas,
  createCanvas,
  resizeCanvas,
  resolveSize,
  type CanvasBundle,
} from "src/common/canvas.ts";
import { encodeIndexedBmp } from "./goldsrcBmp/bmp.ts";
import { indexPixels } from "./goldsrcBmp/palette.ts";

// the game also keeps three smaller copies, each half the last: 16 -> 8 -> 4 -> 2
const SIZE_STEP = 16;
const MAX_SIZE = 512;

/** The closest size GoldSrc accepts: at most 512px, both sides multiples of 16. */
export function fitSize(width: number, height: number) {
  const scale = Math.min(1, MAX_SIZE / Math.max(width, height));
  const snap = (side: number) =>
    Math.max(SIZE_STEP, Math.round((side * scale) / SIZE_STEP) * SIZE_STEP);
  return { width: snap(width), height: snap(height) };
}

/**
 * PNG -> BMP texture for Half-Life and CS 1.6
 *
 *   PNG
 *    |  fitSize                       scale it to a size the game takes
 *    |  indexPixels       palette.ts  turn pixels into palette numbers
 *    |  encodeIndexedBmp  bmp.ts      write the file
 *    v
 *   BMP
 *
 * Scale first: scaling mixes new colors.
 */
class goldsrcBmpHandler implements FormatHandler {
  public readonly name = "goldsrcBmp";
  public supportedFormats = [
    Formats.PNG.builder("png").from(),
    Formats.GOLDSRC_BMP.builder("goldsrc-bmp").options({ width: true, height: true }).to(),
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
    if (!this.#bundle) throw new InitializationError("Handler not initialized.");
    const { canvas, canvasCtx } = this.#bundle;

    const outputFiles: FileData[] = [];
    for (const inputFile of inputFiles) {
      await blobToCanvas(this.#bundle, inputFile.bytes, inputFormat.mime);

      const wanted = resolveSize(canvas.width, canvas.height, ctx?.options);
      const size = fitSize(wanted.width, wanted.height);
      if (size.width !== wanted.width || size.height !== wanted.height)
        ctx?.log(
          `GoldSrc can't use a ${wanted.width}x${wanted.height} texture, resizing ${inputFile.name} to ${size.width}x${size.height}.`,
        );
      resizeCanvas(this.#bundle, size);

      const { data } = canvasCtx.getImageData(0, 0, size.width, size.height);
      const { palette, indices } = indexPixels(data);
      outputFiles.push({
        name: changeExt(inputFile.name, outputFormat.extension),
        bytes: encodeIndexedBmp(size.width, size.height, palette, indices),
      });
    }
    return outputFiles;
  }
}

export default goldsrcBmpHandler;
