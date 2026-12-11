import {
  type FileFormat,
  type FileData,
  type ConvertPathNode,
  type HandlerDefinition,
  formatIdentifier,
  sameFormat,
} from "./FormatHandler.js";
import { ensureDefinitions, type HandlerName } from "./handlers/index.js";
import * as comlink from "comlink";
import type { TraversionGraph } from "./TraversionGraph.js";
import TraversionGraphWorker from "./TraversionGraph.js?worker";
import { Converter } from "./Converter.js";
import ConverterWorker from "./Converter.js?worker";
import { CurrentPage, LoadingToolsText, Pages } from "./ui/AppState.js";
import { signal } from "@preact/signals";
import { DataSaver, Mode, ModeEnum } from "./ui/SettingsStore.js";
import { ProgressStore, relayPortProgress } from "./ui/ProgressStore.js";
import { detectFormats } from "./detectFormat.js";
import { SpecialFormats } from "./Formats.js";
import { distributeOptions, type ConvertOptions } from "./Settings.js";

type FileRecord = Record<`${string}-${string}`, File>;

export type ConversionOptionsMap = Map<FileFormat, HandlerDefinition>;
export type ConversionOption = ConversionOptionsMap extends Map<infer K, infer V> ? [K, V] : never;

export const ConversionOptions: ConversionOptionsMap = new Map();

/** Goes up whenever the known formats change, which also invalidates running path searches. */
export const FormatListVersion = signal(0);

export const SelectedFiles = signal<FileRecord>({});

export function goToUploadHome(): void {
  CurrentPage.value = Pages.Upload;
  SelectedFiles.value = {};
}

window.handlerDefs = [];

/** Whether conversions can run off the main thread. Only known once the graph is ready. */
export let useWorkers = false;

async function createGraph() {
  let worker: Worker | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    worker = new TraversionGraphWorker();
    const RemoteGraph = comlink.wrap<typeof TraversionGraph>(worker);
    const graph = await Promise.race([
      new RemoteGraph(),
      new Promise<never>((_, reject) => {
        worker!.addEventListener(
          "error",
          (event) => reject(new Error(event.message || "Module worker unavailable")),
          {
            once: true,
          },
        );
        timeout = setTimeout(() => reject(new Error("Module worker did not start")), 10000);
      }),
    ]);
    useWorkers = true;
    return graph;
  } catch (error) {
    worker?.terminate();
    console.log("Using main-thread conversion fallback", error);
    const { TraversionGraph } = await import("./TraversionGraph.js");
    return new TraversionGraph();
  } finally {
    clearTimeout(timeout);
  }
}

// i dont expect any other pages to exist so location.href works
window.baseUrl = new URL(import.meta.env.BASE_URL, location.href).href;
const converterMain = new Converter("main_thread", window.baseUrl);
const graphReady = createGraph().then((graph) => {
  window.traversionGraph = graph;
});

type ConverterWorkerEntry = { worker: Worker; converter: comlink.Remote<Converter>; name: string };
const converterWorkers: Map<HandlerName, Promise<ConverterWorkerEntry>> = new Map();

async function getOrCreateConversionWorker(handler: HandlerName) {
  let promise = converterWorkers.get(handler);
  if (promise) return promise;
  let worker: Worker | undefined;
  promise = (async () => {
    if (!window.baseUrl) throw new Error("must have baseurl on window!");

    worker = new ConverterWorker();
    const RemoteConverter = comlink.wrap<typeof Converter>(worker);
    const name = `web_worker_${handler}`;
    const converter = await new RemoteConverter(name, window.baseUrl);
    return { converter, worker, name };
  })();
  promise.catch(() => {
    worker?.terminate();
    converterWorkers.delete(handler);
  });
  converterWorkers.set(handler, promise);
  return promise;
}

