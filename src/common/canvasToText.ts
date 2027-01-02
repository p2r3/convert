import { imageToText, rgbaToGrayscale } from "built/image-to-txt/src/convert.ts";
import type { CanvasBundle } from "./canvas.ts";

/** Draws the canvas with text characters. */
export function canvasToText({ canvas, canvasCtx }: CanvasBundle): string {
  const pixels = canvasCtx.getImageData(0, 0, canvas.width, canvas.height);
  return imageToText({
    width() {
      return pixels.width;
    },
    height() {
      return pixels.height;
    },
    getPixel(x: number, y: number) {
      const index = (y * pixels.width + x) * 4;
      return rgbaToGrayscale(
        pixels.data[index] / 255,
        pixels.data[index + 1] / 255,
        pixels.data[index + 2] / 255,
        pixels.data[index + 3] / 255,
      );
    },
  });
}
