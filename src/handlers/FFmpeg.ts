import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";

import FFmpeg, { type MainModule as FFmpegModule } from "built/ffmpeg/ffmpeg-core";
import wasmUrl from "built/ffmpeg/ffmpeg-core.wasm.gz?url";

import mime from "mime";
import normalizeMimeType from "../normalizeMimeType.ts";
import Formats, { Category, type CategoryType } from "src/Formats.ts";
import { changeExt, encode, ownedBytes } from "src/common/index.ts";
import { fetchGzip } from "src/common/gzip.ts";
import { booleanOption, type FormatOptions } from "src/Settings.ts";
import { canSplitChapters, splitChapters } from "./FFmpeg/chapters.ts";

// ffmpeg sometimes dunno, help it
const CODEC_PATCHES: Record<string, { add?: string[]; remove?: string[] }> = {
  ogg: { add: ["vp8", "opus", "flac", "speex"] },
  mpegts: { add: ["mpeg1video", "h264", "hevc", "av1", "mp3", "aac", "ac3", "eac3", "opus"] },
  mp4: { remove: ["vorbis"] },
  flv: { remove: ["h263", "mpeg4"] },
  mov: { remove: ["av1", "vp8", "vp9", "flac", "opus"] },
  matroska: { remove: ["rawvideo", "rv10", "rv20"] },
};

const LOSSLESS_FORMATS = [
  "png",
  "apng",
  "bmp",
  "tiff",
  "fits",
  "wav",
  "w64",
  "flac",
  "wv",
  "tta",
  "aiff",
  "au",
  "caf",
  "ircam",
  "sox",
];

type FFmpegOptions = {
  preRun?: (ffmpeg: FFmpegModule) => void;
  postRun?: (ffmpeg: FFmpegModule) => void;
  log?: (str: string, type: "stderr" | "stdout") => void;
  abort?: AbortSignal;
};

