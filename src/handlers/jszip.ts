import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats, { Category, SpecialFormats } from "src/Formats.ts";
import { stripExt } from "src/common/index.ts";
import { extractedParent } from "src/common/path.ts";
import { readZip, writeZip } from "src/common/zip.ts";
import type { ConvertContext } from "src/ui/ProgressStore.js";

/**
 * The only handler that extracts files to, or packs files from, SpecialFormats.ANY.
 * Other archive handlers convert their format to and from ZIP.
 */
class jszipHandler implements FormatHandler {
  public readonly name = "jszip";
  public supportedFormats = [
    Formats.ZIP.builder("zip").options({ compression: true }).fromTo(),
    SpecialFormats.ANY.builder("ANY").lossless().fromTo(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (outputFormat.internal === "ANY") {
      const outputFiles: FileData[] = [];
      for (const file of inputFiles) {
        outputFiles.push(
          ...(await readZip(file.bytes, extractedParent(file, inputFiles.length > 1))),
        );
      }
      return outputFiles;
    }

    // Prevent just zipping another archive file and calling that conversion.
    if (
      outputFormat.internal !== "zip" ||
      [inputFormat.category].flat().includes(Category.ARCHIVE)
    ) {
      throw new TypeError(
        `jszipHandler cannot convert from ${inputFormat.mime} to ${outputFormat.mime}`,
      );
    }

    const bytes = await writeZip(inputFiles, ctx?.options.compression, (fraction) =>
      ctx?.progress("Creating ZIP archive...", fraction),
    );
    const baseName = inputFiles.length === 1 ? stripExt(inputFiles[0].name) : "archive";
    return [{ name: `${baseName}.${outputFormat.extension}`, bytes }];
  }
}

export default jszipHandler;
