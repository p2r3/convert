import Formats from "src/Formats.ts";
import type { FormatHandler, FileData, FileFormat } from "../FormatHandler.ts";
import { decode, encode } from "src/common/index.ts";
import { toUTF1, fromUTF1, toUTF7, fromUTF7 } from "./xtencode/extraUTF.ts";
/* oxfmt-ignore */ import { encodeUTF8Mod, decodeUTF8Mod, encodeUTFEBCDIC, decodeUTFEBCDIC } from "./xtencode/extraUTF.ts";
import { encodeUTF5, decodeUTF5, encodeUTF6, decodeUTF6 } from "./xtencode/extraUTF.ts";

function hasPrefix(bytes: Uint8Array, prefix: number[]) {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[i] !== prefix[i]) return false;
  return true;
}

function decodeUTF32(bytes: Uint8Array, littleEndian: boolean) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let out = "";
  for (let i = 0; i + 4 <= dv.byteLength; i += 4) {
    const cp = dv.getUint32(i, littleEndian);
    out += String.fromCodePoint(cp);
  }
  return out;
}

function decodeUTF16(bytes: Uint8Array, littleEndian: boolean) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let out = "";
  for (let i = 0; i + 2 <= dv.byteLength;) {
    const w1 = dv.getUint16(i, littleEndian);
    i += 2;
    const w2 = i + 2 <= dv.byteLength ? dv.getUint16(i, littleEndian) : -1;
    if (w1 >= 0xd800 && w1 <= 0xdbff && w2 >= 0xdc00 && w2 <= 0xdfff) {
      i += 2;
      const cp = (((w1 - 0xd800) << 10) | (w2 - 0xdc00)) + 0x10000;
      out += String.fromCodePoint(cp);
    } else {
      out += String.fromCharCode(w1);
    }
  }
  return out;
}

function encodeUTF16(str: string, littleEndian: boolean, addBOM = false) {
  const codepoints = Array.from(str);
  // JavaScript string length counts UTF-16 code units, including surrogate pairs.
  const buf = new ArrayBuffer(str.length * 2 + (addBOM ? 2 : 0));
  const dv = new DataView(buf);
  let offset = 0;
  if (addBOM) {
    dv.setUint16(0, littleEndian ? 0xff_fe : 0xfe_ff, false);
    offset += 2;
  }
  for (const ch of codepoints) {
    const cp = ch.codePointAt(0) || 0;
    if (cp <= 0xffff) {
      dv.setUint16(offset, cp, littleEndian);
      offset += 2;
    } else {
      const v = cp - 0x10000;
      const hi = 0xd800 + (v >> 10);
      const lo = 0xdc00 + (v & 0x3ff);
      dv.setUint16(offset, hi, littleEndian);
      dv.setUint16(offset + 2, lo, littleEndian);
      offset += 4;
    }
  }
  return new Uint8Array(buf, 0, offset);
}

function encodeUTF32(str: string, littleEndian: boolean, addBOM = false) {
  const codepoints = Array.from(str, (ch) => ch.codePointAt(0) || 0);
  const buf = new ArrayBuffer(codepoints.length * 4 + (addBOM ? 4 : 0));
  const dv = new DataView(buf);
  let offset = 0;
  if (addBOM) {
    dv.setUint32(0, 0x00_00_fe_ff, littleEndian);
    offset += 4;
  }
  for (const cp of codepoints) {
    dv.setUint32(offset, cp, littleEndian);
    offset += 4;
  }
  return new Uint8Array(buf, 0, offset);
}

function decodeUsingTextDecoder(bytes: Uint8Array, label: string) {
  try {
    // TextDecoder labels are typically 'utf-8', 'utf-16le', 'utf-16be', etc.
    // Not all environments support utf-16 labels, so fall back if needed.
    const dec = new TextDecoder(label);
    return dec.decode(bytes);
  } catch {
    // fallback
    return decode(bytes);
  }
}

