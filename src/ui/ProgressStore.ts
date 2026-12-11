import { signal } from "@preact/signals";
import type { ConvertOptions } from "../Settings.js";

const LOG_LEVELS = ["debug", "log", "warn", "error"] as const;
/**
 * - `debug`: spammy output, e.g. what a wrapped tool prints or anything logged in a loop
 * - `log`: normal messages (the default)
 * - `warn`: it goes on, but something was skipped, lost or ignored
 * - `error`: something failed
 */
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  id: number;
  timestamp: number;
  plugin?: string;
  message: string;
  level: LogLevel;
}

export interface ConvertContext {
  progress: (message: string, value: number | ((prev: number) => number)) => void;
  log: (message: string, level?: LogLevel) => void;
  /** For abort listeners only. Special consideration must be taken when using this signal:
   * Make sure that the event loop is not blocked and keeps running, otherwise the signal will
   * become out of sync with the actual state of aborting. If this may be an issue, use {@link aborted}.
   */
  signal: AbortSignal;
  /** Whether the conversion was cancelled. Every so often it waits briefly so a pending abort can
   * arrive, so it also works in long synchronous loops. */
  aborted: () => Promise<boolean>;
  /** Rejects with an AbortError if the conversion was cancelled, see {@link aborted}. */
  checkpoint: () => Promise<void>;
  options: ConvertOptions;
}

export interface IProgressStore {
  progress: (message: string, percent: number) => void;
  log: (message: string, level?: LogLevel, pluginName?: string, relayToConsole?: boolean) => void;
}

/** How often (ms) new entries show up in the log panel. */
const LOG_FLUSH_INTERVAL = 100;

let nextLogId = 0;
let pendingLogs: LogEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;

export const ProgressStore = {
  percent: signal(0),
  message: signal(""),
  logs: signal<LogEntry[]>([]),
  controller: new AbortController(),

  reset() {
    this.percent.value = 0;
    this.message.value = "";
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pendingLogs = [];
    this.logs.value = [];
    this.controller = new AbortController();
  },

  abort() {
    this.controller.abort();
  },

  progress(message: string, percent: number) {
    this.message.value = message;
    this.percent.value = Math.max(0, Math.min(1, percent));
  },

  log(
    message: string,
    level: LogLevel = "log",
    pluginName?: string,
    relayToConsole: boolean = true,
  ) {
    pendingLogs.push({
      id: nextLogId++,
      timestamp: Date.now(),
      plugin: pluginName,
      message,
      level,
    });
    flushTimer ??= setTimeout(() => {
      flushTimer = undefined;
      this.logs.value = [...this.logs.value, ...pendingLogs];
      pendingLogs = [];
    }, LOG_FLUSH_INTERVAL);
    if (relayToConsole) console[level](pluginName ? `[${pluginName}] ${message}` : message);
  },
};

export function createPortProgressStore(port: MessagePort): IProgressStore {
  // Values typed `any` can still get here, and postMessage throws on what it can't clone.
  /* oxlint-disable typescript/no-unnecessary-type-conversion */
  return {
    progress: (message, percent) =>
      port.postMessage({ type: "progress", message: String(message), percent: Number(percent) }),
    log: (message, level = "log") =>
      port.postMessage({ type: "log", message: String(message), level }),
  };
  /* oxlint-enable typescript/no-unnecessary-type-conversion */
}

export function relayPortProgress(
  port: MessagePort,
  pluginName: string,
  stepsDone: number,
  totalSteps: number,
) {
  port.addEventListener("message", ({ data }) => {
    if (typeof data !== "object" || data === null || typeof data.message !== "string") return;
    if (data.type === "progress" && Number.isFinite(data.percent)) {
      const stepPercent = Math.max(0, Math.min(1, data.percent));
      ProgressStore.progress(data.message, (stepsDone + stepPercent) / totalSteps);
    } else if (data.type === "log" && (LOG_LEVELS as readonly string[]).includes(data.level))
      ProgressStore.log(data.message, data.level, pluginName, false);
  });
  port.start();
}

/** How often (ms) {@link ConvertContext.aborted} lets pending events run. */
const YIELD_INTERVAL = 50;

export function createRemoteContext(
  store: IProgressStore,
  pluginName: string,
  abort: AbortSignal,
): ConvertContext {
  let prevVal = 0;
  let lastYield = performance.now();

  // The abort arrives as an event, which can't run while the handler keeps the thread busy.
  const aborted = async () => {
    if (performance.now() - lastYield >= YIELD_INTERVAL) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
    return abort.aborted;
  };

  return {
    progress: (msg, val) => {
      let nextVal = typeof val === "function" ? val(prevVal) : val;
      store.progress(msg, nextVal);
      prevVal = nextVal;
    },
    log: (msg, level = "log") => {
      store.log(msg, level, pluginName, false);
      console[level](`[${pluginName}] ${msg}`);
    },
    signal: abort,
    options: {},
    aborted,
    async checkpoint() {
      if (await aborted()) throw new DOMException("Conversion cancelled", "AbortError");
    },
  };
}
