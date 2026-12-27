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

function batchInputs() {
  return ["black", "white"].map((color) => ({
    name: `sample.${color}.png`,
    bytes: ImageMagick.read(new MagickColor(color), 16, 16, (image) =>
      image.write(MagickFormat.Png, (data) => data.slice()),
    ),
  }));
}

test("PNG to JPEG returns each input with its own name and pixels", async () => {
  const files = await new ImageMagickHandler().doConvert(
    batchInputs(),
    Formats.PNG.builder(MagickFormat.Png).from(),
    Formats.JPEG.builder(MagickFormat.Jpeg).to(),
  );
  expect(files.map((file) => file.name)).toEqual(["sample.black.jpg", "sample.white.jpg"]);
  const pixels = files.map((file) =>
    ImageMagick.read(file.bytes, (image) =>
      image.getPixels((p) => p.toByteArray(0, 0, 1, 1, "R")?.[0]),
    ),
  );
  expect(pixels).toEqual([0, 255]);
});

test("PNG to GIF keeps both inputs in one animation", async () => {
  const files = await new ImageMagickHandler().doConvert(
    batchInputs(),
    Formats.PNG.builder(MagickFormat.Png).from(),
    Formats.GIF.builder(MagickFormat.Gif).to(),
  );
  expect(files).toHaveLength(1);
  expect(ImageMagick.readCollection(files[0].bytes, (frames) => frames.length)).toBe(2);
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