export default class textEncodingHandler implements FormatHandler {
  public readonly name = "textEncoding";
  public supportedFormats = [
    Formats.TEXT.builder("txt").lossless().fromTo(), // May or may not have BOM depending on browser
    Formats.TEXT_UTF8_NO_BOM.builder("utf8NB").lossless().to(), // In case the broeser defaults to with BOM, we can choose to force BOMless UTF-8.
    Formats.TEXT_UTF8_BOM.builder("utf8WB").lossless().to(), // UTF8 with forced BOM.
    Formats.TEXT_UTF16LE.builder("utf16le").lossless().fromTo(),
    Formats.TEXT_UTF16BE.builder("utf16be").lossless().fromTo(),
    Formats.TEXT_UTF32LE.builder("utf32le").lossless().fromTo(),
    Formats.TEXT_UTF32BE.builder("utf32be").lossless().fromTo(),
    Formats.TEXT_UTF1.builder("utf1").lossless().fromTo(),
    Formats.TEXT_UTF7.builder("utf7").lossless().fromTo(),
    Formats.TEXT_UTF8_MOD.builder("utf8Mod").lossless().fromTo(),
    Formats.TEXT_UTF_EBCDIC.builder("utfebcdic").lossless().fromTo(),
    Formats.TEXT_UTF5.builder("utf5").lossless().fromTo(),
    Formats.TEXT_UTF6.builder("utf6").lossless().fromTo(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(inputFiles: FileData[], inputFormat: FileFormat, outputFormat: FileFormat) {
    const results: FileData[] = [];
    for (const file of inputFiles) {
      const inBytes = file.bytes;
      let text = "";

      // Determine input encoding: prefer inputFormat.internal when present
      const inf = inputFormat.internal;
      if (inf === "utf8NB") {
        text = decodeUsingTextDecoder(inBytes, "utf-8");
      } else if (inf === "utf8WB") {
        text = decodeUsingTextDecoder(inBytes.subarray(3), "utf-8");
      } else if (inf === "utf16le") {
        text = decodeUTF16(inBytes, true);
      } else if (inf === "utf16be") {
        text = decodeUTF16(inBytes, false);
      } else if (inf === "utf32le") {
        text = decodeUTF32(inBytes, true);
      } else if (inf === "utf32be") {
        text = decodeUTF32(inBytes, false);
      } else if (inf == "utf1") {
        text = fromUTF1(inBytes);
      } else if (inf == "utf7") {
        text = fromUTF7(inBytes);
      } else if (inf == "utf8Mod") {
        text = decodeUTF8Mod(inBytes);
      } else if (inf == "utfebcdic") {
        text = decodeUTFEBCDIC(inBytes);
      } else if (inf == "utf5") {
        text = decodeUTF5(inBytes);
      } else if (inf == "utf6") {
        text = decodeUTF6(inBytes);
      } else {
        // Try BOM detection
        if (hasPrefix(inBytes, [0xef, 0xbb, 0xbf])) {
          text = decodeUsingTextDecoder(inBytes.subarray(3), "utf-8");
        } else if (hasPrefix(inBytes, [0xff, 0xfe, 0x00, 0x00])) {
          text = decodeUTF32(inBytes.subarray(4), true);
        } else if (hasPrefix(inBytes, [0x00, 0x00, 0xfe, 0xff])) {
          text = decodeUTF32(inBytes.subarray(4), false);
        } else if (hasPrefix(inBytes, [0xff, 0xfe])) {
          text = decodeUTF16(inBytes.subarray(2), true);
        } else if (hasPrefix(inBytes, [0xfe, 0xff])) {
          text = decodeUTF16(inBytes.subarray(2), false);
        } else if (hasPrefix(inBytes, [0xf7, 0x64, 0x4c])) {
          text = fromUTF1(inBytes.subarray(3));
        } else if (
          hasPrefix(inBytes, [0x2b, 0x2f, 0x76]) &&
          [0x38, 0x39, 0x2b, 0x2f].includes(inBytes[3]) // UTF-7 technically has several possible BOMs so
        ) {
          text = fromUTF7(inBytes).replace(/^﻿/, "");
        } else if (hasPrefix(inBytes, [0xf1, 0xbf, 0xb7, 0xbf])) {
          text = decodeUTF8Mod(inBytes.subarray(4));
        } else if (hasPrefix(inBytes, [0xdd, 0x73, 0x66, 0x73])) {
          text = decodeUTFEBCDIC(inBytes.subarray(4));
        } else if (hasPrefix(inBytes, [0x56, 0x45, 0x46, 0x46])) {
          text = decodeUTF5(inBytes.subarray(4));
        } else if (
          hasPrefix(inBytes, [0x76, 0x55, 0x56, 0x56]) ||
          ([0x79, 0x7a].includes(inBytes[0]) &&
            hasPrefix(inBytes.subarray(1), [0x76, 0x55, 0x56, 0x56]))
        ) {
          text = decodeUTF6(inBytes); // genuinely best way is just to let the built-in bom handling do its thing
        } else {
          // default to utf-8
          text = decodeUsingTextDecoder(inBytes, "utf-8");
        }
      }

      if (text.startsWith("\uFEFF")) text = text.slice(1); // not sure if we need it said this way considering how utf-7 was handled

      // Now encode to output format
      const outf = (outputFormat && outputFormat.internal) || "utf8NB";
      let outBytes: Uint8Array<ArrayBuffer>;
      if (outf === "utf8NB") {
        const utf8Bytes = encode(text);
        if (utf8Bytes.length >= 3 && hasPrefix(utf8Bytes, [0xef, 0xbb, 0xbf])) {
          // has BOM, remove it
          outBytes = utf8Bytes.subarray(3);
        } else {
          // Already without BOM, just use it as is
          outBytes = utf8Bytes;
        }
      } else if (outf === "utf8WB") {
        const utf8Bytes = encode(text);
        if (utf8Bytes.length >= 3 && hasPrefix(utf8Bytes, [0xef, 0xbb, 0xbf])) {
          // already has BOM, don't add another
          outBytes = utf8Bytes;
        } else {
          const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
          outBytes = new Uint8Array(bom.length + utf8Bytes.length);
          outBytes.set(bom, 0);
          outBytes.set(utf8Bytes, bom.length);
        }
      } else if (outf === "utf16le") {
        outBytes = encodeUTF16(text, true, true);
      } else if (outf === "utf16be") {
        outBytes = encodeUTF16(text, false, true);
      } else if (outf === "utf32le") {
        outBytes = encodeUTF32(text, true, true);
      } else if (outf === "utf32be") {
        outBytes = encodeUTF32(text, false, true);
      } else if (outf == "utf1") {
        outBytes = toUTF1(text);
      } else if (outf == "utf7") {
        outBytes = toUTF7(text, { asBytes: true });
      } else if (outf == "utf8Mod") {
        outBytes = encodeUTF8Mod(text);
      } else if (outf == "utfebcdic") {
        outBytes = encodeUTFEBCDIC(text);
      } else if (outf == "utf5") {
        outBytes = encodeUTF5(text);
      } else if (outf == "utf6") {
        outBytes = encodeUTF6(text);
      } else {
        outBytes = encode(text);
      }

      results.push({ name: file.name, bytes: outBytes });
    }
    return results;
  }
}
