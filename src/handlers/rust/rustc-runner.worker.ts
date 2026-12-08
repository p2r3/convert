import { WASIFarmAnimal } from "@oligami/browser_wasi_shim-threads";
import rustThreadWorkerUrl from "./rust-thread.worker.ts?worker&url";

type Input = {
  wasiRef: ConstructorParameters<typeof WASIFarmAnimal>[0];
  module: WebAssembly.Module;
  args: string[];
};

const WASM_INITIAL_PAGES = 399;
const WASM_MAXIMUM_PAGES = 16_384;

const postToMain: (message: unknown) => void = globalThis.postMessage.bind(globalThis);

const postStage = (stage: string) => {
  postToMain({ type: "stage", stage });
};

globalThis.addEventListener("message", async (event: MessageEvent<Input>) => {
  let animal: WASIFarmAnimal | undefined;

  try {
    postStage("request received");

    const { wasiRef, module, args } = event.data;
    const memory = new WebAssembly.Memory({
      initial: WASM_INITIAL_PAGES,
      maximum: WASM_MAXIMUM_PAGES,
      shared: true,
    });

    postStage("constructing WASIFarmAnimal");
    animal = new WASIFarmAnimal(wasiRef, args, [], {
      can_thread_spawn: true,
      thread_spawn_worker_url: new URL(rustThreadWorkerUrl, import.meta.url).href,
      thread_spawn_wasm: module,
      share_memory: { memory },
    });

    postStage("waiting for background worker");
    await animal.wait_worker_background_worker();
    postStage("background worker ready");

    postStage("instantiating rustc module");
    const instance = await WebAssembly.instantiate(module, {
      env: { memory },
      wasi: animal.wasiThreadImport,
      wasi_snapshot_preview1: animal.wasiImport,
    });
    postStage("rustc module instantiated");

    const start = instance.exports._start;
    if (typeof start !== "function") {
      throw new Error("Not a WASI command module: it needs to export _start.");
    }

    postStage("starting rustc");
    const exitCode = animal.start({
      exports: {
        memory,
        _start: () => start(),
      },
    });

    postStage(`rustc returned with exit code ${exitCode}`);
    postToMain({ type: "done", exitCode });
  } catch (error) {
    postToMain({
      type: "error",
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
  } finally {
    animal?.destroy();
  }
});
