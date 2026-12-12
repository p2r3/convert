import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import jxrDec, { type JXRModule } from "@discourse/jxr/codec/dec/jxr_dec.js";
import wasmUrl from "@discourse/jxr/codec/dec/jxr_dec.wasm?url";
import { changeExt } from "src/common/index.ts";
import { canvasToBlob, createCanvas, type CanvasBundle } from "src/common/canvas.ts";
import { InitializationError } from "src/errors.ts";

class jxrHandler implements FormatHandler {
  public readonly name = "jxr";
  public supportedFormats = [
    // hdr images get tone mapped down to 8 bits by the decoder
    Formats.JXR.builder("jxr").from(),
    Formats.PNG.builder("png").to(),
  ];
  public ready = false;

  #module?: JXRModule;
  #bundle?: CanvasBundle;

  async init() {
    this.#module = await jxrDec({ noInitialRun: true, locateFile: () => wasmUrl });
    this.#bundle = createCanvas();
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    _inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    if (!this.#module || !this.#bundle) throw new InitializationError("Handler not initialized.");
    const { canvas, canvasCtx } = this.#bundle;

    const outputFiles: FileData[] = [];
    for (const inputFile of inputFiles) {
      const image = this.#module.decode(inputFile.bytes);
      if (!image) throw new Error(`Failed to decode JXR image "${inputFile.name}".`);
      // the decoder can't read planar alpha and leaves it all 0, which would erase the image
      const { data } = image;
      let i = 3;
      while (i < data.length && data[i] === 0) i += 4;
      if (i >= data.length) for (i = 3; i < data.length; i += 4) data[i] = 255;
      canvas.width = image.width;
      canvas.height = image.height;
      canvasCtx.putImageData(image, 0, 0);
      outputFiles.push({
        name: changeExt(inputFile.name, outputFormat.extension),
        bytes: await canvasToBlob(this.#bundle, outputFormat.mime),
      });
    }
    return outputFiles;
  }
}

export default jxrHandler;
