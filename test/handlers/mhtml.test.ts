import { expect, test } from "bun:test";
import mhtmlHandler, { mhtmlToHtml } from "../../src/handlers/mhtml.ts";
import { detectFormats } from "../../src/detectFormat.ts";

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const PNG_BASE64 = PNG_BYTES.toBase64();
const BG_BYTES = new Uint8Array([137, 80, 78, 71, 4, 5, 6]);
const BG_BASE64 = BG_BYTES.toBase64();
const FONT_BYTES = new Uint8Array([119, 79, 70, 70, 7, 8]);
const FONT_BASE64 = FONT_BYTES.toBase64();

function chromeStyleMhtml(): Uint8Array {
  const boundary = "----WebKitFormBoundary7MA4YWxkTrZu0gW";
  const qpHtml = [
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>caf=C3=A9</title>',
    '<link rel="stylesheet" href="https://example.com/style.css">',
    '<script src="https://example.com/app.js"></script>',
    '<style>.inline{background:url("https://example.com/bg.png")}</style>',
    "</head><body>",
    '<img src="cid:part1.222@example.com" alt="do=',
    't">',
    '<img src="photo.png">',
    '<img srcset="https://example.com/bg.png 1x, cid:part1.222@example.com 2x">',
    '<a href="https://example.com/other">other</a>',
    '<div style="background-image: url(cid:part1.222@example.com)"></div>',
    "</body></html>",
  ].join("\r\n");
  const lines = [
    "From: <Saved by Blink>",
    "Snapshot-Content-Location: https://example.com/index.html",
    "Subject: example",
    "Date: Fri, 11 Dec 2026 00:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: multipart/related;",
    `\tboundary="${boundary}";`,
    '\ttype="text/html";',
    '\tstart="<part0.111@example.com>"',
    "",
    `--${boundary}`,
    "Content-Type: text/html",
    "Content-ID: <part0.111@example.com>",
    "Content-Location: https://example.com/index.html",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    qpHtml,
    `--${boundary}`,
    "Content-Type: text/css",
    "Content-ID: <part2.333@example.com>",
    "Content-Location: https://example.com/style.css",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    '@import "https://example.com/reset.css";',
    ".hero{background:url(cid:part1.222@example.com)}",
    `@font-face{font-family:x;src:url("https://example.com/font.woff2")}`,
    `--${boundary}`,
    "Content-Type: text/css",
    "Content-Location: https://example.com/reset.css",
    "Content-Transfer-Encoding: 7bit",
    "",
    "*{margin:0}",
    `--${boundary}`,
    "Content-Type: text/javascript",
    "Content-Location: https://example.com/app.js",
    "Content-Transfer-Encoding: 7bit",
    "",
    'console.log("hi");',
    `--${boundary}`,
    "Content-Type: image/png",
    "Content-ID: <part1.222@example.com>",
    "Content-Location: https://example.com/photo.png",
    "Content-Transfer-Encoding: base64",
    "",
    PNG_BASE64,
    `--${boundary}`,
    "Content-Type: image/png",
    "Content-Location: https://example.com/bg.png",
    "Content-Transfer-Encoding: base64",
    "",
    BG_BASE64,
    `--${boundary}`,
    "Content-Type: font/woff2",
    "Content-Location: https://example.com/font.woff2",
    "Content-Transfer-Encoding: base64",
    "",
    FONT_BASE64,
    `--${boundary}--`,
    "",
  ];
  return new TextEncoder().encode(lines.join("\r\n"));
}

