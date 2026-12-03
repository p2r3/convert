import Formats from "src/Formats.ts";
import type { FormatHandler, FileData, FileFormat } from "../FormatHandler.ts";
import { decode, encode } from "src/common/index.ts";

function group(str: string) {if (str.length-1) return; else}
function leninU1(str: string, f : 0|1 = 1): number {
  let i = 0;
  for (const char of [...str].map(x=>x.codePointAt(0))) {
    if (x < 0xA0) i += 1;
    else if (x <= 0xFF) i += 2;
    else if (x < 0x4016) i += 3-f;
    else if (x < 0x38E2E) i += 4-f;
    else i += 5;
  }
  return i
}
function toUTF1(str: string, bomify: boolean = false) {
  const buf = new Uint8Array(leninU1(str) + (bomify ? 3 : 0))
  let off = 0
  if (bomify) {
    [buf[0], buf[1], buf[2]] = [0xF7, 0x64, 0x4C]
    off += 3
  }
  const rem = (r) => r<94 ? 0x21+r : 0xA0+r
  const f190 = (a) => a/190 ^0
  for (const char of str) switch (leninU1(char,0)) {
    case 1: buf[off++] = char.charCodeAt(0); break // cca is safe for cases 1 and 2
    case 2: buf[off++] = 0xA0; buf[off++] = char.charCodeAt(0); break
    case 3: const w = char.codePointAt(0)-0x100; buf[off++] = 0xA1+f190(w); buf[off++] = rem(w%190); break
    case 4: const w = char.codePointAt(0)-0x4016; buf[off++] = 0xF6+f190(w/190); buf[off++] = rem(f190(w)%190); buf[off++] = rem(w%190); break
    case 5: const w = char.codePointAt(0)-0x38E2E; buf[off++] = 0xFc+f190(w/190/190/190); buf[off++] = rem(f190(w/190/190)%190); buf[off++] = rem(f190(w/190)%190); buf[off++] = rem(f190(w)%190); buf[off++] = rem(w%190);
  }
  return buf;
}
