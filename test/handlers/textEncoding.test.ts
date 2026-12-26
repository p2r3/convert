import { expect, test } from "bun:test";
import TextEncodingHandler from "../../src/handlers/textEncoding.ts";

const handler = new TextEncodingHandler();
const format = (id: string) => handler.supportedFormats.find((f) => f.internal === id)!;

test("LRC to plain text preserves timestamps, metadata, BOM and line endings", async () => {
  const lrc = format("lrc");
  expect(lrc).toMatchObject({ from: true, to: false, category: "text" });
  const bytes = new TextEncoder().encode("\uFEFF[ar:Test]\r\n[00:01.20]नमस्ते\r\n");
  const second = new TextEncoder().encode("[00:02.00]Test\n");
  const files = await handler.doConvert(
    [
      { name: "one.en.LRC", bytes },
      { name: "two.lrc", bytes: second },
    ],
    lrc,
    format("txt"),
  );
  expect(files).toEqual([
    { name: "one.en.txt", bytes },
    { name: "two.txt", bytes: second },
  ]);
});

test("LRC to an explicit encoding converts the contents and uses a txt extension", async () => {
  const bytes = new TextEncoder().encode("[00:01.00]Test");
  const [file] = await handler.doConvert(
    [{ name: "sample.lrc", bytes }],
    format("lrc"),
    format("utf16le"),
  );
  expect(file.name).toBe("sample.txt");
  expect(new TextDecoder("utf-16le").decode(file.bytes)).toBe("[00:01.00]Test");
});
