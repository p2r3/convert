import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import { FormatDefinition } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";
import { Category } from "src/Formats.ts";
import { ownedBytes } from "src/common/index.ts";
import { numberOption } from "src/Settings.ts";
import FFmpegHandler from "./FFmpeg.ts";

/** Audible-style audiobook in an MP4 container, usually with chapter markers. */
const M4B = new FormatDefinition("MPEG-4 Audiobook", "m4b", "m4b", "audio/mp4", Category.AUDIO);
const M4A = new FormatDefinition("MPEG-4 Audio", "m4a", "m4a", "audio/mp4", Category.AUDIO);
/** Not a real file format: a set of MP3s, one per chapter. */
const MP3_CHAPTERS = new FormatDefinition(
  "MP3, one file per chapter",
  "mp3-chapters",
  "mp3",
  "audio/mpeg",
  Category.AUDIO,
);

const DEFAULT_BITRATE = 64;
const DEFAULT_CHANNELS = 1;
/** Length of each part when a file has no chapter markers. */
const FALLBACK_PART_SECONDS = 15 * 60;

interface Chapter {
  start: number;
  end: number;
  title: string;
}

interface MediaInfo {
  title?: string;
  artist?: string;
  duration?: number;
  chapters: Chapter[];
}

/** Characters that are invalid in file names on Windows, macOS or FAT-formatted MP3 players. */
const safeName = (s: string) =>
  s
    // oxlint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80)
    .trim() || "Untitled";

const timeToSeconds = (t: string) =>
  t.split(":").reduce((total, part) => total * 60 + Number(part), 0);

