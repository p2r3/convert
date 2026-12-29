import {
  AlphaAction,
  initializeImageMagick,
  Magick,
  MagickColors,
  MagickFormat,
  MagickImageCollection,
  MagickReadSettings,
  MagickGeometry,
} from "@imagemagick/magick-wasm";

function toMagickFormat(name: string): MagickFormat {
  const format = Object.values(MagickFormat).find((format) => format === name);
  if (!format) throw new Error(`ImageMagick doesn't know the format "${name}".`);
  return format;
}

import mime from "mime";
import magickWasmUrl from "@imagemagick/magick-wasm/magick.wasm?url";
import normalizeMimeType from "../normalizeMimeType.ts";
import Formats, { Category, isCategory } from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";
import { changeExt } from "src/common/index.ts";
import { resolveSize } from "src/common/canvas.ts";
import type { FormatOptions } from "src/Settings.ts";

// modules that accept quality
const QUALITY_MODULES: string[] = ["JPEG", "JP2", "WEBP", "JXL", "HEIC"];
const RESIZE: FormatOptions = { width: true, height: true };

class ImageMagickHandler implements FormatHandler {
  public readonly name = "ImageMagick";
  public supportedFormats: FileFormat[] = [];
  public ready = false;
  public abortable = true;

  async init() {
    const wasmBytes = await fetch(magickWasmUrl).then((r) => r.bytes());

    await initializeImageMagick(wasmBytes);

    this.supportedFormats = [];
    Magick.supportedFormats.forEach((format) => {
      const formatName = format.format.toLowerCase();
      if (formatName === "apng") return;
      if (formatName === "svg") return;
      if (formatName === "ttf") return;
      if (formatName === "otf") return;
      if (formatName === "avi") return;
      let mimeType = format.mimeType || mime.getType(formatName);
      if (
        !mimeType ||
        mimeType.startsWith("text/") ||
        mimeType.startsWith("video/") ||
        mimeType === "application/json"
      )
        return;

      mimeType = normalizeMimeType(mimeType);

      // ImageMagick _really_ likes mislabeling formats
      let description = format.description;
      if (mimeType === "image/jpeg") description = Formats.JPEG.name;
      if (mimeType === "image/gif") description = Formats.GIF.name;
      if (mimeType === "image/webp") description = Formats.WEBP.name;
      if (formatName === "ico") description = "Microsoft Windows ICO";
      if (formatName === "mpo") description = "Multi-Picture Object";
      if (formatName === "vst") description = "Microsoft Visio Template";

      const mimeCategory = mimeType.split("/")[0];
      let category;
      if (isCategory(mimeCategory)) category = mimeCategory;
      else if (mimeType === "application/pdf") category = Category.DOCUMENT;
      else category = Category.IMAGE;
      this.supportedFormats.push({
        name: description,
        format: formatName === "jpg" ? "jpeg" : formatName,
        extension: formatName,
        mime: mimeType,
        from: mimeType === "application/pdf" ? false : format.supportsReading,
        to: format.supportsWriting,
        internal: format.format,
        category,
        lossless: ["png", "bmp", "tiff"].includes(formatName),
        options: !format.supportsWriting
          ? undefined
          : QUALITY_MODULES.includes(format.moduleFormat)
            ? { ...RESIZE, quality: true }
            : RESIZE,
      });
    });

    // ====== Manual fine-tuning ======

    const prioritize = ["png", "jpeg", "gif", "pdf"];
    prioritize.reverse();

    this.supportedFormats.sort((a, b) => {
      const priorityIndexA = prioritize.indexOf(a.format);
      const priorityIndexB = prioritize.indexOf(b.format);
      return priorityIndexB - priorityIndexA;
    });

    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const inputMagickFormat = toMagickFormat(inputFormat.internal);
    const outputMagickFormat = toMagickFormat(outputFormat.internal);
    const flattenAlpha =
      outputFormat.mime === "image/jpeg" ||
      outputMagickFormat === MagickFormat.Bmp2 ||
      outputMagickFormat === MagickFormat.Bmp3;

    const inputSettings = new MagickReadSettings();
    inputSettings.format = inputMagickFormat;

    const { width, height, quality } = ctx?.options ?? {};

    ctx?.log(`Initialising ImageMagick for ${inputFiles.length} files...`);

    const formatInfo = Magick.supportedFormats.find((f) => f.format === outputMagickFormat);
    const groups =
      formatInfo?.supportsMultipleFrames === false
        ? inputFiles.map((file) => [file])
        : [inputFiles];
    const outputFiles: FileData[] = [];
    let processedCount = 0;

    for (const group of groups) {
      await ctx?.checkpoint();
      const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
        MagickImageCollection.use((outputCollection) => {
          for (const inputFile of group) {
            const progressMsg = `Reading ${inputFile.name}...`;
            ctx?.progress(progressMsg, processedCount / inputFiles.length);
            ctx?.log(progressMsg);

            if (inputFormat.format === "rgb") {
              // Guess how big the Image should be
              inputSettings.width = Math.sqrt(inputFile.bytes.length / 3);
              inputSettings.height = inputSettings.width;
              ctx?.log(
                `Detected RAW RGB format. Guessed dimensions: ${inputSettings.width}x${inputSettings.height}`,
                "debug",
              );
            }
            MagickImageCollection.use((fileCollection) => {
              fileCollection.read(inputFile.bytes, inputSettings);
              ctx?.log(
                `Successfully read ${inputFile.name}. Found ${fileCollection.length} sub-images/frames.`,
                "debug",
              );

              let frameIndex = 0;
              while (fileCollection.length > 0) {
                const image = fileCollection.shift();
                if (!image) break;

                if (outputFormat.format === "ico" && (image.width > 256 || image.height > 256)) {
                  ctx?.log(
                    `Image ${inputFile.name} frame ${frameIndex} too large for ICO (${image.width}x${image.height}). Resizing to 256x256...`,
                    "warn",
                  );
                  const geometry = new MagickGeometry(256, 256);
                  image.resize(geometry);
                }

                if (width || height) {
                  const size = resolveSize(image.width, image.height, { width, height });
                  const geometry = new MagickGeometry(size.width, size.height);
                  geometry.ignoreAspectRatio = true;
                  image.resize(geometry);
                }
                if (quality) image.quality = quality;

                if (flattenAlpha && image.hasAlpha) {
                  image.backgroundColor = MagickColors.White;
                  image.alpha(AlphaAction.Remove);
                }

                outputCollection.push(image);
                frameIndex++;
              }
            });
            processedCount++;
          }

          const writingMsg = `Encoding output as ${outputFormat.extension}...`;
          ctx?.progress(writingMsg, (processedCount - 0.1) / inputFiles.length);
          ctx?.log(writingMsg);

          outputCollection.write(outputMagickFormat, (bytes) => {
            resolve(new Uint8Array(bytes));
          });
        });
      });

      const name = changeExt(group[0].name, outputFormat.extension);
      outputFiles.push({ bytes, name });
      ctx?.log(`Encoded ${name} (${bytes.length} bytes)`);
    }

    ctx?.progress("Conversion complete!", 1);
    return outputFiles;
  }
}

export default ImageMagickHandler;