async function tryKillConversionWorker(handler: HandlerName) {
  const entry = await converterWorkers.get(handler);
  if (!entry) return false;
  converterWorkers.delete(handler);
  entry.worker.terminate();
  console.debug(`Terminated ${entry.name}.`);
  return true;
}

window.printSupportedFormatCache = () => {
  return JSON.stringify(window.handlerDefs, null, 2);
};

let handlerSizes: Record<string, number> | undefined;

async function initGraph() {
  if (!handlerSizes) return; // not loaded yet, buildOptionList will init
  await window.traversionGraph.init(window.handlerDefs, {
    handlerSizes,
    dataSaver: DataSaver.value,
  });
}

DataSaver.subscribe(() => void initGraph());

function updateConversionOptions() {
  ConversionOptions.clear();
  for (const handler of window.handlerDefs) {
    if (!handler.supportedFormats) {
      console.warn(`Handler "${handler.name}" doesn't support any formats`);
      continue;
    }

    for (const format of handler.supportedFormats) {
      if (!format.mime || format.mime === SpecialFormats.ANY.mime) continue;
      ConversionOptions.set(format, handler);
    }
  }
  FormatListVersion.value++;
}

/**
 * Corrects a definition that didn't match what the handler supports. A handler that failed to
 * initialize has no formats left, so nothing uses it again until the page is reloaded.
 */
async function replaceDefinition(updatedDef: HandlerDefinition) {
  window.handlerDefs = window.handlerDefs.map((def) =>
    def.name === updatedDef.name ? updatedDef : def,
  );
  updateConversionOptions();
  await initGraph();
  if (!updatedDef.supportedFormats?.length) await tryKillConversionWorker(updatedDef.name);
}