/** Parses `ffmpeg -i` output: title/artist, duration and chapter list. */
export function parseMediaInfo(lines: string[]): MediaInfo {
  const info: MediaInfo = { chapters: [] };
  let section: "none" | "format" | "chapter" | "stream" = "none";
  for (const line of lines) {
    const chapter = line.match(/^\s+Chapter #\d+:\d+: start (-?[\d.]+), end (-?[\d.]+)/);
    if (chapter) {
      info.chapters.push({ start: Number(chapter[1]), end: Number(chapter[2]), title: "" });
      section = "chapter";
      continue;
    }
    if (/^\s+Stream #/.test(line)) section = "stream";
    else if (line.startsWith("Input #0")) section = "format";
    const duration = line.match(/^\s+Duration: ([\d:.]+)/);
    if (duration) info.duration = timeToSeconds(duration[1]);
    const tag = line.match(/^\s+(\w+)\s*: (.*)$/);
    if (!tag) continue;
    const [, key, value] = tag;
    if (section === "chapter" && key === "title") info.chapters.at(-1)!.title = value.trim();
    if (section === "format" && key === "title") info.title ??= value.trim();
    if (section === "format" && (key === "artist" || key === "album_artist"))
      info.artist ??= value.trim();
  }
  return info;
}

/** Turns chapter markers (or fixed-length parts, if there are none) into the files to make. */
export function planParts(info: MediaInfo): { parts: Chapter[]; fromChapters: boolean } {
  const parts = info.chapters
    .filter((c) => c.end - c.start >= 0.5)
    .map((c, i) => ({ ...c, title: c.title || `Chapter ${i + 1}` }));
  if (parts.length) return { parts, fromChapters: true };
  if (!info.duration) throw new Error("Couldn't read the length of this file.");
  for (let start = 0, n = 1; start < info.duration; start += FALLBACK_PART_SECONDS, n++) {
    parts.push({
      start,
      end: Math.min(start + FALLBACK_PART_SECONDS, info.duration),
      title: `Part ${n}`,
    });
  }
  return { parts, fromChapters: false };
}

class chapterSplitHandler implements FormatHandler {
  public readonly name = "chapterSplit";
  public supportedFormats: FileFormat[] = [
    M4B.builder("m4b").from(),
    M4A.builder("m4a").from(),
    MP3_CHAPTERS.builder("mp3-chapters")
      .options({ audioBitrate: true, channels: true, sampleRate: true })
      .to(),
  ];
  public ready = false;
  public abortable = true;

  /** Reuses the FFmpeg handler's wasm loader; only its execFFmpeg is used. */
  #ffmpeg = new FFmpegHandler();

  async init() {
    this.ready = true;
  }

  async #probe(file: FileData, inputName: string, ctx?: ConvertContext): Promise<MediaInfo> {
    const lines: string[] = [];
    await this.#ffmpeg.execFFmpeg(["-hide_banner", "-nostdin", "-i", inputName], {
      preRun: (ff) => ff.FS.writeFile(inputName, file.bytes),
      log: (str, type) => type === "stderr" && lines.push(str),
      abort: ctx?.signal,
    });
    return parseMediaInfo(lines);
  }

  async doConvert(
    inputFiles: FileData[],
    inputFormat: FileFormat,
    _outputFormat: FileFormat,
    ctx?: ConvertContext,
  ): Promise<FileData[]> {
    const bitrate = numberOption(ctx?.options, "audioBitrate") ?? DEFAULT_BITRATE;
    const channels = numberOption(ctx?.options, "channels") ?? DEFAULT_CHANNELS;
    const sampleRate = numberOption(ctx?.options, "sampleRate");
    const threads = String(Math.min(8, navigator.hardwareConcurrency || 4));
    const outputs: FileData[] = [];

    for (const [fileIndex, file] of inputFiles.entries()) {
      const fileLabel =
        inputFiles.length > 1 ? ` (file ${fileIndex + 1} of ${inputFiles.length})` : "";
      const inputName = `input.${inputFormat.extension}`;
      ctx?.progress(`Reading chapters${fileLabel}...`, 0);
      await ctx?.checkpoint();

      const info = await this.#probe(file, inputName, ctx);
      const { parts, fromChapters } = planParts(info);
      const title = info.title || file.name.replace(/\.[^.]+$/, "");
      const folder = safeName(info.artist ? `${info.artist} - ${title}` : title);
      const total = parts.reduce((sum, p) => sum + p.end - p.start, 0);
      const width = Math.max(2, String(parts.length).length);
      const kind = fromChapters ? "Chapter" : "Part";
      ctx?.log(
        fromChapters
          ? `Found ${parts.length} chapters in "${title}".`
          : `No chapter markers in "${title}", splitting into ${parts.length} parts of 15 minutes.`,
      );

      let done = 0;
      for (const [i, part] of parts.entries()) {
        await ctx?.checkpoint();
        const label = `${kind} ${i + 1} of ${parts.length}${fileLabel}: ${part.title}`;
        ctx?.progress(label, done / total);
        const outName = "output.mp3";
        let bytes: Uint8Array | undefined;
        // One ffmpeg run per chapter keeps memory to the input plus one chapter.
        await this.#ffmpeg.execFFmpeg(
          [
            "-hide_banner",
            "-nostdin",
            "-nostats",
            "-progress",
            "pipe:1",
            "-stats_period",
            "0.5",
            "-ss",
            part.start.toFixed(3),
            "-to",
            part.end.toFixed(3),
            "-i",
            inputName,
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-b:a",
            `${bitrate}k`,
            "-ac",
            String(channels),
            ...(sampleRate ? ["-ar", String(sampleRate)] : []),
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-id3v2_version",
            "3",
            "-metadata",
            `title=${part.title}`,
            "-metadata",
            `album=${title}`,
            ...(info.artist ? ["-metadata", `artist=${info.artist}`] : []),
            "-metadata",
            `track=${i + 1}/${parts.length}`,
            "-threads",
            threads,
            outName,
          ],
          {
            preRun: (ff) => ff.FS.writeFile(inputName, file.bytes),
            postRun: (ff) => {
              try {
                bytes = ff.FS.readFile(outName);
              } catch {}
            },
            log: (str, type) => {
              if (type === "stderr") return ctx?.log(str, "debug");
              const t = str.match(/^out_time=([\d:.]+)/);
              if (t) ctx?.progress(label, Math.min(1, (done + timeToSeconds(t[1])) / total));
            },
            abort: ctx?.signal,
          },
        );
        await ctx?.checkpoint();
        if (!bytes?.length)
          throw new Error(`FFmpeg produced no audio for ${kind.toLowerCase()} ${i + 1}.`);
        outputs.push({
          name: `${String(i + 1).padStart(width, "0")} - ${safeName(part.title)}.mp3`,
          path: folder,
          bytes: ownedBytes(bytes),
        });
        done += part.end - part.start;
      }
      ctx?.log(`Finished "${title}": ${parts.length} MP3 files.`);
    }

    ctx?.progress("Done!", 1);
    return outputs;
  }
}

export default chapterSplitHandler;
