import Formats from "src/Formats.ts";
import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { changeExt, ownedBytes } from "src/common/index.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";
import {
  File,
  Directory,
  OpenFile,
  ConsoleStdout,
  PreopenDirectory,
} from "@bjorn3/browser_wasi_shim";
import { WASIFarm } from "@oligami/browser_wasi_shim-threads";
import rustcWasmGzUrl from "built/rust-wasm/rustc_opt.wasm.gz?url";
import rustWorkerUrl from "./rust/rustc-runner.worker.ts?worker&url";
import wasmSysrootTarGzUrl from "built/rust-wasm/sysroot-wasm32-wasip1.tar.gz?url";
import { parseTar } from "nanotar";
import { fetchGzip } from "src/common/gzip.ts";

type FsTree = Map<string, File | FsTree>;
type FsDir = Map<string, File | Directory>;

const WORKER_TIMEOUT_MS = 120_000;
const WASI_ALLOCATOR_SIZE = 100 * 1024 * 1024;
const RUSTC_ARGS = [
  "rustc",
  "--edition=2021",
  "--target",
  "wasm32-wasip1",
  "--sysroot",
  "/sysroot",
  "-C",
  "panic=abort",
  "-O",
] as const;

const decoder = new TextDecoder();

function insertFile(tree: FsTree, path: string, file: File): void {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 0) return;

  let current = tree;
  for (const part of parts.slice(0, -1)) {
    let child = current.get(part);
    if (!(child instanceof Map)) {
      child = new Map();
      current.set(part, child);
    }
    current = child;
  }

  current.set(parts.at(-1)!, file);
}

function materializeDirectory(tree: FsTree): FsDir {
  const contents: FsDir = new Map();

  for (const [name, value] of tree) {
    contents.set(name, value instanceof Map ? new Directory(materializeDirectory(value)) : value);
  }

  return contents;
}