async function buildOptionList() {
  await graphReady;
  await ensureDefinitions(window.handlerDefs);
  updateConversionOptions();

  handlerSizes = await fetch("handler-sizes.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  await initGraph();

  LoadingToolsText.value = undefined;
}

let deadEndAttempts: ConvertPathNode[][];

/** Remembers that `path` fails, so neither this run nor the graph tries it again. */
async function markDeadEnd(path: ConvertPathNode[]) {
  deadEndAttempts.push(path);
  await window.traversionGraph.addDeadEndPath(path);
  ProgressStore.progress("Looking for a valid path...", 0);
}

/** How many times a single conversion may go through SpecialFormats.ANY. */
const MAX_ANY_DEPTH = 4;

/** Identifiers of the known formats a file most likely is. */
const detectFormatIds = (file: FileData) => [
  ...new Set(detectFormats(file, ConversionOptions.keys()).map(formatIdentifier)),
];

async function attemptConvertPath(
  originalFiles: FileData[],
  path: ConvertPathNode[],
  abort?: AbortSignal,
  stepsDone = 0,
) {
  const pathString = path.map((c) => c.format.format).join(" → ");

  for (const deadEnd of deadEndAttempts) {
    let isDeadEnd = true;
    for (let i = 0; i < deadEnd.length; i++) {
      if (
        path[i]?.handler.name === deadEnd[i].handler.name &&
        sameFormat(path[i]?.format, deadEnd[i].format)
      )
        continue;
      isDeadEnd = false;
      break;
    }
    if (isDeadEnd) {
      const deadEndString = deadEnd
        .slice(-2)
        .map((c) => c.format.format)
        .join(" → ");
      console.warn(`Skipping ${pathString} due to dead end near ${deadEndString}.`);
      return null;
    }
  }

  // add one more step for anyoutput
  const openEnded = path.at(-1)!.format.mime === SpecialFormats.ANY.mime;
  const totalSteps = stepsDone + path.length - 1 + (openEnded ? 1 : 0);
  ProgressStore.progress(`Trying ${pathString}...`, stepsDone / totalSteps);

  let files = originalFiles;

  for (let i = 0; i < path.length - 1; i++) {
    if (!abort) abort = ProgressStore.controller.signal;
    abort.throwIfAborted();

    // The path may have been made before the definition was updated.
    const { name } = path[i + 1].handler;
    const handlerDef = window.handlerDefs.find((def) => def.name === name) ?? path[i + 1].handler;
    const channel = new MessageChannel();
    const sendAbort = () => channel.port1.postMessage("abort");
    abort.addEventListener("abort", sendAbort, { once: true });
    relayPortProgress(channel.port1, handlerDef.name, stepsDone + i, totalSteps);

    const { promise: aborter, resolve: resolveAborter } = Promise.withResolvers<"killed">();

    // if its abortable, give it a few seconds
    const kill = () =>
      setTimeout(() => resolveAborter("killed"), handlerDef.abortable ? 5000 : 100);
    abort.addEventListener("abort", kill, { once: true });

    try {
      const converter =
        handlerDef.offload !== false && useWorkers
          ? (await getOrCreateConversionWorker(handlerDef.name)).converter
          : converterMain;

      console.debug(`Chose converter ${await converter.name} for ${handlerDef.name}`);

      if (converter === converterMain) await new Promise((resolve) => setTimeout(resolve, 0));

      abort.throwIfAborted();

      if (files.some((f) => originalFiles.some((o) => o.bytes.buffer === f.bytes.buffer)))
        files = structuredClone(files);

      const result = await Promise.race([
        converter.doConvert(
          handlerDef,
          [path[i], path[i + 1]],
          comlink.transfer(files, [...new Set([...files].map((file) => file.bytes.buffer))]),
          { currentStep: stepsDone + i + 1, totalSteps },
          comlink.transfer(channel.port2, [channel.port2]),
        ),
        aborter,
      ]);

      if (result === "killed") {
        // if its on a worker, kill it. otherwise, rekt
        void tryKillConversionWorker(handlerDef.name);

        throw new DOMException("This operation was aborted", "AbortError");
      }

      if (result.updatedDef) {
        // A cancelled conversion says nothing about the handler.
        abort.throwIfAborted();
        await replaceDefinition(result.updatedDef);
      }
      if (!result.files) {
        await markDeadEnd(path.slice(0, i + 2));
        return null;
      }

      files = result.files;
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw e;
      }

      abort.throwIfAborted();

      const failure = `Conversion path failed: ${pathString} (${handlerDef.name}: ${path[i].format.format} → ${path[i + 1].format.format})`;
      ProgressStore.log(
        `${failure}: ${e instanceof Error ? e.message : String(e)}`,
        "error",
        handlerDef.name,
        false,
      );
      // The panel only gets the message, the console also gets the stack.
      console.error(`[${handlerDef.name}] ${failure}:`, e);

      await markDeadEnd(path.slice(0, i + 2));

      return null;
    } finally {
      abort.removeEventListener("abort", sendAbort);
      abort.removeEventListener("abort", kill);
      if (abort.aborted) channel.port1.close();
    }
  }

  return { files, path };
}

const totalBytes = (files: FileData[]) => files.reduce((sum, file) => sum + file.bytes.length, 0);

/** Whether some handler accepts SpecialFormats.ANY and directly outputs `format`, e.g. packing into a zip. */
const acceptsAnyInto = (format: FileFormat) =>
  window.handlerDefs.some(
    (handler) =>
      handler.supportedFormats?.some((f) => f.from && sameFormat(f, SpecialFormats.ANY)) &&
      handler.supportedFormats.some((f) => f.to && sameFormat(f, format)),
  );

/**
 * Ranks the ways to continue with the files produced by a SpecialFormats.ANY step, best first.
 */
