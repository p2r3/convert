import { createTar, parseTar } from "nanotar";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, encode, ownedBytes } from "src/common/index.ts";
import { filePath, splitPath } from "src/common/path.ts";
import { readZip, writeZip } from "src/common/zip.ts";

// nanotar gets paths wrong if they use extended headers or the ustar prefix
function unpackTar(bytes: Uint8Array) {
  const files = parseTar(bytes.slice());
  let offset = 0;
  for (const { size = 0, attrs = {} } of files) {
    const extended = Object.keys(attrs).length > 6;
    if (extended || bytes[offset + 345]) throw new Error("Unsupported tar");
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files.toSorted((a, b) => (a.name < b.name ? -1 : 1));
}

class tarHandler implements FormatHandler {
  public readonly name = "tar";
  public supportedFormats = [
    Formats.TAR.builder("tar").fromTo(),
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
  ): Promise<FileData[]> {
    if (inputFormat.internal === outputFormat.internal) return inputFiles;

    if (outputFormat.internal === "zip") {
      return Promise.all(
        inputFiles.map(async (file) => {
          const entries = unpackTar(file.bytes).flatMap(({ name, data }) =>
            data?.length ? [{ ...splitPath(name), bytes: new Uint8Array(data) }] : [],
          );
          return { name: changeExt(file.name, "zip"), bytes: await writeZip(entries) };
        }),
      );
    }

    return Promise.all(
      inputFiles.map(async (file) => {
        const files = (await readZip(file.bytes)).map((entry) => ({
          name: filePath(entry),
          data: entry.bytes,
        }));
        // nanotar silently cuts off longer paths, sevenZip can handle them
        if (files.some((entry) => encode(entry.name).length > 100))
          throw new Error("Path is too long");
        return { name: changeExt(file.name, "tar"), bytes: ownedBytes(createTar(files)) };
      }),
    );
  }
}

export default tarHandler;
