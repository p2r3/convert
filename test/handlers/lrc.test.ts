import { expect, test } from "bun:test";
import LrcHandler from "../../src/handlers/lrc.ts";
import TextEncodingHandler from "../../src/handlers/textEncoding.ts";

const handler = new LrcHandler();
const [lrc, txt] = handler.supportedFormats;

test("LRC to plain text preserves timestamps, metadata, BOM and line endings", async () => {
  expect(lrc).toMatchObject({ from: true, to: false, category: "text" });
  expect(txt).toMatchObject({ from: false, to: true, lossless: true });
  const bytes = new TextEncoder().encode("\uFEFF[ar:Test]\r\n[00:01.20]नमस्ते\r\n");
  const second = new TextEncoder().encode("[00:02.00]Test\n");
  const files = await handler.doConvert(
    [
      { name: "one.en.LRC", bytes },
      { name: "two.lrc", bytes: second },
    ],
    lrc,
    txt,
  );
  expect(files).toEqual([
    { name: "one.en.txt", bytes },
    { name: "two.txt", bytes: second },
  ]);
});

test("LRC to an explicit encoding converts the contents and uses a txt extension", async () => {
  const bytes = new TextEncoder().encode("[00:01.00]Test");
  const files = await handler.doConvert([{ name: "sample.lrc", bytes }], lrc, txt);
  const encoding = new TextEncodingHandler();
  const utf16 = encoding.supportedFormats.find((f) => f.internal === "utf16le")!;
  const [file] = await encoding.doConvert(files, txt, utf16);
  expect(file.name).toBe("sample.txt");
  expect(new TextDecoder("utf-16le").decode(file.bytes)).toBe("[00:01.00]Test");
});
