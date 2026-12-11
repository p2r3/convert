import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats, { Category } from "src/Formats.ts";
import SevenZip from "built/7z/7zz.js";
import sevenZipWasmUrl from "built/7z/7zz.wasm?url";
import mime from "mime";
import normalizeMimeType from "src/normalizeMimeType.ts";
import type { ConvertContext } from "src/ui/ProgressStore.js";
import { changeExt } from "src/common/index.ts";

// formats where -mx changes anything; tar and wim only store
const COMPRESSED_FORMATS = ["7z", "zip", "gzip", "bzip2", "xz"];

const defaultSevenZipOptions = {
  locateFile: () => sevenZipWasmUrl,
};

class sevenZipHandler implements FormatHandler {
  public readonly name = "sevenZip";
  public supportedFormats: FileFormat[] = [];
  public ready = false;

  #tarCompressedFormats: string[] = [];

  async init() {
    this.supportedFormats = [];
    this.#tarCompressedFormats = [];

    let text = "";
    const sevenZip = await SevenZip({
      ...defaultSevenZipOptions,
      print(str: string) {
        text += str + "\n";
      },
    });

    sevenZip.callMain(["i"]);

    // no codecs for now
    const formatsText = text.match(/\n\n\nFormats:\n(.*?)\n\n/s);
    if (!formatsText) throw new Error("7zz output did not have any formats");
    const formatLines = formatsText[1].split("\n");

    // this will totally break in future 7z versions but its the only way
    for (const formatLine of formatLines) {
      // 7zz i gives more than 1 extension, but i dont think we will
      // need those as they are mostly aliases and thats renamehandler's job.
      // also we cant faithfully parse more than 1 extension because there is no
      // way to know where extensions stop and weird signature stuff begins
      const [flags, name, extension, ...extra] = formatLine.trim().split(/ +/);

      if (name === "Hash") continue;
      if (["PE", "ELF", "MachO", "COFF", "TE", "UEFIf"].includes(name)) continue;
      let mimeType = normalizeMimeType(mime.getType(extension) || `application/${extension}`);
      if (extension === "exe") mimeType = Formats.EXE.mime;
      let displayName = `${name} archive`;
      let format = extension;

      if (extra.includes("(.tar)")) {
        // compressed formats will be only tar for now
        this.#tarCompressedFormats.push(name);
        displayName = `${name} compressed tar archive`;
        format = `tar.${extension}`;
      }

      this.supportedFormats.push({
        name: displayName,
        format,
        extension,
        mime: mimeType,
        from: true,
        to: flags.includes("C"),
        internal: name,
        category: Category.ARCHIVE,
        lossless: false, // archive metadata is too complicated
        options:
          flags.includes("C") && COMPRESSED_FORMATS.includes(name)
            ? { compression: true }
            : undefined,
      });
    }

    // push zip and tar up the list
    const priority = ["tar", "zip"];
    const prioritized = [];
    for (const format of priority) {
      prioritized.push(this.supportedFormats.find((f) => f.internal === format)!);
    }
    this.supportedFormats = [
      ...prioritized,
      ...this.supportedFormats.filter((f) => !priority.includes(f.internal)),
    ];

    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const outputFiles: FileData[] = [];
    const level = ctx?.options.compression;
    const levelArgs = level === undefined ? [] : [`-mx${level}`];

    if (inputFormat.internal === "brarchive") {
      throw new Error(`sevenZipHandler cannot convert from ${inputFormat.mime}`);
    }

    const createSevenZip = async () => {
      return await SevenZip({
        ...defaultSevenZipOptions,
        print(str: string) {
          ctx?.log(str, "debug");
        },
      });
    };

    if (
      !this.supportedFormats.some(
        (format) => format.to && format.internal === outputFormat.internal,
      )
    ) {
      throw new TypeError(`sevenZipHandler cannot convert to ${outputFormat.mime}`);
    }

    ctx?.log(`Initialising SevenZip for ${inputFormat.name} -> ${outputFormat.name}...`);

    // handle compressed tars
    if (
      this.#tarCompressedFormats.includes(inputFormat.internal) ||
      this.#tarCompressedFormats.includes(outputFormat.internal)
    ) {
      if (outputFormat.internal === "tar") {
        let i = 0;
        for (const inputFile of inputFiles) {
          ctx?.progress(`Extracting ${inputFile.name}...`, i / inputFiles.length);
          ctx?.log(`Extracting ${inputFile.name}...`);
          const sevenZip = await createSevenZip();

          sevenZip.FS.writeFile(inputFile.name, inputFile.bytes);
          sevenZip.callMain(["x", inputFile.name, "-odata"]);

          const entries: unknown = sevenZip.FS.readdir("data");
          const extracted = (Array.isArray(entries) ? entries : []).find(
            (entry): entry is string =>
              typeof entry === "string" &&
              !sevenZip.FS.isDir(sevenZip.FS.stat(`data/${entry}`, false).mode),
          );
          if (!extracted) throw new Error(`7z didn't extract anything from ${inputFile.name}.`);
          const bytes = sevenZip.FS.readFile(`data/${extracted}`);
          const name = /\.tar$/i.test(extracted) ? extracted : `${extracted}.tar`;
          outputFiles.push({ bytes, name });
          i++;
        }
      } else if (inputFormat.internal === "tar") {
        let i = 0;
        for (const inputFile of inputFiles) {
          ctx?.progress(`Compressing ${inputFile.name}...`, i / inputFiles.length);
          ctx?.log(`Compressing ${inputFile.name}...`);
          const sevenZip = await createSevenZip();
          sevenZip.FS.writeFile(inputFile.name, inputFile.bytes);

          const name = inputFile.name + `.${outputFormat.extension}`;
          sevenZip.callMain(["a", name, inputFile.name, ...levelArgs]);

          const bytes = sevenZip.FS.readFile(name);
          outputFiles.push({ bytes, name });
          i++;
        }
      } else {
        throw new TypeError(
          `sevenZipHandler cannot convert from ${inputFormat.mime} to ${outputFormat.mime}`,
        );
      }
    } else if (
      this.supportedFormats.some(
        (format) => format.from && format.internal === inputFormat.internal,
      )
    ) {
      // Archive-to-archive conversion
      let i = 0;
      for (const inputFile of inputFiles) {
        ctx?.progress(`Processing archive ${inputFile.name}...`, i / inputFiles.length);
        ctx?.log(`Processing archive ${inputFile.name}...`);
        const sevenZip = await createSevenZip();

        sevenZip.FS.writeFile(inputFile.name, inputFile.bytes);
        ctx?.log(`Extracting ${inputFile.name} to temporary directory...`, "debug");
        sevenZip.callMain(["x", inputFile.name, `-odata`]);

        const name = changeExt(inputFile.name, outputFormat.extension);
        sevenZip.FS.chdir("data"); // we need to preserve the structure of the input archive

        ctx?.log(`Re-archiving contents as ${outputFormat.internal}...`, "debug");
        sevenZip.callMain(["a", "../" + name, ...levelArgs]);
        sevenZip.FS.chdir("..");

        const bytes = sevenZip.FS.readFile(name);

        outputFiles.push({ bytes, name });
        i++;
      }
    } else {
      throw new TypeError(`sevenZipHandler cannot convert from ${inputFormat.mime}`);
    }

    ctx?.progress("Complete!", 1);
    ctx?.log(`SevenZip successfully processed ${inputFiles.length} files.`);
    return outputFiles;
  }
}

export default sevenZipHandler;
