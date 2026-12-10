import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt } from "src/common/index.ts";
import { compressGzip, decompressGzip, isGzip } from "src/common/gzip.ts";

class svgzHandler implements FormatHandler {
  public readonly name = "svgz";
  public supportedFormats = [
    Formats.SVG.builder("svg").lossless().fromTo(),
    Formats.SVGZ.builder("svgz").lossless().fromTo(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    return Promise.all(
      inputFiles.map(async (file) => {
        const svg = isGzip(file.bytes) ? await decompressGzip(file.bytes) : file.bytes;
        return {
          name: changeExt(file.name, outputFormat.extension),
          bytes: outputFormat.internal === "svgz" ? await compressGzip(svg) : svg,
        };
      }),
    );
  }
}

export default svgzHandler;
