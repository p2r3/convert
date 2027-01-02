import { afterAll, expect, test } from "bun:test";
import { replaceImagesWithText } from "../../src/handlers/htmlMediaToText.ts";

// Bun has no canvas, so use a fake one where every image is white and 32×24 pixels.
const { OffscreenCanvas, createImageBitmap } = globalThis;
Object.assign(globalThis, {
  OffscreenCanvas: class {
    getContext() {
      return {
        drawImage() {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4).fill(255),
        }),
      };
    }
  },
  createImageBitmap: async (blob: Blob) => {
    if (blob.type !== "image/png") throw new Error("Can't decode this image");
    return { width: 32, height: 24, close() {} };
  },
});
afterAll(() => {
  Object.assign(globalThis, { OffscreenCanvas, createImageBitmap });
});

test("draws embedded images with characters and keeps the text around them", async () => {
  const html = '<p>before</p><img src="data:image/png;base64,AAAA"><p>after</p>';
  expect(await replaceImagesWithText(html)).toBe(
    "<p>before</p><pre><code>@@\n</code></pre><p>after</p>",
  );
});

test("keeps image descriptions and captions", async () => {
  const image = '<img src="data:image/png;base64,AAAA" alt="a cat">';
  const figure = `<figure>${image}<figcaption>My cat</figcaption></figure>`;
  const text = "<pre><code>@@\n</code></pre>";
  expect(await replaceImagesWithText(image)).toBe(text + image);
  expect(await replaceImagesWithText(figure)).toBe(text + figure);
});

test("leaves images it can't read as they are", async () => {
  const html = '<img src="cat.png"><img src="data:image/heic;base64,AAAA">';
  expect(await replaceImagesWithText(html)).toBe(html);
});
