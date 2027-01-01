import { BufferSource, CanvasSink, Input, MP4, WEBM, type InputVideoTrack } from "mediabunny";
import { Image, PDFDocument } from "mupdf";
import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

/** Returns a JPEG of a frame near the start, or undefined if the browser can't decode the video. */
async function renderPoster(track: InputVideoTrack) {
  if (!(await track.canDecode())) return undefined;
  // Videos often fade in from black, so skip up to a second.
  const start = await track.getFirstTimestamp();
  const end = await track.computeDuration();
  const frame = await new CanvasSink(track).getCanvas(Math.min(start + 1, (start + end) / 2));
  if (!frame) return undefined;
  const { canvas } = frame;
  return "convertToBlob" in canvas
    ? await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 })).bytes()
    : Uint8Array.fromBase64(canvas.toDataURL("image/jpeg", 0.9).split(",")[1]);
}

function embedVideo(
  file: FileData,
  mime: string,
  videoWidth: number,
  videoHeight: number,
  thumbnail?: Uint8Array,
) {
  const pdf = new PDFDocument();
  const image = thumbnail && new Image(thumbnail);
  try {
    const now = new Date();
    const asset = pdf.addEmbeddedFile(file.name, mime, file.bytes, now, now);
    const configuration = pdf.addObject({
      Type: "RichMediaConfiguration",
      Subtype: "Video",
      Instances: [{ Type: "RichMediaInstance", Subtype: "Video", Asset: asset }],
    });
    const content = pdf.addObject({
      Assets: { Names: [pdf.newString(file.name), asset] },
      Configurations: [configuration],
    });

    // Draw the poster on the page too, for readers that ignore RichMedia annotations.
    const scale = 600 / Math.max(videoWidth, videoHeight);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    const drawPoster = image
      ? `${width} 0 0 ${height} 0 0 cm /Frame Do`
      : `0 g 0 0 ${width} ${height} re f`;
    const poster = pdf.addStream(drawPoster, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, width, height],
      Resources: image ? { XObject: { Frame: pdf.addImage(image) } } : {},
    });
    const annotation = pdf.addObject({
      Type: "Annot",
      Subtype: "RichMedia",
      Rect: [0, 0, width, height],
      AP: { N: poster },
      RichMediaContent: content,
      RichMediaSettings: {
        Activation: {
          Condition: "XA",
          Configuration: configuration,
          Presentation: { Style: "Embedded" },
        },
        Deactivation: { Condition: "PI" },
      },
    });
    const page = pdf.addPage(
      [0, 0, width, height],
      0,
      { XObject: { Poster: poster } },
      "/Poster Do",
    );
    page.put("Annots", [annotation]);
    pdf.insertPage(-1, page);
    pdf
      .getTrailer()
      .get("Root")
      .put("Extensions", { ADBE: { BaseVersion: "1.7", ExtensionLevel: 3 } });
    // Don't compress, deflating the video is slow and runs out of memory on large files.
    const buffer = pdf.saveToBuffer("");
    try {
      return new Uint8Array(buffer.asUint8Array());
    } finally {
      buffer.destroy();
    }
  } finally {
    image?.destroy();
    pdf.destroy();
  }
}

export default class videoToPdfHandler implements FormatHandler {
  public readonly name = "videoToPdf";
  public supportedFormats = [
    Formats.MP4.builder("mp4").from(),
    Formats.WEBM.builder("webm").from(),
    Formats.PDF.builder("pdf").to(),
  ];
  public ready = false;
  public abortable = true;

  async init() {
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const outputFiles: FileData[] = [];
    for (const [i, file] of inputFiles.entries()) {
      await ctx?.checkpoint();
      const input = new Input({ formats: [MP4, WEBM], source: new BufferSource(file.bytes) });
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error("No video track");
        const width = await track.getDisplayWidth();
        const height = await track.getDisplayHeight();

        const thumbnail = await renderPoster(track);
        if (!thumbnail)
          ctx?.log(`Can't decode ${file.name}, embedding it without a preview`, "warn");
        await ctx?.checkpoint();
        ctx?.progress(`Embedding ${file.name}`, i / inputFiles.length);
        outputFiles.push({
          name: changeExt(file.name, outputFormat.extension),
          bytes: embedVideo(file, inputFormat.mime, width, height, thumbnail),
        });
      } finally {
        input.dispose();
      }
    }
    return outputFiles;
  }
}
