import { beforeAll, expect, test } from "bun:test";
import {
  ImageMagick,
  initializeImageMagick,
  MagickColor,
  MagickFormat,
} from "@imagemagick/magick-wasm";
import Formats from "../../src/Formats.ts";
import ImageMagickHandler from "../../src/handlers/ImageMagick.ts";

beforeAll(async () => {
  const wasm = Bun.file(import.meta.resolveSync("@imagemagick/magick-wasm/magick.wasm"));
  await initializeImageMagick(await wasm.bytes());
});

for (const output of [
  Formats.JPEG.builder(MagickFormat.Jpeg).to(),
  Formats.BMP.builder(MagickFormat.Bmp2).to(),
  Formats.BMP.builder(MagickFormat.Bmp3).to(),
  Formats.BMP.builder(MagickFormat.Bmp).to(),
]) {
  test(`PNG to ${output.internal} preserves alpha or blends onto white`, async () => {
    const bytes = ImageMagick.read(new MagickColor("#00000080"), 16, 16, (image) =>
      image.write(MagickFormat.Png, (data) => data.slice()),
    );
    const [result] = await new ImageMagickHandler().doConvert(
      [{ name: "half-transparent.png", bytes }],
      Formats.PNG.builder(MagickFormat.Png).from(),
      output,
    );
    const pixel = ImageMagick.read(result.bytes, (image) =>
      image.getPixels((pixels) => pixels.toByteArray(0, 0, 1, 1, "RGBA")),
    );
    const expected = output.internal === MagickFormat.Bmp ? [0, 0, 0, 128] : [127, 127, 127, 255];
    expect(pixel).toEqual(new Uint8Array(expected));
  });
}
