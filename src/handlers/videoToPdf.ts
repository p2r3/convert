import { BufferSource, CanvasSink, Input, MP4, WEBM } from "mediabunny";
import { Image, PDFDocument } from "mupdf";
import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

function embedVideo(file: FileData, mime: string, thumbnail: Uint8Array) {
  const pdf = new PDFDocument();
  const image = new Image(thumbnail);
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
    const scale = Math.min(600 / image.getWidth(), 600 / image.getHeight());
    const width = image.getWidth() * scale;
    const height = image.getHeight() * scale;
    const poster = pdf.addStream(`${width} 0 0 ${height} 0 0 cm /Frame Do`, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, width, height],
      Resources: { XObject: { Frame: pdf.addImage(image) } },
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
    const buffer = pdf.saveToBuffer("compress");
    try {
      return new Uint8Array(buffer.asUint8Array());
    } finally {
      buffer.destroy();
    }
  } finally {
    image.destroy();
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
        if (!track || !(await track.canDecode())) throw new Error("No decodable video track");

        const frame = await new CanvasSink(track).getCanvas(await track.getFirstTimestamp());
        if (!frame) throw new Error("No video frames decoded");
        const { canvas } = frame;
        const thumbnail =
          "convertToBlob" in canvas
            ? await (await canvas.convertToBlob()).bytes()
            : Uint8Array.fromBase64(canvas.toDataURL().split(",")[1]);
        await ctx?.checkpoint();
        ctx?.progress(`Embedding ${file.name}`, i / inputFiles.length);
        outputFiles.push({
          name: changeExt(file.name, outputFormat.extension),
          bytes: embedVideo(file, inputFormat.mime, thumbnail),
        });
      } finally {
        input.dispose();
      }
    }
    return outputFiles;
  }
}
