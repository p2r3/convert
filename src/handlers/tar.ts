import { createTar, parseTar } from "nanotar";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats, { Category, SpecialFormats } from "src/Formats.ts";
import { encode, ownedBytes, stripExt } from "src/common/index.ts";
import { extractedParent, filePath, splitPath } from "src/common/path.ts";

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
  ): Promise<FileData[]> {
    if (outputFormat.internal === "ANY") {
      return inputFiles.flatMap((file) => {
        const parent = extractedParent(file, inputFiles.length > 1);
        return unpackTar(file.bytes).flatMap(({ name, data }) =>
          data ? [{ ...splitPath(name, parent), bytes: new Uint8Array(data) }] : [],
        );
      });
    }

    if ([inputFormat.category].flat().includes(Category.ARCHIVE)) {
      throw new TypeError("tarHandler does not repack archives");
    }

    const files = inputFiles.map((file) => ({ name: filePath(file), data: file.bytes }));
    // nanotar silently cuts off longer paths, sevenZip can handle them
    if (files.some((file) => encode(file.name).length > 100)) throw new Error("Path is too long");

    const baseName = inputFiles.length === 1 ? stripExt(inputFiles[0].name) : "archive";
    return [{ name: `${baseName}.tar`, bytes: ownedBytes(createTar(files)) }];
  }
}

export default tarHandler;
