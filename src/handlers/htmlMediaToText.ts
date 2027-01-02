import { BufferSource, Input, MP4, WEBM } from "mediabunny";
import { blobToCanvas, createCanvas } from "src/common/canvas.ts";
import { canvasToText } from "src/common/canvasToText.ts";
import { WorkerDOMParser } from "src/common/dom.ts";
import { renderPoster } from "src/common/videoPoster.ts";

function parseHtml(html: string) {
  return new WorkerDOMParser().parseFromString(html, "text/html");
}

function serializeHtml(document: Document) {
  // In linkedom this returns the whole HTML, also when there is no html tag.
  // oxlint-disable-next-line typescript/no-base-to-string
  return document.toString();
}

/** Reads a file embedded as `data:<mime>;base64,<data>`. */
function readDataUri(uri: string | null | undefined, type: "image" | "video") {
  const [header, base64] = (uri ?? "").split(";base64,");
  if (!header.startsWith(`data:${type}/`) || !base64) return undefined;
  return { mime: header.slice("data:".length), bytes: Uint8Array.fromBase64(base64) };
}

async function getVideoFrame(bytes: Uint8Array<ArrayBuffer>) {
  const input = new Input({ formats: [MP4, WEBM], source: new BufferSource(bytes) });
  try {
    const track = await input.getPrimaryVideoTrack();
    return track ? await renderPoster(track) : undefined;
  } finally {
    input.dispose();
  }
}

/** Replaces each embedded video with an image of one frame. */
export async function replaceVideosWithImages(html: string): Promise<string> {
  const document = parseHtml(html);
  const videos = document.querySelectorAll("video");
  if (!videos.length) return html;
  for (const video of videos) {
    const src = video.getAttribute("src") ?? video.querySelector("source")?.getAttribute("src");
    try {
      const file = readDataUri(src, "video");
      const frame = file && (await getVideoFrame(file.bytes));
      if (!frame) continue;
      const image = document.createElement("img");
      image.setAttribute("src", `data:image/jpeg;base64,${frame.toBase64()}`);
      video.replaceWith(image);
    } catch {
      // The browser can't decode this video, so leave it as it is.
    }
  }
  return serializeHtml(document);
}

/** Replaces each embedded image with a drawing made of text characters. */
export async function replaceImagesWithText(html: string): Promise<string> {
  const document = parseHtml(html);
  const images = document.querySelectorAll("img");
  if (!images.length) return html;
  const bundle = createCanvas();
  for (const image of images) {
    try {
      const file = readDataUri(image.getAttribute("src"), "image");
      if (!file) continue;
      await blobToCanvas(bundle, file.bytes, file.mime);
      const pre = document.createElement("pre");
      // Without a code element, Pandoc would turn the spaces into non-breaking ones.
      const code = document.createElement("code");
      code.textContent = canvasToText(bundle);
      pre.append(code);
      const figure = image.closest("figure");
      (figure ?? image).before(pre);
      // Pandoc still writes the image description or caption, so keep the image if it has one.
      if (!figure && !image.getAttribute("alt")) image.remove();
    } catch {
      // The browser can't decode this image, so leave it as it is.
    }
  }
  return serializeHtml(document);
}
