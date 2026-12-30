import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt } from "src/common/index.ts";

export default class lrcHandler implements FormatHandler {
  public readonly name = "lrc";
  public supportedFormats = [
    Formats.LRC.builder("lrc").from(),
    Formats.TEXT.builder("txt").lossless().to(),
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
    return inputFiles.map((file) => ({
      ...file,
      name: changeExt(file.name, outputFormat.extension),
    }));
  }
}