async function rankAnyOutputCandidates(
  files: FileData[],
  step: ConvertPathNode,
  to: ConvertPathNode,
) {
  const costs = await window.traversionGraph.getFormatCosts(to.format, "from");
  const knownCosts = await window.traversionGraph.getFormatCosts(to.format, "from", false);
  const targetId = formatIdentifier(to.format);
  const tier = (id: string) => (id === targetId ? 0 : knownCosts.has(id) ? 1 : 2);

  const groups = new Map<string, FileData[]>();
  for (const file of files) {
    for (const id of detectFormatIds(file)) {
      if (!costs.has(id)) continue;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(file);
    }
  }

  const ranked = [...groups]
    .toSorted(
      ([idA, a], [idB, b]) =>
        tier(idA) - tier(idB) ||
        b.length - a.length ||
        totalBytes(b) - totalBytes(a) ||
        costs.get(idA)! - costs.get(idB)!,
    )
    .map(([id, group]) => {
      const options = [...ConversionOptions].filter(([format]) => formatIdentifier(format) === id);
      const [format, handler] = options.find(([format]) => format.from) ?? options[0];
      return { node: { handler, format }, files: group, passOn: false };
    });

  if (!knownCosts.has(formatIdentifier(SpecialFormats.ANY))) return ranked;
  const passOn = { node: step, files, passOn: true };
  return acceptsAnyInto(to.format) ? [passOn, ...ranked] : [...ranked, passOn];
}

interface SearchContext {
  abort: AbortSignal;
  depth: number;
  settings: ConvertOptions;
  strict: boolean;
  stepsDone: number;
}

/**
 * Continues a path that ended at SpecialFormats.ANY: detects what the step produced and tries
 * each way to continue, best first, by searching again from there.
 */
async function continueFromAny(
  files: FileData[],
  path: ConvertPathNode[],
  to: ConvertPathNode,
  search: SearchContext,
) {
  const step = path.at(-1)!;
  const candidates = await rankAnyOutputCandidates(files, step, to);
  if (!candidates.length) {
    const found = [...new Set(files.flatMap(detectFormatIds))];
    ProgressStore.log(
      `${step.handler.name} produced nothing convertible to ${to.format.format} (found: ${found.join(", ") || "nothing recognizable"}), rerouting.`,
      "warn",
      step.handler.name,
    );
    await markDeadEnd(path);
    return null;
  }

  for (const group of candidates) {
    // Groups replace the ANY step with their real format; passing on keeps it.
    const prefix = group.passOn
      ? path
      : path.slice(0, -1).concat({ handler: step.handler, format: group.node.format });
    let result = null;
    if (sameFormat(group.node.format, to.format)) {
      result = { files: group.files, path: prefix };
    } else {
      const rest = await searchAndConvert(group.files, group.node, to, {
        ...search,
        depth: search.depth + 1,
        stepsDone: search.stepsDone + path.length - 1,
      });
      if (rest) result = { files: rest.files, path: prefix.concat(rest.path.slice(1)) };
    }
    if (!result) {
      ProgressStore.log(
        `Could not convert the extracted ${group.passOn ? "" : group.node.format.format + " "}files, trying the next option.`,
        "warn",
        step.handler.name,
      );
      continue;
    }
    if (group.files.length < files.length) {
      ProgressStore.log(
        `Used ${group.files.length} ${group.node.format.format} file(s), dropped ${files.length - group.files.length} other file(s).`,
        "warn",
        step.handler.name,
      );
    }
    return result;
  }

  ProgressStore.log(
    `None of the files extracted by ${step.handler.name} could be converted, rerouting.`,
    "warn",
    step.handler.name,
  );
  await markDeadEnd(path);
  return null;
}

