import "./polyfills.ts";
import * as comlink from "comlink";
import {
  sameFormat,
  stripHandler,
  type ConvertPathNode,
  type FileData,
  type FormatHandler,
  type HandlerDefinition,
} from "./FormatHandler";
import { SpecialFormats } from "./Formats";
import { createPortProgressStore, createRemoteContext } from "./ui/ProgressStore";
import { getHandler } from "./handlers/index.js";
import { sanitizeOptions } from "./Settings";

if (!("window" in globalThis)) {
  Object.defineProperty(globalThis, "window", {
    value: globalThis,
    writable: true,
    configurable: true,
  });
}

export interface ConvertResult {
  /** Missing if the handler turned out not to support the requested step. */
  files?: FileData[];
  /**
   * What the handler really supports, if that's not what its definition said.
   * Has no formats if it failed to initialize.
   */
  updatedDef?: HandlerDefinition;
}

export class Converter {
  public name: string;

  public constructor(name: string, baseUrl: string) {
    this.name = name;
    globalThis.baseUrl = baseUrl;
  }

  public async doConvert(
    handlerDef: HandlerDefinition,
    path: [ConvertPathNode, ConvertPathNode],
    inputFiles: FileData[],
    { currentStep, totalSteps }: { currentStep: number; totalSteps: number },
    port: MessagePort,
  ): Promise<ConvertResult> {
    const controller = new AbortController();
    port.addEventListener("message", ({ data }) => {
      if (data === "abort") controller.abort();
    });
    port.start();

    const ctx = createRemoteContext(
      createPortProgressStore(port),
      handlerDef.name,
      controller.signal,
    );

    try {
      let handler: FormatHandler;
      try {
        handler = await getHandler(handlerDef.name);
        if (!handler.ready) {
          ctx.log(`Initializing ${handlerDef.name}...`);
          await handler.init();
          if (!handler.ready) throw new Error("Not ready after init.");
        }
      } catch (e) {
        console.error(`Error while initializing ${handlerDef.name}:`, e);
        ctx.log(
          `${handlerDef.name} failed to initialize, reload the page to try again: ${e instanceof Error ? e.message : String(e)}`,
          "warn",
        );
        return { updatedDef: { ...handlerDef, supportedFormats: [] } };
      }
      await ctx.checkpoint();

      // update the definition
      const formats = handler.supportedFormats ?? [];
      const updatedDef =
        JSON.stringify(formats) === JSON.stringify(handlerDef.supportedFormats ?? [])
          ? undefined
          : stripHandler(handler);
      const [from, to] = path.map((node) => node.format);
      const inputFormat =
        formats.find((c) => c.from && sameFormat(c, from)) ??
        (formats.some((c) => c.from && sameFormat(c, SpecialFormats.ANY)) ? from : undefined);
      const outputs = formats.filter((c) => c.to && sameFormat(c, to));
      const outputFormat = outputs.find((c) => c.internal === to.internal) ?? outputs[0];
      if (!inputFormat || !outputFormat) {
        ctx.log(
          `${handlerDef.name} can't convert ${from.format} → ${to.format} in this browser`,
          "warn",
        );
        return { updatedDef };
      }

      ctx.options = sanitizeOptions(outputFormat, path[1].options);
      const dropped = Object.keys(path[1].options ?? {}).filter((key) => !(key in ctx.options));
      if (dropped.length)
        ctx.log(
          `${handlerDef.name} can't apply ${dropped.join(", ")} when converting to ${outputFormat.format}, ignoring.`,
          "warn",
        );

      ctx.log(
        `Converting ${path[0].format.format} → ${path[1].format.format} using ${this.name} converter`,
      );
      ctx.progress(
        `${handlerDef.name}: ${path[0].format.format} → ${path[1].format.format}`,
        (currentStep - 1) / totalSteps,
      );

      let outputFiles = await handler.doConvert(inputFiles, inputFormat, outputFormat, ctx);

      // guess the folders
      if (
        outputFiles.length === inputFiles.length &&
        inputFiles.some((f) => f.path) &&
        !outputFiles.some((f) => f.path)
      ) {
        outputFiles = outputFiles.map((f, i) =>
          inputFiles[i].path ? { ...f, path: inputFiles[i].path } : f,
        );
      }

      ctx.log(`Step ${currentStep}/${totalSteps} complete`);
      if (outputFiles.some((c) => !c.bytes.length)) throw "Output is empty.";
      if (inputFiles.length !== 0 && outputFiles.length === 0)
        throw new Error("No files produced.");

      return comlink.transfer({ files: outputFiles, updatedDef }, [
        ...new Set([...outputFiles].map((file) => file.bytes.buffer)),
      ]);
    } finally {
      port.close();
    }
  }
}

if (typeof document === "undefined") comlink.expose(Converter);
