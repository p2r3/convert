import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { LZHDecoder } from "./lzh/decoder.ts";
import { LZHEncoder, type LHAFileInput } from "./lzh/encoder.ts";
import Formats from "src/Formats.ts";
import { InitializationError } from "src/errors.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";
import { changeExt } from "src/common/index.ts";
import { filePath, splitPath } from "src/common/path.ts";
import { readZip, writeZip } from "src/common/zip.ts";

/**
 * LZH/LHA Archive Handler
 * Handles LZH (Lempel-Ziv-Huffman) and LHA archive formats
 *
 * Supports:
 * - Converting LZH/LHA archives to ZIP and back
 * - Multiple compression methods (lh0, lh1, lh4, lh5, lh6, lh7)
 */
export default class lzhHandler implements FormatHandler {
  public readonly name = "lzh";
  public supportedFormats = [
    Formats.LZH.builder("lzh").lossless().fromTo(),
    Formats.ZIP.builder("zip").lossless().fromTo(),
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
    if (!this.ready) {
      throw new InitializationError("Handler not initialized.");
    }

    if (inputFormat.internal === outputFormat.internal) return inputFiles;

    if (inputFormat.internal === "lzh" && outputFormat.internal === "zip") {
      const outputFiles: FileData[] = [];
      for (const inputFile of inputFiles) {
        const entries: FileData[] = [];
        const decoder = new LZHDecoder(inputFile.bytes);
        for (const file of decoder.extractAll((message) =>
          ctx?.log(`${inputFile.name}: ${message}`, "warn"),
        )) {
          // Skip directory and empty entries
          if (file.method === "-lhd-" || file.filename.endsWith("/") || !file.data.length) continue;
          entries.push({ ...splitPath(file.filename), bytes: file.data });
        }
        outputFiles.push({
          name: changeExt(inputFile.name, "zip"),
          bytes: await writeZip(entries),
        });
      }
      return outputFiles;
    }

    if (inputFormat.internal === "zip" && outputFormat.internal === "lzh") {
      const outputFiles: FileData[] = [];
      for (const inputFile of inputFiles) {
        const filesToArchive: LHAFileInput[] = (await readZip(inputFile.bytes)).map((file) => ({
          filename: filePath(file),
          data: file.bytes,
          timestamp: new Date(),
        }));
        const lzhData = new LZHEncoder().create(filesToArchive);
        outputFiles.push({
          name: changeExt(inputFile.name, outputFormat.extension),
          bytes: lzhData,
        });
      }
      return outputFiles;
    }

    throw new TypeError(`Unsupported conversion: ${inputFormat.format} to ${outputFormat.format}`);
  }
}