async function searchAndConvert(
  files: FileData[],
  from: ConvertPathNode,
  to: ConvertPathNode,
  search: SearchContext,
): Promise<{ files: FileData[]; path: ConvertPathNode[] } | null> {
  const { abort, depth, settings, strict, stepsDone } = search;
  const version = FormatListVersion.value;
  const cancel = new MessageChannel();
  const sendCancel = () => cancel.port1.postMessage("abort");
  if (abort.aborted) sendCancel();
  else abort.addEventListener("abort", sendCancel, { once: true });
  try {
    const paths = await window.traversionGraph.searchPathProxied(
      from,
      to,
      {
        simpleMode: Mode.value === ModeEnum.Simple,
        requiredSettings: strict ? settings : {},
      },
      comlink.transfer(cancel.port2, [cancel.port2]),
    );
    while (true) {
      // The graph was rebuilt, so this search is no longer valid.
      if (FormatListVersion.value !== version)
        return await searchAndConvert(files, from, to, search);
      const { value: path, done } = await paths.next();
      abort.throwIfAborted();
      if (done) return null;
      const openEnded = path.at(-1)!.format.mime === SpecialFormats.ANY.mime;
      if (openEnded && depth >= MAX_ANY_DEPTH) continue;
      if (!openEnded && path.at(-1)?.handler.name === to.handler.name) {
        path[path.length - 1] = to;
      }
      if (openEnded) {
        // The settings are for the real output, which the rest of the path produces.
        const attempt = await attemptConvertPath(files, path, abort, stepsDone);
        if (!attempt) continue;
        const result = await continueFromAny(attempt.files, path, to, search);
        if (result) return result;
        continue;
      }
      const distributed = distributeOptions(path, settings);
      const attempt = await attemptConvertPath(files, distributed.path, abort, stepsDone);
      if (!attempt) continue;
      if (distributed.unsupported.length) {
        ProgressStore.log(
          `No step of this conversion supports ${distributed.unsupported.join(", ")}, so ${distributed.unsupported.length === 1 ? "it was" : "they were"} ignored.`,
          "warn",
        );
      }
      return attempt;
    }
  } finally {
    abort.removeEventListener("abort", sendCancel);
    cancel.port1.close();
  }
}

window.tryConvertByTraversing = async function (
  files: FileData[],
  from: ConvertPathNode,
  to: ConvertPathNode,
  {
    abort = ProgressStore.controller.signal,
    settings = {},
  }: { abort?: AbortSignal; settings?: ConvertOptions } = {},
) {
  deadEndAttempts = [];
  await window.traversionGraph.clearDeadEndPaths();
  const search = { abort, depth: 0, settings, strict: false, stepsDone: 0 };
  if (!Object.keys(settings).length) return searchAndConvert(files, from, to, search);

  // First only take paths that honour every setting, then settle for whatever converts.
  try {
    const result = await searchAndConvert(files, from, to, { ...search, strict: true });
    if (result) return result;
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw e;
    abort.throwIfAborted();
    console.warn(e);
  }
  ProgressStore.log(
    "Could not find a conversion that supports all of the chosen settings, trying without that requirement.",
    "warn",
  );
  // A step may only have failed because of its options.
  deadEndAttempts = [];
  await window.traversionGraph.clearDeadEndPaths();
  return searchAndConvert(files, from, to, search);
};

window.tryConvertByPath = async function (
  files: FileData[],
  path: ConvertPathNode[],
  { abort = ProgressStore.controller.signal }: { abort?: AbortSignal } = {},
) {
  deadEndAttempts = [];
  try {
    return await attemptConvertPath(files, path, abort);
  } finally {
    // attemptConvertPath marks failures as dead ends, which only matter when searching.
    await window.traversionGraph.clearDeadEndPaths();
  }
};

async function initSupportedFormats() {
  try {
    try {
      window.handlerDefs = await fetch("cache.json").then((r) => r.json());
    } catch {
      console.warn(
        "Missing supported format precache.\n\n" +
          "Consider saving the output of printSupportedFormatCache() to cache.json.",
      );
    }
    await buildOptionList();
    console.log("Built initial format list.");
  } catch (e) {
    console.error("Failed to build initial format list.", e);
    LoadingToolsText.value = "Could not load formats.";
    throw e;
  }
}

window.formatsReady = initSupportedFormats();
window.formatsReady.catch(() => {}); // already reported

console.debug(ConversionOptions);
