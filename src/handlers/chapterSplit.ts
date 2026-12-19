import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import type { ConvertContext } from "../ui/ProgressStore.js";
import Formats from "src/Formats.ts";
import { ownedBytes } from "src/common/index.ts";
import { numberOption } from "src/Settings.ts";
import FFmpegHandler from "./FFmpeg.ts";
import { getHandler } from "./index.ts";

// audiobooks are speech, so this is plenty and keeps the files small
const DEFAULT_BITRATE = 64;
const DEFAULT_CHANNELS = 1;

interface Chapter {
  start: number;
  end: number;
  title: string;
}

interface MediaInfo {
  title?: string;
  artist?: string;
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

/** Parses `ffmpeg -i` output: title/artist and chapter list. */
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

/** Drops empty chapters and names untitled ones. */
export function planChapters(info: MediaInfo): Chapter[] {
  const chapters = info.chapters
    .filter((c) => c.end - c.start >= 0.5)
    .map((c, i) => ({ ...c, title: c.title || `Chapter ${i + 1}` }));
  if (!chapters.length) throw new Error("This file has no chapter markers to split by.");
  return chapters;
}

class chapterSplitHandler implements FormatHandler {
  public readonly name = "chapterSplit";
  public supportedFormats: FileFormat[] = [
    Formats.M4B.builder("m4b").from(),
    Formats.M4A.builder("m4a").from(),
    Formats.MP3_CHAPTERS.builder("mp3-chapters")
      .options({ audioBitrate: true, channels: true, sampleRate: true })
      .to(),
  ];
  public ready = false;
  public abortable = true;

  #ffmpeg?: FFmpegHandler;

  /** Uses the shared FFmpeg handler, so its wasm module is only compiled once. */
  async init() {
    const ffmpeg = await getHandler("FFmpeg");
    if (!(ffmpeg instanceof FFmpegHandler)) throw new Error("FFmpeg handler is unavailable.");
    if (!ffmpeg.ready) await ffmpeg.init();
    this.#ffmpeg = ffmpeg;
    this.ready = true;
  }

  async #probe(
    ffmpeg: FFmpegHandler,
    file: FileData,
    inputName: string,
    ctx?: ConvertContext,
  ): Promise<MediaInfo> {
    const lines: string[] = [];
    await ffmpeg.execFFmpeg(["-hide_banner", "-nostdin", "-i", inputName], {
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
    const ffmpeg = this.#ffmpeg;
    if (!ffmpeg) throw new Error("Handler not initialized.");
    const bitrate = numberOption(ctx?.options, "audioBitrate") ?? DEFAULT_BITRATE;
    const channels = numberOption(ctx?.options, "channels") ?? DEFAULT_CHANNELS;
    const sampleRate = numberOption(ctx?.options, "sampleRate");
    const outputs: FileData[] = [];

    for (const [fileIndex, file] of inputFiles.entries()) {
      const fileLabel =
        inputFiles.length > 1 ? ` (file ${fileIndex + 1} of ${inputFiles.length})` : "";
      const inputName = `input.${inputFormat.extension}`;
      ctx?.progress(`Reading chapters${fileLabel}...`, 0);
      await ctx?.checkpoint();

      const info = await this.#probe(ffmpeg, file, inputName, ctx);
      const chapters = planChapters(info);
      const title = info.title || file.name.replace(/\.[^.]+$/, "");
      const folder = safeName(info.artist ? `${info.artist} - ${title}` : title);
      const total = chapters.reduce((sum, c) => sum + c.end - c.start, 0);
      const width = Math.max(2, String(chapters.length).length);
      ctx?.log(`Found ${chapters.length} chapters in "${title}".`);

      let done = 0;
      for (const [i, chapter] of chapters.entries()) {
        await ctx?.checkpoint();
        const label = `Chapter ${i + 1} of ${chapters.length}${fileLabel}: ${chapter.title}`;
        ctx?.progress(label, done / total);
        const outName = "output.mp3";
        let bytes: Uint8Array | undefined;
        // One ffmpeg run per chapter keeps memory to the input plus one chapter.
        await ffmpeg.execFFmpeg(
          [
            "-hide_banner",
            "-nostdin",
            "-nostats",
            "-progress",
            "pipe:1",
            "-stats_period",
            "0.5",
            "-ss",
            chapter.start.toFixed(3),
            "-to",
            chapter.end.toFixed(3),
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
            `title=${chapter.title}`,
            "-metadata",
            `album=${title}`,
            ...(info.artist ? ["-metadata", `artist=${info.artist}`] : []),
            "-metadata",
            `track=${i + 1}/${chapters.length}`,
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
        if (!bytes?.length) throw new Error(`FFmpeg produced no audio for chapter ${i + 1}.`);
        outputs.push({
          name: `${String(i + 1).padStart(width, "0")} - ${safeName(chapter.title)}.mp3`,
          path: folder,
          bytes: ownedBytes(bytes),
        });
        done += chapter.end - chapter.start;
      }
      ctx?.log(`Finished "${title}": ${chapters.length} MP3 files.`);
    }

    ctx?.progress("Done!", 1);
    return outputs;
  }
}

export default chapterSplitHandler;
