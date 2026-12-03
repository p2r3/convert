import { thread_spawn_on_worker } from "@oligami/browser_wasi_shim-threads";

globalThis.addEventListener("message", (event: MessageEvent) => {
  void thread_spawn_on_worker(
    event.data,
    (threadModule, imports) => WebAssembly.instantiate(threadModule, imports),
    () => {},
  );
});
