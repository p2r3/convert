import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { compress, init } from "@bokuweb/zstd-wasm";
import { ownedBytes } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

const DEFAULT_LEVEL = 3;

class zstdHandler implements FormatHandler {
  public readonly name = "zstd";
  public supportedFormats = [
    Formats.TAR.builder("tar").from(),
    Formats.TAR_ZST.builder("zst").lossless().options({ compression: true }).to(),
  ];
  public ready = false;

  async init() {
    await init();
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const compression = ctx?.options?.compression;
    const level = compression === undefined ? DEFAULT_LEVEL : 1 + compression * 2;
    return inputFiles.map((file) => ({
      name: `${file.name}.zst`,
      bytes: ownedBytes(compress(file.bytes, level)),
    }));
  }
}

export default zstdHandler;
