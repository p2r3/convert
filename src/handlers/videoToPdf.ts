import { jsPDF } from "jspdf";
import { BufferSource, CanvasSink, Input, MP4, WEBM } from "mediabunny";
import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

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

        const duration = await track.getDurationFromMetadata();
        const sink = new CanvasSink(track, { poolSize: 1 });
        let pdf: jsPDF | undefined;
        let page = 0;
        for await (const { canvas, timestamp } of sink.canvases()) {
          await ctx?.checkpoint();
          const { width, height } = canvas;
          const format: [number, number] = [width, height];
          const orientation = width >= height ? "landscape" : "portrait";
          if (pdf) pdf.addPage(format, orientation);
          else pdf = new jsPDF({ format, orientation, unit: "pt", compress: true });

          const image =
            "convertToBlob" in canvas ? await (await canvas.convertToBlob()).bytes() : canvas;
          // Give each frame its own alias so jsPDF doesn't reuse similar images.
          page++;
          pdf.addImage(image, "PNG", 0, 0, width, height, `frame-${page}`, "FAST");
          ctx?.progress(
            `Rendering page ${page} of ${file.name}`,
            (i + (duration ? Math.min(timestamp / duration, 1) : 0)) / inputFiles.length,
          );
        }
        if (!pdf) throw new Error("No video frames decoded");
        outputFiles.push({
          name: changeExt(file.name, outputFormat.extension),
          bytes: new Uint8Array(pdf.output("arraybuffer")),
        });
      } finally {
        input.dispose();
      }
    }
    return outputFiles;
  }
}
