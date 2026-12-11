import JSZip from "jszip";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats, { Category, SpecialFormats } from "src/Formats.ts";
import { ownedBytes, stripExt } from "src/common/index.ts";
import { extractedParent, filePath, joinPath, splitPath } from "src/common/path.ts";
import type { ConvertContext } from "src/ui/ProgressStore.js";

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
        const parent = extractedParent(file, inputFiles.length > 1);
        const zip = await JSZip.loadAsync(file.bytes);
        for (const path of Object.keys(zip.files).toSorted()) {
          const bytes = ownedBytes(await zip.files[path].async("uint8array"));
          if (!bytes.length) continue; // folders and empty files
          outputFiles.push({ ...splitPath(path, parent), bytes });
        }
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

    const zip = new JSZip();
    for (const file of inputFiles) {
      const { name, path } = splitPath(filePath(file));
      zip.file(joinPath(path, name), file.bytes);
    }

    const level = ctx?.options.compression;
    const bytes = ownedBytes(
      await zip.generateAsync(
        {
          type: "uint8array",
          compression: level === 0 ? "STORE" : "DEFLATE",
          compressionOptions: level ? { level } : undefined,
        },
        ({ percent }) => ctx?.progress("Creating ZIP archive...", percent / 100),
      ),
    );

    const baseName = inputFiles.length === 1 ? stripExt(inputFiles[0].name) : "archive";
    return [{ name: `${baseName}.${outputFormat.extension}`, bytes }];
  }
}

export default jszipHandler;