async function loadWasmSysroot(ctx?: ConvertContext): Promise<FsDir> {
  ctx?.log("Fetching and decompressing wasm32-wasip1 sysroot...");
  const response = await fetchGzip(wasmSysrootTarGzUrl);
  if (!response.ok) {
    ctx?.log(`Failed fetching sysroot archive (${response.status})`, "error");
    throw new Error(`Failed to load wasm32-wasip1 sysroot: ${response.status}`);
  }

  const entries = parseTar(await response.arrayBuffer());
  const tree: FsTree = new Map();
  let fileCount = 0;

  for (const item of entries) {
    if (item.type !== "file") continue;

    const normalized = item.name.replaceAll("\\", "/").replace(/^\.?\//, "");
    if (!normalized) continue;

    const sysrootPath = normalized.startsWith("lib/rustlib/")
      ? normalized
      : `lib/rustlib/wasm32-wasip1/lib/${normalized}`;

    insertFile(tree, sysrootPath, new File(ownedBytes(item.data ?? new Uint8Array())));
    fileCount += 1;
  }

  if (fileCount === 0) {
    ctx?.log("Empty wasm32-wasip1 sysroot archive", "error");
    throw new Error("wasm32-wasip1 sysroot archive contained no files.");
  }

  ctx?.log(`Extracted ${fileCount} sysroot files.`);
  return materializeDirectory(tree);
}

function createSeekableStdio(
  ctx: ConvertContext | undefined,
  level: "debug" | "error",
  sink: number[],
) {
  let pending = "";

  const base = new ConsoleStdout((buffer) => {
    sink.push(...buffer);
    pending += decoder.decode(new Uint8Array(buffer), { stream: true });

    const lines = pending.split("\n");
    pending = lines.pop() ?? "";

    for (const line of lines) {
      if (line.length > 0) ctx?.log(line, level);
    }
  });

  // Stub fd_seek because ConsoleStdout omits it and WASI seek calls on stdio would otherwise throw.
  (
    base as ConsoleStdout & {
      fd_seek: (offset: bigint, whence: number) => { ret: number; offset: bigint };
    }
  ).fd_seek = () => ({ ret: 0, offset: 0n });

  const flush = () => {
    pending += decoder.decode(new Uint8Array(), { stream: false });
    if (pending.length > 0) {
      ctx?.log(pending, level);
      pending = "";
    }
  };

  return { fd: base, flush };
}

class rustHandler implements FormatHandler {
  public readonly name = "rust";

  public supportedFormats = [
    Formats.RUST.builder("rs").from(),
    Formats.WASM.builder("wasm:exe").to(),
  ];

  public ready = false;
  public abortable = true;

  #rustcModule?: Promise<WebAssembly.Module>;
  #sysroot?: Promise<FsDir>;

  async init(): Promise<void> {
    this.ready = true;
  }

  #getRustcModule(ctx?: ConvertContext): Promise<WebAssembly.Module> {
    if (!this.#rustcModule) {
      ctx?.log("Fetching, decompressing, and compiling rustc_opt.wasm.gz...");

      this.#rustcModule = (async () => {
        const mod = await WebAssembly.compileStreaming(
          fetchGzip(rustcWasmGzUrl, "application/wasm"),
        );
        ctx?.log("Compiled rustc_opt.wasm.gz successfully.");
        return mod;
      })().catch((error: unknown) => {
        ctx?.log(`rustc WASM load/compile failed: ${String(error)}`, "error");
        this.#rustcModule = undefined;
        throw error;
      });
    } else {
      ctx?.log("Reusing cached rustc WebAssembly.Module...");
    }

    return this.#rustcModule;
  }

  #getSysroot(ctx?: ConvertContext): Promise<FsDir> {
    if (!this.#sysroot) {
      this.#sysroot = loadWasmSysroot(ctx).catch((error: unknown) => {
        this.#sysroot = undefined;
        throw error;
      });
    } else {
      ctx?.log("Reusing cached wasm32-wasip1 sysroot...");
    }

    return this.#sysroot;
  }

  async #compileFile(
    module: WebAssembly.Module,
    inputFile: FileData,
    sysrootContents: FsDir,
    ctx?: ConvertContext,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const stdout: number[] = [];
    const stderr: number[] = [];

    const inputName = inputFile.name.replaceAll("\\", "/").split("/").pop() || "input.rs";
    const outputName = "out.wasm";

    const workContents: FsDir = new Map([[inputName, new File(ownedBytes(inputFile.bytes))]]);

    const rootContents: FsDir = new Map([
      ["work", new Directory(workContents)],
      ["sysroot", new Directory(sysrootContents)],
      ["tmp", new Directory(new Map())],
    ]);

    const stdoutLogger = createSeekableStdio(ctx, "debug", stdout);
    const stderrLogger = createSeekableStdio(ctx, "error", stderr);

    const farm = new WASIFarm(
      new OpenFile(new File(new Uint8Array())),
      stdoutLogger.fd,
      stderrLogger.fd,
      [new PreopenDirectory("/", rootContents)],
      { allocator_size: WASI_ALLOCATOR_SIZE },
    );

    const args = [...RUSTC_ARGS, `/work/${inputName}`, "-o", `/work/${outputName}`];

    const worker = new Worker(rustWorkerUrl, { type: "module" });

    try {
      const exitCode = await new Promise<number>((resolve, reject) => {
        const signal = ctx?.signal;
        if (signal?.aborted) {
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }

        const timer = setTimeout(() => {
          reject(new Error("Rustc worker did not finish within 120 seconds"));
        }, WORKER_TIMEOUT_MS);

        const cleanup = () => {
          clearTimeout(timer);
          worker.removeEventListener("message", onMessage);
          worker.removeEventListener("error", onError);
          worker.removeEventListener("messageerror", onMessageError);
        };

        const onMessage = (event: MessageEvent) => {
          ctx?.log(`[rust worker] ${JSON.stringify(event.data)}`);

          if (event.data?.type === "done") {
            cleanup();
            resolve(event.data.exitCode);
          } else if (event.data?.type === "error") {
            cleanup();
            reject(new Error(event.data.error));
          }
        };

        const onError = (event: ErrorEvent) => {
          cleanup();
          reject(
            new Error(`Rustc worker error: ${event.message} (${event.filename}:${event.lineno})`),
          );
        };

        const onMessageError = () => {
          cleanup();
          reject(new Error("Could not deserialize a message from the Rustc worker"));
        };

        worker.addEventListener("message", onMessage);
        worker.addEventListener("error", onError);
        worker.addEventListener("messageerror", onMessageError);

        // oxlint-disable unicorn/require-post-message-target-origin
        worker.postMessage({
          wasiRef: farm.get_ref(),
          module,
          args,
        });
        // oxlint-enable unicorn/require-post-message-target-origin
      });

      stdoutLogger.flush();
      stderrLogger.flush();

      if (exitCode !== 0) {
        const diagnostics = decoder.decode(new Uint8Array(stderr));
        throw new Error(
          `rustc exited with code ${exitCode}:\n${diagnostics || "No compiler diagnostics."}`,
        );
      }

      const output = workContents.get(outputName);
      if (!(output instanceof File)) {
        const diagnostics = decoder.decode(new Uint8Array(stderr));
        throw new Error(
          `rustc exited successfully but did not create /work/${outputName}:\n${
            diagnostics || "No compiler diagnostics."
          }`,
        );
      }

      if (output.data.byteLength === 0) {
        throw new Error("rustc produced an empty executable.");
      }

      // Copy into an ArrayBuffer-backed Uint8Array since WASI memory may use SharedArrayBuffer.
      return new Uint8Array(output.data);
    } finally {
      worker.terminate();
    }
  }

  async doConvert(
    inputFiles: FileData[],
    _inputFormat: FileFormat,
    _outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const [module, sysroot] = await Promise.all([this.#getRustcModule(ctx), this.#getSysroot(ctx)]);
    const outputFiles: FileData[] = [];

    for (const inputFile of inputFiles) {
      await ctx?.checkpoint();

      const bytes = await this.#compileFile(module, inputFile, sysroot, ctx);

      await ctx?.checkpoint();

      outputFiles.push({
        name: changeExt(inputFile.name, Formats.WASM.extension),
        bytes,
      });
    }

    return outputFiles;
  }
}

export default rustHandler;
