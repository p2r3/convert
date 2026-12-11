import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { compressGzip, decompressGzip } from "src/common/gzip.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

class gzipHandler implements FormatHandler {
  public readonly name = "gzip";
  public supportedFormats = [
    Formats.TAR.builder("tar").lossless().fromTo(),
    Formats.TAR_GZ.builder("gz").lossless().options({ compression: true }).fromTo(),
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
    if (inputFormat.internal === outputFormat.internal) return inputFiles;

    return Promise.all(
      inputFiles.map(async ({ name, bytes }) =>
        outputFormat.internal === "gz"
          ? { name: `${name}.gz`, bytes: await compressGzip(bytes, ctx?.options.compression) }
          : {
              // a.tar.gz, a.tgz and a.gz all become a.tar
              name: name.replace(/(\.tar)?\.t?gz$|\.tar$/i, "") + ".tar",
              bytes: await decompressGzip(bytes),
            },
      ),
    );
  }
}

export default gzipHandler;
