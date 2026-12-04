import Formats from "src/Formats.ts";
import type { FormatHandler, FileData, FileFormat } from "src/FormatHandler.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";
import { decode, encode } from "src/common/index.ts";

function leninU1(str: string): number {
  let i = 0;
  for (const char of [...str].map(x=>x.codePointAt(0))) {
    if (x < 0xA0) i += 1;
    else if (x < 0x4016) i += 2;
    else if (x < 0x38E2E) i += 3;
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
  const f190: (number)=>number = (a) => a/190 ^0
  let w: number; for (const char of str) switch (leninU1(char,0)) {
    case 1: buf[off++] = char.charCodeAt(0); break // cca is safe for at least this case
    // @ts-ignore: can fall through
    case 2: w = char.codePointAt(0)-0x100; if (char.charCodeAt(0)<=0o177) {buf[off++] = 0xA0; buf[off++] = char.charCodeAt()}
    // @ts-expect-error: not sure if this is wrong.
    case 2: buf[off++] = 0xA1+f190(w); buf[off++] = rem(w%190); break
    case 3: w = char.codePointAt(0)-0x4016; buf[off++] = 0xF6+f190(w/190); buf[off++] = rem(f190(w)%190); buf[off++] = rem(w%190); break
    case 5: w = char.codePointAt(0)-0x38E2E; buf[off++] = 0xFC+f190(w/190/190/190); buf[off++] = rem(f190(w/190/190)%190); buf[off++] = rem(f190(w/190)%190); buf[off++] = rem(f190(w)%190); buf[off++] = rem(w%190);
  }
  return buf;
}
function fromUTF1(bytes: Uint8Array) {
  let run = 0;
  let res = "";
  let cur = 0;
  const idx: (number)=>number = (c) => c&0x80 ? c-0xA0 : c-0x21
  for (const byte of bytes) {if (run) {
    if ((byte & 0x7F) < 0x20 || !(byte - 0x20 && byte - 0x7F)) throw new RangeError("input UTF-1 bytestring is (probably) malformed.");
    if (!(byte - 1 || byte & 0x80)) console.warn(`overlong encoding of &#${byte}; detected. if i could log this more visibly i would.`);
    cur += Math.pow(190,--run)*idx(byte)
    if (!run) {res += String.fromCodePoint(cur); cur = 0}
  } else switch (true) {
    case x <  0xA0: res += String.fromCharCode(x); break
    case x <= 0xF5: cur = 190*(x-0xA0); run = 1; break
    case x <= 0xFB: cur = 190*190*(x-0xF5); run = 2; break
    case x <= 0xFF: cur = 190*190*190*(x-0xFB); run = 3; break
    default: cur = 190*190*190*190*(x-0xFF) && (() => {throw new InternalError("something is terribly wrong.")})()
  }} return res;
}
export function {toUTF1, fromUTF1} // fun fact, the 1 is from when it was by bytes instead of bits. another example of which would be UCS-2, the precursor to UTF-16.
export function {toUTF7, fromUTF7}

function U7encode(binp: bigint) {
  if (binp < 0) return ""; // sentinel
  const qui = Math.ceil(Math.log2(Number(binp))); if (!qui.isFinite) return "+A-"; // qui & when binp === 0n
  let numeri = binp<<(6n-BigInt(qui)%6n);
  const Ui6A = []; while (numeri) Ui6A.unshift(Number(numeri % 64n)) && (numeri>>=6n);
  const b64a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  return "+"+Ui6A.reduce((a,i) => a+b64a[i],"")+"-";
}

function toUTF7(str: string, withbom: boolean|Record<string,boolean> = false, {useO=false,xwb=false,asBytes=false}: Record<string,boolean>) {
  // first: a few notes.
  // because utf-7 is very stringable, the input and output for both ends are always (string) => string
  // any use of .getCharCode() instead of .getCodePoint() is intentional, because UTF-7 can only directly encode charcodes.
  const direct = /[A-Za-z0-9'(),-.\/:?]/
  const optional = /[!-&*;<=>@[]^_`{|}]/
  if (typeof withbom === "object") var {xwb:withbom,useO,asBytes} = withbom;
  let str7 = ""
  if (withbom) str7 += U7encode(65279n)
  let abc = -1n
  for (const char of str) {
    if (direct.test(char) || (useO && optional.test(char))) {str7 += U7encode(abc)+char; abc = -1n; continue;}
    else {
      if (abc < 0) abc = 0n;
      for (;;) {} // in-progress
    }
  }
}
