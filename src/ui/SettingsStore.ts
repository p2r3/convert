import { signal, type Signal } from "@preact/signals";

function persisted<T>(
  key: string,
  parse: (stored: string | null) => T,
  save: (value: T) => string,
) {
  let initial: T;
  try {
    initial = parse(localStorage.getItem(key));
  } catch {
    initial = parse(null);
  }
  const value: Signal<T> = signal(initial);
  value.subscribe((v) => {
    try {
      localStorage.setItem(key, save(v));
    } catch {}
  });
  return value;
}

export enum ModeEnum {
  Simple,
  Advanced,
}

export const Mode = persisted<ModeEnum>(
  "mode",
  (stored) => (stored === String(ModeEnum.Advanced) ? ModeEnum.Advanced : ModeEnum.Simple),
  String,
);

export function toggleMode() {
  Mode.value = Mode.value === ModeEnum.Advanced ? ModeEnum.Simple : ModeEnum.Advanced;
}

export const DataSaver = persisted<boolean>("dataSaver", (stored) => stored === "true", String);