test("mhtmlToHtml pools css, js and images from a Chrome-style archive", () => {
  const html = mhtmlToHtml(chromeStyleMhtml());

  // quoted-printable is decoded, including soft line breaks and UTF-8 sequences
  expect(html).toContain("<title>café</title>");
  expect(html).toContain('alt="dot"');

  // stylesheet link becomes an inline style, with its @import and url()s pooled
  expect(html).not.toContain("<link");
  expect(html).toContain("*{margin:0}");
  expect(html).toContain(`.hero{background:url("data:image/png;base64,${PNG_BASE64}")}`);
  expect(html).toContain(`url("data:font/woff2;base64,${FONT_BASE64}")`);

  // external script becomes inline code
  expect(html).toContain('console.log("hi");');
  expect(html).not.toContain('src="https://example.com/app.js"');

  // style element and style attribute urls are pooled
  expect(html).toContain(`.inline{background:url("data:image/png;base64,${BG_BASE64}")}`);
  expect(html).toContain(`url("data:image/png;base64,${PNG_BASE64}")`);

  // cid, absolute and relative image references (including srcset) are pooled
  expect(html).toContain(`<img src="data:image/png;base64,${PNG_BASE64}"`);
  expect(html).toContain(`src="data:image/png;base64,${PNG_BASE64}"`);
  expect(html).toContain(
    `srcset="data:image/png;base64,${BG_BASE64} 1x, data:image/png;base64,${PNG_BASE64} 2x"`,
  );
  expect(html).not.toContain("cid:");
  expect(html).not.toContain("https://example.com/bg.png");
  expect(html).not.toContain("https://example.com/photo.png");

  // ordinary navigation links are left alone
  expect(html).toContain('<a href="https://example.com/other">other</a>');
});

test("mhtmlToHtml unwraps message/rfc822 and picks the first HTML part", () => {
  const inner = [
    "MIME-Version: 1.0",
    'Content-Type: multipart/related; boundary="inner-boundary"',
    "",
    "--inner-boundary",
    "Content-Type: text/html; charset=utf-8",
    "Content-Location: https://example.org/page.html",
    "Content-Transfer-Encoding: base64",
    "",
    new TextEncoder().encode('<html><body><img src="dot.gif"></body></html>').toBase64(),
    "--inner-boundary",
    "Content-Type: image/gif",
    "Content-Location: https://example.org/dot.gif",
    "Content-Transfer-Encoding: base64",
    "",
    new Uint8Array([71, 73, 70, 38]).toBase64(),
    "--inner-boundary--",
  ].join("\r\n");
  const outer = [
    'Content-Type: multipart/mixed; boundary="outer-boundary"',
    "",
    "--outer-boundary",
    "Content-Type: message/rfc822",
    "",
    inner,
    "--outer-boundary--",
  ].join("\r\n");

  const html = mhtmlToHtml(new TextEncoder().encode(outer));
  expect(html).toContain('<img src="data:image/gif;base64,R0lGJg==">');
});

test("detects both .mhtml and .mht files", () => {
  const handler = new mhtmlHandler();
  expect(detectFormats({ name: "a.mhtml" }, handler.supportedFormats).map((f) => f.format)).toEqual(
    ["mhtml"],
  );
  expect(detectFormats({ name: "a.mht" }, handler.supportedFormats).map((f) => f.format)).toEqual([
    "mht",
  ]);
});

test("mhtmlToHtml rejects archives without an HTML part", () => {
  const noHtml = [
    'Content-Type: multipart/related; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "hello",
    "--b--",
  ].join("\r\n");
  expect(() => mhtmlToHtml(new TextEncoder().encode(noHtml))).toThrow(
    "No HTML part found in the MHTML file.",
  );
});

test("handler converts .mht input to a single .html file", async () => {
  const handler = new mhtmlHandler();
  await handler.init();
  const [inputFormat] = handler.supportedFormats.filter((format) => format.from);
  const [outputFormat] = handler.supportedFormats.filter((format) => format.to);
  expect(inputFormat.internal).toBe("mhtml");
  expect(outputFormat.internal).toBe("html");

  const files = await handler.doConvert(
    [{ name: "page.mht", bytes: chromeStyleMhtml() }],
    inputFormat,
    outputFormat,
  );
  expect(files.length).toBe(1);
  expect(files[0].name).toBe("page.html");
  const html = new TextDecoder().decode(files[0].bytes);
  expect(html).toContain(`data:image/png;base64,${PNG_BASE64}`);
  expect(html).not.toContain("cid:");
});
