import { stripHandler, type FormatHandler, type HandlerDefinition } from "../FormatHandler.ts";

// add your handler's name into this object, it will resolve the file and the default export
// cola: {}
// (imports default from cola.ts)
// or you might need to help it by something like this
// pepsiCola: { import: "pepsiColaHandler", from: "./cola.ts" }
// (import pepsiColaHandler named "pepsiCola" from cola.ts)
// oxfmt-ignore
const HANDLERS = {
  epub: {},
  pandoc: {},
  typst: {},
  pptxRenderer: {},
  svgTrace: {},
  canvasToBlob: {},
  svgToBlob: {},
  vectorDrawable: {},
  meyda: {},
  htmlEmbed: {},
  htmlToSvg: {},
  mediabunny: {},
  ImageMagick: {},
  curani: {},
  bunburrows: {},
  rgba: {},
  comicsPacker: { import: "comicsPackerHandler", from: "./comics.ts" },
  cbzRename: { import: "cbzRenameHandler", from: "./comics.ts" },
  cbtRename: { import: "cbtRenameHandler", from: "./comics.ts" },
  cbrRename: { import: "cbrRenameHandler", from: "./comics.ts" },
  cb7Rename: { import: "cb7RenameHandler", from: "./comics.ts" },
  FFmpeg: {},
  envelope: {},
  qoiFu: {},
  sppd: {},
  threejs: {},
  sqlite: {},
  vtf: {},
  mcMap: {},
  jszip: {},
  tar: {},
  gzip: {},
  sevenZip: {},
  config: {},
  qoaFu: {},
  pyTurtle: {},
  fromJson: { import: "fromJsonHandler", from: "./json.ts" },
  toJson: { import: "toJsonHandler", from: "./json.ts" },
  nbt: {},
  flo: {},
  cgbiToPng: {},
  batToExe: {},
  htmlToExe: {},
  turbowarp: {},
  lrc: {},
  textEncoding: {},
  libopenmpt: {},
  midiCodec: { import: "midiCodecHandler", from: "./midi.ts" },
  midiSynth: { import: "midiSynthHandler", from: "./midi.ts" },
  nbs: {},
  lzh: {},
  wad: {},
  infiniteCraft: {},
  espeakng: {},
  exeToBat: {},
  bsor: {},
  font: {},
  icns: {},
  mcSchematic: {},
  bson: {},
  aseprite: {},
  har: {},
  vexFlow: {},
  toon: {},
  rpgmvp: {},
  ota: {},
  terrariaWld: {},
  opusMagnumMain: { import: "opusMagnumMainHandler", from: "./opusMagnum.ts" },
  opusMagnumTTM: { import: "opusMagnumTTMHandler", from: "./opusMagnum.ts" },
  opusMagnumITM: { import: "opusMagnumITMHandler", from: "./opusMagnum.ts" },
  aperturePicture: {},
  xcf: {},
  textToPdf: {},
  videoToPdf: {},
  pdfjs: {},
  mupdf: {},
  pdfparse: {},
  minecraftLang: {},
  celariaMap: {},
  cybergrind: {},
  textToSource: {},
  wabt: {},
  chessjs: {},
  piskel: {},
  xcursor: {},
  shToElf: {},
  css: {},
  bbmodel: {},
  kra: {},
  krz: {},
  brarchive: {},
  wasiRunner: {},
  clang: {},
  azw3: {},
  wavebreak: {},
  gdlvl: {},
  imageToIcs: {},
  gopherJs: {},
  zstd: {},
  svgz: {},
  jxr: {},
  bruh: {},
  goldsrcBmp: {},
  xspf: {},
  sshKey: {},
} as const;

// handlers can only be named things listed above
export type HandlerName = keyof typeof HANDLERS;

const HANDLER_NAMES = (Object.keys(HANDLERS) as HandlerName[])
  .filter(name => !__EXCLUDED_HANDLERS__.includes(name));

type HandlerImport = (typeof HANDLERS)[keyof typeof HANDLERS] extends infer Entry
  ? Entry extends { import: infer Name extends string }
    ? Name
    : never
  : never;
type HandlerModule = Partial<Record<HandlerImport | "default", new () => FormatHandler>>;

const modules = import.meta.glob<HandlerModule>("./*.ts");

const singletons = new Map<HandlerName, Promise<FormatHandler>>();

export async function getHandler(name: HandlerName) {
  let promise = singletons.get(name);
  if (promise) return promise;

  promise = (async () => {
    const handlerEntry = HANDLERS[name];
    if (!handlerEntry) throw new Error(`Handler ${name} was not found!`);

    const modulePath = ("from" in handlerEntry && handlerEntry.from) || `./${name}.ts`;
    const exportName = ("import" in handlerEntry && handlerEntry.import) || "default";

    if (__EXCLUDED_HANDLERS__.includes(name)) throw new Error(`Handler ${name} is not included in this build!`);
    const module = modules[modulePath];
    const HandlerClass = (await module())[exportName];
    if (!HandlerClass) throw new Error(`Handler ${modulePath} did not have an export ${exportName}!`);

    const handler = new HandlerClass();
    return handler;
  })();
  promise.catch(() => singletons.delete(name));

  singletons.set(name, promise);
  return promise;
}

export async function ensureDefinitions(cache: HandlerDefinition[]) {
  const startTime = performance.now();
  for (let i = cache.length - 1; i >= 0; i--) {
    if (HANDLER_NAMES.includes(cache[i].name)) continue;
    console.log(`Handler "${cache[i].name}" is unavailable in this build.`);
    cache.splice(i, 1);
  }

  await Promise.all(HANDLER_NAMES.map(async handlerName => {
    if (cache.some(h => h.name === handlerName)) return;

    console.warn(`Cache miss for handler "${handlerName}"`);

    try {
      const handler = await getHandler(handlerName);
      if (handler.name !== handlerName)
        throw new Error(`Handler ${handlerName} reported ${handler.name} as their name?!`);
      await handler.init();
      cache.push(stripHandler(handler));
      console.debug(`Updated handler cache for handler "${handlerName}".`);
    } catch (error) {
      console.error(`Error while initializing ${handlerName}:`, error);
    }
  }));
  cache.sort((a, b) => HANDLER_NAMES.indexOf(a.name) - HANDLER_NAMES.indexOf(b.name));
  const endTime = performance.now();
  console.log(`Handler defs ready in ${(endTime - startTime).toFixed(2)} ms.`);
}
