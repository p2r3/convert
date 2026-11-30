import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, decode, encode } from "src/common/index.ts";
import devCompilerUrl from "built/gopherjs/compile.js?url";

type CompileResponse = {
  type: "compiled";
  content: {
    result?: string;
    error?: string;
  };
};

class goTojsHandler implements FormatHandler {
  public readonly name = "goTojs";
  public supportedFormats = [Formats.GO.builder("go").from(), Formats.JS.builder("js").to()];
  public ready = false;

  #worker?: Worker;
  #queue = Promise.resolve();

  async init() {
    const compilerUrl = import.meta.env.DEV
      ? devCompilerUrl
      : new URL("external/gopherjs/compile.js", globalThis.baseUrl).href;

    this.#worker = new Worker(compilerUrl);
    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    _inputFormat: FileFormat,
    outputFormat: FileFormat,
  ): Promise<FileData[]> {
    if (!this.#worker) {
      throw new Error("GopherJS compiler is not initialized.");
    }

    const outputFiles: FileData[] = [];

    for (const file of inputFiles) {
      const js = await this.#compile(decode(file.bytes));
      outputFiles.push({
        name: changeExt(file.name, outputFormat.extension),
        bytes: encode(js),
      });
    }

    return outputFiles;
  }

  #compile(source: string): Promise<string> {
    // The upstream protocol has no request ID, so compile requests are serialized.
    const result = this.#queue.then(() => this.#compileOne(source));
    this.#queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  #compileOne(source: string): Promise<string> {
    const worker = this.#worker;
    if (!worker) {
      throw new Error("GopherJS compiler is not initialized.");
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      };

      const onMessage = (event: MessageEvent<CompileResponse>) => {
        if (event.data.type !== "compiled") return;

        cleanup();
        const { result, error } = event.data.content;
        if (error) reject(new Error(error));
        else if (result !== undefined) resolve(result);
        else reject(new Error("GopherJS returned an empty compile response."));
      };

      const onError = (event: ErrorEvent) => {
        cleanup();
        reject(new Error(event.message || "GopherJS worker failed."));
      };

      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      // linter unicorn is wrong about the next line : worker.postMessage isnt the same API as normal postMessage
      // oxlint-disable unicorn/require-post-message-target-origin
      worker.postMessage({
        type: "compile",
        content: { "main.go": source },
      });
      // oxlint-enable unicorn/require-post-message-target-origin
    });
  }
}

export default goTojsHandler;