function durationToSeconds(duration: string): number {
  return duration.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

class FFmpegHandler implements FormatHandler {
  static formatNames: Map<string, string> = new Map([
    ["mp4", Formats.MP4.name],
    ["m4a", "MPEG-4 Audio"],
    ["flac", Formats.FLAC.name],
    ["wav", Formats.WAV.name],
    ["mp3", Formats.MP3.name],
    ["ogg", Formats.OGG.name],
    ["matroska", "Matroska / WebM"],
    ["mov", "QuickTime / MOV"],
    ["3gp", "3GPP Multimedia Container"],
    ["3g2", "3GPP2 Multimedia Container"],
    ["asf", "Windows Media Video (WMV)"],
  ]);

  public readonly name = "FFmpeg";
  public supportedFormats: FileFormat[] = [];
  public ready = false;
  public abortable = true;

  #module?: Promise<WebAssembly.Module>;

  /** Codec name to encoder */
  #encoders = new Map<string, string>();

  static optionsFor(
    format: FileFormat,
    video: string[],
    audio: string[],
  ): FormatOptions | undefined {
    if (format.internal === "dvd" || format.internal === "vcd") return undefined;

    const categories = Array.isArray(format.category) ? format.category : [format.category];
    const options: FormatOptions = {};
    if (categories.includes(Category.VIDEO))
      Object.assign(options, { width: true, height: true, fps: true, videoBitrate: true });
    else if (categories.includes(Category.IMAGE))
      Object.assign(options, { width: true, height: true });
    if (categories.includes(Category.VIDEO) || categories.includes(Category.AUDIO))
      Object.assign(options, { sampleRate: true, channels: true, audioBitrate: true });
    // see doConvert: only applies to M4A/M4B input, otherwise it changes nothing
    if (format.internal === "mp3") options.splitChapters = true;

    // a single codec is no choice, and FFmpeg picks it by default anyway
    if (video.length > 1 && categories.includes(Category.VIDEO))
      options.videoCodec = { type: "enum", values: video };
    if (audio.length > 1) options.audioCodec = { type: "enum", values: audio };

    return Object.keys(options).length ? options : undefined;
  }

  async execFFmpeg(args: string[], opts?: FFmpegOptions): Promise<string> {
    // cache it smartly
    if (!this.#module) {
      this.#module = WebAssembly.compileStreaming(fetchGzip(wasmUrl, "application/wasm"));
      this.#module.catch(() => (this.#module = undefined));
    }

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const mod = await this.#module;
    let abort: () => void;
    let stdout = "";

    // for errors that happen before we init
    const { promise: killer, reject: killIt } = Promise.withResolvers<never>();

    const fail = (reason: string) => {
      try {
        opts?.abort?.removeEventListener("abort", abort);
      } catch {}
      reject(new Error(reason));
      killIt(new Error(reason));
    };

    // the .d.ts is wrong
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const ffmpeg = (await Promise.race([
      killer,
      FFmpeg({
        instantiateWasm(
          imports: WebAssembly.Imports,
          ok: (inst: WebAssembly.Instance, mod: WebAssembly.Module) => void,
        ) {
          WebAssembly.instantiate(mod, imports).then(
            (inst) => ok(inst, mod),
            (e) => killIt(e),
          );
          return {};
        },
        print(str: string) {
          stdout += str + "\n";
          opts?.log?.(str, "stdout");
        },
        printErr(str: string) {
          stdout += str + "\n";
          opts?.log?.(str, "stderr");
          if (str.startsWith("worker sent an error!")) fail(str);
        },
        stdin() {
          return null;
        },
        onExit() {
          resolve(
            (async () => {
              opts?.postRun?.(ffmpeg);
              opts?.abort?.removeEventListener("abort", abort);
              return stdout;
            })(),
          );
        },
        onAbort(reason: string) {
          fail(reason);
        },
      }),
    ])) as FFmpegModule & { _emscripten_force_exit(status: number): void };

    abort = () => {
      try {
        ffmpeg._emscripten_force_exit(255);
      } catch {}
    };
    opts?.preRun?.(ffmpeg);
    opts?.abort?.addEventListener("abort", abort);
    ffmpeg.callMain(args);
    return promise;
  }

  async init() {
    if (!globalThis.crossOriginIsolated) throw new Error("can't run without multithreading!");

    const formatLines = (await this.execFFmpeg(["-formats", "-hide_banner"]))
      .split(" ---\n")[1]
      .split("\n");

    const muxers = new Map(
      (await this.execFFmpeg(["-h", "allmuxers", "-hide_banner"]))
        .split(/^Muxer /m)
        .flatMap((muxer) => {
          try {
            return [
              [
                muxer.split(" ")[0],
                {
                  extension: muxer.split("Common extensions: ")[1].split(".")[0].split(",")[0],
                  mimeType: muxer
                    .split("Mime type: ")[1]
                    .split("\n")[0]
                    .split(".")
                    .slice(0, -1)
                    .join("."),
                },
              ],
            ];
          } catch {
            return [];
          }
        }),
    );

    this.supportedFormats = [];
    for (let line of formatLines) {
      const flags = line.slice(0, 4);
      line = line.slice(4);
      let len;
      do {
        len = line.length;
        line = line.replaceAll("  ", " ");
      } while (len !== line.length);
      line = line.trim();

      const parts = line.split(" ");
      if (!parts[0]) continue;

      const description = parts.slice(1).join(" ");
      const formats = parts[0].split(",");

      if (description.startsWith("piped ")) continue;
      if (description.toLowerCase().includes("subtitle")) continue;
      if (description.toLowerCase().includes("manifest")) continue;
      if (/\btesting\b/i.test(description)) continue;

      for (const format of formats) {
        let primaryFormat = formats[0];
        if (primaryFormat === "png") primaryFormat = "apng";

        let extension, mimeType;
        const details = (format !== formats[0] && muxers.get(format)) || muxers.get(primaryFormat);
        if (details) {
          extension = details.extension;
          mimeType = details.mimeType;
        } else {
          extension = format;
          mimeType = mime.getType(format) || "video/" + format;
        }
        mimeType = normalizeMimeType(mimeType);

        const mimeCategory = mimeType.split("/")[0];
        let category: CategoryType;
        if (
          description.includes("PCM") ||
          description.includes("PWM") ||
          primaryFormat === "aptx" ||
          primaryFormat === "aptx_hd" ||
          primaryFormat === "codec2" ||
          primaryFormat === "codec2raw" ||
          primaryFormat === "apm" ||
          primaryFormat === "alp"
        ) {
          category = Category.AUDIO;
          mimeType = "audio/" + mimeType.split("/")[1];
        } else if (
          mimeCategory === Category.AUDIO ||
          mimeCategory === Category.VIDEO ||
          mimeCategory === Category.IMAGE
        ) {
          category = mimeCategory;
        } else if (description.toLowerCase().includes("audio")) {
          category = Category.AUDIO;
        } else {
          category = Category.VIDEO;
        }

        const name =
          FFmpegHandler.formatNames.get(format) ||
          description + (formats.length > 1 ? " / " + format : "");

        this.supportedFormats.push({
          name: name,
          format,
          extension,
          mime: mimeType,
          from: flags.includes("D"),
          to: flags.includes("E"),
          internal: format,
          category,
          lossless: LOSSLESS_FORMATS.includes(format),
        });
      }
    }

    // ====== Manual fine-tuning ======

    const prioritize = ["webm", "mp4", "gif", "wav"];
    prioritize.reverse();

    this.supportedFormats.sort((a, b) => {
      const priorityIndexA = prioritize.indexOf(a.format);
      const priorityIndexB = prioritize.indexOf(b.format);
      return priorityIndexB - priorityIndexA;
    });

    // TODO: filter remaining waterfalls/non-file muxers (data, ffmetadata, null, tee, fifo,
    // segment, hls, dash, rtp, sdp, ...), maybe via AVFMT_NOFILE in muxercodecs.patch
    const remove = [
      // RTSP stalls when attempted
      "rtsp",
    ];
    this.supportedFormats = this.supportedFormats.filter((c) => !remove.includes(c.internal));

    for (const format of this.supportedFormats) {
      if (format.format === "adts") format.format = "aac";
      if (format.format === Formats.LRC.format) {
        format.mime = Formats.LRC.mime;
        format.category = Formats.LRC.category;
      }
    }

    // Add .qta (QuickTime Audio) support - uses same mov demuxer
    this.supportedFormats.push(Formats.QTA.builder("mov").fromTo());

    // Add .wmv (Windows Media Video) support - uses ASF container
    this.supportedFormats.push(Formats.WMV.builder("asf").fromTo());

    // Add .ogv (Ogg Theora video) - uses the ogg container
    this.supportedFormats.push(Formats.OGV.builder("ogg").from());

    // Add .mts (AVCHD) support — camcorder footage using the MPEG-TS container.
    // FFmpeg auto-discovers "mpegts" but assigns the ".ts" extension, leaving
    // ".mts" files (JVC, Sony, Panasonic AVCHD camcorders) unrecognised.
    this.supportedFormats.push(Formats.MTS.builder("mpegts").from());

    // Add .m2ts (Blu-ray BDMV) support — same MPEG-TS container, different extension.
    this.supportedFormats.push(Formats.M2TS.builder("mpegts").from());

    // Add .m4b (audiobook) support - the same MPEG-4 container as .m4a, usually with chapters.
    this.supportedFormats.push(Formats.M4B.builder("m4a").from());

    // Normalize Bink metadata to ensure ".bik" files are detected by extension.
    const binkFormats = this.supportedFormats.filter(
      (f) => f.internal === "bink" || f.format === "bink" || f.extension === "bik",
    );
    if (binkFormats.length > 0) {
      for (const binkFormat of binkFormats) {
        binkFormat.name = "Bink Video";
        binkFormat.format = "bik";
        binkFormat.extension = "bik";
        binkFormat.mime = "video/x-bink";
        binkFormat.from = true;
        binkFormat.to = false;
        binkFormat.internal = "bink";
        binkFormat.category = "video";
      }
    }

    // Add PNG input explicitly - FFmpeg otherwise treats both PNG and
    // APNG as the same thing.
    this.supportedFormats.push(Formats.PNG.builder("png").from());
    // the other way for webp
    this.supportedFormats.push(Formats.WEBP.builder("webp_anim").from());

    // "Encoder audio opus libopus"
    // "Muxer webm: vp8 vp9 av1 vorbis opus"
    const codecTypes = new Map<string, string>();
    const muxerCodecs = new Map<string, string[]>();
    this.#encoders = new Map();
    for (const line of (await this.execFFmpeg(["-h", "muxercodecs", "-hide_banner"])).split("\n")) {
      const encoder = line.match(/^Encoder (video|audio) (\S+) (\S+)$/);
      if (encoder) {
        codecTypes.set(encoder[2], encoder[1]);
        this.#encoders.set(encoder[2], encoder[3]);
      }
      const muxer = line.match(/^Muxer (\S+):(.*)$/);
      // merge same codecs
      if (muxer)
        muxerCodecs.set(muxer[1], [
          ...new Set([
            ...(muxerCodecs.get(muxer[1]) ?? []),
            ...muxer[2].split(" ").filter(Boolean),
          ]),
        ]);
    }
    for (const [muxer, { add = [], remove = [] }] of Object.entries(CODEC_PATCHES)) {
      const codecs = [...(muxerCodecs.get(muxer) ?? []), ...add];
      muxerCodecs.set(
        muxer,
        [...new Set(codecs)].filter((codec) => !remove.includes(codec) && codecTypes.has(codec)),
      );
    }
    for (const format of this.supportedFormats) {
      if (!format.to) continue;
      // formats like wmv stand for their own codecs, not whatever the container takes
      const codecs =
        format.format === format.internal ? (muxerCodecs.get(format.internal) ?? []) : [];
      format.options = FFmpegHandler.optionsFor(
        format,
        codecs.filter((codec) => codecTypes.get(codec) === "video"),
        codecs.filter((codec) => codecTypes.get(codec) === "audio"),
      );
    }

    this.ready = true;
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    if (booleanOption(ctx?.options, "splitChapters") && canSplitChapters(inputFormat, outputFormat))
      return this.#convertChapters(inputFiles, inputFormat, outputFormat, ctx);
    return this.doConvertWithArgs(inputFiles, inputFormat, outputFormat, undefined, ctx);
  }

  /** Each file on its own: one MP3 per chapter, or a single MP3 if it has no chapters. */
  async #convertChapters(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const outputs: FileData[] = [];
    for (const [i, file] of inputFiles.entries()) {
      const label = inputFiles.length > 1 ? ` (file ${i + 1} of ${inputFiles.length})` : "";
      const chapters = await splitChapters(this, file, inputFormat, ctx, label);
      // If there are no chapters, convert the whole file
      const parts =
        chapters ??
        (await this.doConvertWithArgs([file], inputFormat, outputFormat, undefined, ctx));
      outputs.push(...parts);
    }
    ctx?.progress("Done!", 1);
    return outputs;
  }

  async doConvertWithArgs(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    outputFormat: FileFormat,
    args?: string[],
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    await ctx?.checkpoint();

    const threads = String(Math.min(8, navigator.hardwareConcurrency));

    let forceFPS = 0;
    if (inputFormat.mime === "image/png" || inputFormat.mime === "image/jpeg") {
      forceFPS = inputFiles.length < 30 ? 1 : 30;
    }

    const direct = inputFiles.length === 1 && !forceFPS;

    const options = ctx?.options ?? {};
    // -2 keeps the aspect ratio and rounds to an even size, which most encoders need
    const filters =
      options.width || options.height
        ? [`scale=${options.width ?? -2}:${options.height ?? -2}`]
        : [];
    /** A later -vf replaces earlier ones, so every filter chain has to include the user's. */
    const vf = (...extra: string[]) => ["-vf", [...filters, ...extra].join(",")];

    const command = [
      "-hide_banner",
      "-nostdin",
      "-nostats",
      "-progress",
      "pipe:1",
      "-stats_period",
      "0.5",
      "-filter_threads",
      threads,
      ...(direct ? [] : ["-f", "concat", "-safe", "0"]),
      "-threads",
      threads,
      "-i",
      direct ? `file_0.${inputFormat.extension}` : "list.txt",
      "-f",
      outputFormat.internal,
    ];
    if (outputFormat.mime === "video/mp4") {
      command.push("-pix_fmt", "yuv420p");
    } else if (outputFormat.internal === "dvd") {
      command.push("-vf", "setsar=1", "-target", "ntsc-dvd", "-pix_fmt", "rgb24");
    } else if (outputFormat.internal === "vcd") {
      command.push("-vf", "scale=352:288,setsar=1", "-target", "pal-vcd", "-pix_fmt", "rgb24");
    } else if (outputFormat.internal === "asf") {
      command.push("-b:v", "15M", "-b:a", "192k");
    } else if (outputFormat.internal === "webp") {
      command.push("-loop", "0");
    }
    if (filters.length && !command.includes("-vf")) command.push(...vf());
    if (options.fps) command.push("-r", String(options.fps));
    if (options.videoCodec)
      command.push("-c:v", this.#encoders.get(options.videoCodec) ?? options.videoCodec);
    if (options.audioCodec)
      command.push("-c:a", this.#encoders.get(options.audioCodec) ?? options.audioCodec);
    if (options.videoBitrate) command.push("-b:v", `${options.videoBitrate}k`);
    if (options.audioBitrate) command.push("-b:a", `${options.audioBitrate}k`);
    if (options.sampleRate) command.push("-ar", String(options.sampleRate));
    if (options.channels) command.push("-ac", String(options.channels));
    // auto-fix arguments go last so that they win
    if (args) command.push(...args);
    command.push("-threads", threads);
    command.push("output");

    const preRun = (ffmpeg: FFmpegModule) => {
      let fileIndex = 0;
      let listString = "";
      ctx?.log(`Preparing ${inputFiles.length} input files...`);
      for (const file of inputFiles) {
        const entryName = `file_${fileIndex++}.${inputFormat.extension}`;
        ffmpeg.FS.writeFile(entryName, new Uint8Array(file.bytes));
        listString += `file '${entryName}'\n`;
        if (forceFPS) listString += `duration ${1 / forceFPS}\n`;
      }
      ffmpeg.FS.writeFile("list.txt", encode(listString));
    };

    let fileData: Uint8Array | string | undefined;

    const postRun = (ffmpeg: FFmpegModule) => {
      try {
        fileData = ffmpeg.FS.readFile("output");
      } catch {} // swallow
    };

    let duration: number | undefined;

    const log = (str: string, type: "stderr" | "stdout") => {
      if (!ctx) return;
      if (type === "stderr") {
        ctx.log(str, "debug");
        if (str.includes("Duration:")) {
          const parsed = str.split("Duration: ").at(1)?.split(",").at(0);
          if (parsed) duration = durationToSeconds(parsed);
        }
      } else if (type === "stdout") {
        if (str.includes("out_time=")) {
          const outTime = durationToSeconds(str.split("=").at(1) ?? "");
          if (!Number.isFinite(outTime)) return;
          if (duration && Number.isFinite(duration)) {
            ctx.progress("Transcoding...", outTime / duration);
          } else {
            ctx.progress(`Transcoding... (${outTime.toFixed(1)}s processed)`, (p) =>
              Math.min(0.95, p + 0.001),
            );
          }
        }
      }
    };

    ctx?.log(
      `Command: ffmpeg ${command.map((a) => (/[\s"'$&|;<>()*?]/.test(a) ? JSON.stringify(a) : a)).join(" ")}`,
    );

    const stdout = await this.execFFmpeg(command, { preRun, postRun, log, abort: ctx?.signal });

    await ctx?.checkpoint();

    if (stdout.includes("Conversion failed!\n")) {
      ctx?.log("Conversion failed, attempting auto-fix...", "warn");
      const oldArgs = args ?? [];
      if (stdout.includes(" not divisible by") && !oldArgs.includes("-vf")) {
        const division = stdout.split(" not divisible by ")[1].split(" ")[0];
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [
            ...oldArgs,
            ...vf(`pad=ceil(iw/${division})*${division}:ceil(ih/${division})*${division}`),
          ],
          ctx,
        );
      }
      const multipleOf = stdout.match(/width and height must be a multiple of (\d+)/);
      if (multipleOf && !oldArgs.includes("-vf")) {
        const division = multipleOf[1];
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [
            ...oldArgs,
            ...vf(`pad=ceil(iw/${division})*${division}:ceil(ih/${division})*${division}`),
          ],
          ctx,
        );
      }
      const validSize = stdout
        .match(/Valid sizes are ([^\n]*)/)?.[1]
        .match(/\d+x\d+/g)
        ?.pop();
      if (validSize && !oldArgs.includes("-s")) {
        const newSize = validSize;
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [...oldArgs, "-s", newSize],
          ctx,
        );
      }
      if (
        stdout.includes("does not support that sample rate, choose from (") &&
        !oldArgs.includes("-ar")
      ) {
        const acceptedBitrate = stdout
          .split("does not support that sample rate, choose from (")[1]
          .split(", ")[0];
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [...oldArgs, "-ar", acceptedBitrate],
          ctx,
        );
      }

      // GSM spits the same error for stereo so changing channels as well
      // e.g. GSM encoder: "Sample rate 8000Hz required for GSM, got (example)Hz"
      const gsmRate = stdout.match(/Sample rate (\d+)Hz required for GSM/);
      if (gsmRate && !(oldArgs.includes("-ar") && oldArgs.includes("-ac"))) {
        const newArgs = [...oldArgs];
        if (!oldArgs.includes("-ar")) {
          newArgs.push("-ar", gsmRate[1]);
        }
        if (!oldArgs.includes("-ac")) {
          newArgs.push("-ac", "1");
        }
        return this.doConvertWithArgs(inputFiles, inputFormat, outputFormat, newArgs, ctx);
      }

      // e.g. AMR encoders: "Only 8000Hz sample rate supported"
      const onlyRate = stdout.match(/Only (\d+)Hz sample rate supported/);
      if (onlyRate && !oldArgs.includes("-ar")) {
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [...oldArgs, "-ar", onlyRate[1]],
          ctx,
        );
      }
      if (stdout.includes("Only mono supported") && !oldArgs.includes("-ac")) {
        return this.doConvertWithArgs(
          inputFiles,
          inputFormat,
          outputFormat,
          [...oldArgs, "-ac", "1"],
          ctx,
        );
      }

      throw stdout;
    }

    let bytes: Uint8Array<ArrayBuffer>;

    ctx?.log("Reading output file...");

    if (!fileData || (fileData instanceof Uint8Array && fileData.length === 0)) {
      throw "FFmpeg failed to produce output file";
    }
    if (!(fileData instanceof Uint8Array)) {
      bytes = encode(fileData);
    } else {
      bytes = ownedBytes(fileData);
    }

    const name = changeExt(inputFiles[0].name, outputFormat.extension);

    ctx?.progress("Conversion complete!", 1);
    ctx?.log(`Successfully converted to ${name} (${bytes.length} bytes)`);

    return [{ bytes, name }];
  }
}

export default FFmpegHandler;
