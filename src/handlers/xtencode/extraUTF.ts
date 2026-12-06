// import Formats from "src/Formats.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

function leninU1(str: string): number {
  let i = 0;
  for (const char of Array.from(str, (x) => x.codePointAt(0))) {
    if (typeof char != "number") throw new SyntaxError("you're sparser than i expected.");
    if (char < 0xa0) i += 1;
    else if (char < 0x4016) i += 2;
    else if (char < 0x38e2e) i += 3;
    else i += 5;
  }
  return i;
}
function toUTF1(str: string, bomify: boolean = false) {
  const buf = new Uint8Array(leninU1(str) + (bomify ? 3 : 0));
  let off = 0;
  if (bomify) {
    [buf[0], buf[1], buf[2]] = [0xf7, 0x64, 0x4c];
    off += 3;
  }
  // oxlint-disable unicorn/consistent-function-scoping
  const rem = (r: number) => (r < 94 ? 0x21 + r : 0xa0 + r);
  const f190 = (a: number) => (a / 190) ^ 0;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ward exists solely because i know it's safe but ts doesn't lol
  const ward = (c: string, o: number) => (c.codePointAt(0) as number) - o;
  // oxlint-enable unicorn/consistent-function-scoping
  let w: number;
  for (const char of str)
    switch (leninU1(char)) {
      case 1:
        buf[off++] = char.charCodeAt(0);
        break; // cca is safe for at least this case
      case 2:
        w = ward(char, -0x100);
        // eslint-disable no-unused-expressions
        if (w < 0) {
          (buf[off++] = 0xa0 + f190(w)) && (buf[off++] = w+0x100); // oxfmt-ignore
        } else {
          (buf[off++] = 0xa1 + f190(w)) && (buf[off++] = rem(w % 190)); // oxfmt-ignore
        }
        // eslint-enable no-unused-expressions
        break;
      case 3:
        w = ward(char, 0x4016);
        buf[off++] = 0xf6 + f190(w / 190);
        buf[off++] = rem(f190(w) % 190);
        buf[off++] = rem(w % 190);
        break;
      case 5:
        w = ward(char, 0x38e2e);
        buf[off++] = 0xfc + f190(w / 190 / 190 / 190); buf[off++] = rem(f190(w / 190 / 190) % 190); // oxfmt-ignore
        buf[off++] = rem(f190(w / 190) % 190); buf[off++] = rem(f190(w) % 190); buf[off++] = rem(w % 190); // oxfmt-ignore
    }
  return buf;
}
function fromUTF1(bytes: Uint8Array, ctx?: ConvertContext) {
  let run = 0;
  let res = "";
  let cur = 0;
  // oxlint-disable-next-line unicorn/consistent-function-scoping
  const idx = (c: number) => (c & 0x80 ? c - 0xa0 : c - 0x21);
  for (const byte of bytes) {
    if (run) {
      if ((byte & 0x7f) < 0x20 || !(byte - 0x20 && byte - 0x7f))
        throw new RangeError("input UTF-1 bytestring is (probably) malformed.");
      if (!(byte - 1 || byte & 0x80)) ctx?.log(`overlong encoding of &#${byte}; detected.`, "warn");
      cur += Math.pow(190, --run) * idx(byte);
      if (!run) {res += String.fromCodePoint(cur); cur = 0;} // oxfmt-ignore
    } else
      switch (true) {
        case byte < 0xa0:
          res += String.fromCharCode(byte); break // oxfmt-ignore
        case byte <= 0xf5:
          cur = 190 * (byte - 0xa0); run = 1; break // oxfmt-ignore
        case byte <= 0xfb:
          cur = 190 * 190 * (byte - 0xf5); run = 2; break // oxfmt-ignore
        case byte <= 0xff:
          cur = 190 * 190 * 190 * (byte - 0xfb); run = 3; break // oxfmt-ignore
        default:
          ctx?.log(`the volume is ${190 * 190 * 190 * 190 * (byte - 0xff)}`, "debug");
          throw new Error("something is terribly wrong.");
      }
  }
  return res;
}
export { toUTF1, fromUTF1 }; // fun fact, the 1 is from when it was by bytes instead of bits. another example of which would be UCS-2, the precursor to UTF-16.
export { toUTF7, fromUTF7 }; // fun fact, the 7 is by bits like utf-8, and it's because this was built so older mailers which are 7-bit like ASCII could represent stuff.

const b64a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function U7encode(binp: bigint, exzr = 0) {
  if (binp < 0) return ""; // sentinel
  if (!binp) return "+" + "A".repeat(Math.ceil((exzr * 16) / 6)) + "-";
  const qui = 6 - (binp.toString(0b10).length % 6);
  let numeri = binp << BigInt(qui % 6);
  // eslint-disable no-unused-expressions
  const Ui6A: number[] = [];
  while (numeri) Ui6A.unshift(Number(numeri % 64n)) && (numeri >>= 6n);
  // eslint-enable no-unused-expressions
  return "+" + Ui6A.reduce((a, i) => a + b64a[i], "") + "-";
}
function toUTF7(str: string, c: { useO: boolean; withbom: boolean; asBytes: true }): Uint8Array;
function toUTF7(str: string, c: { useO: boolean; withbom: boolean; asBytes: false }): string;
function toUTF7(
  str: string,
  c: { useO: boolean; withbom: boolean; asBytes: boolean },
): Uint8Array | string {
  // first: a few notes.
  // because utf-7 is very stringable, the input and output for both ends are always (string) => string
  // any use of .getCharCode() instead of .getCodePoint() is intentional, because UTF-7 can only directly encode charcodes.
  const direct = /[A-Za-z,-9'():?]/;
  const optional = /[!-&*;->@[\]-`{|}]/;
  let str7 = "";
  if (c?.withbom) str7 += U7encode(65279n);
  /* oxfmt-ignore */ let abc = -1n, dieu = 0n /* oxfmt-ignore */,
    hz = 0,
    pm = false;
  for (const char of str) {
    if (direct.test(char) || (c?.useO && optional.test(char)) || (pm = char == "+")) {
      str7 += U7encode(abc, hz) + pm ? "+-" : char;
      abc = -1n;
      continue;
    } else {
      if (abc < 0) abc = 0n;
      if (!abc && !char.charCodeAt(0)) ++hz;
      abc += BigInt(char.charCodeAt(0)) << (dieu++ << 4n);
    }
  }
  return c?.asBytes ? new Uint8Array(Array.from(str7, (x) => x.charCodeAt(0))) : str7;
  // i couldn't find any way other than overloading to get this to type nicely.
}

function fromUTF7(u7: Uint8Array | string, ctx?: ConvertContext): string {
  if (typeof u7 != "string") {
    try {u7 = String.fromCharCode(...u7)} // oxfmt-ignore
    catch (e) {if (e instanceof Error) ctx?.log(e?.stack ?? `${e}`,"debug"); // oxfmt-ignore
      if (typeof u7 != "string") u7 = u7.reduce((a:string,i) => a+String.fromCharCode(i),"")} // oxfmt-ignore
  }
  let res = "";
  // oxfmt-ignore
  let pm = false, bu = ""; // escape tracking
  for (const char of u7) {
    if (pm) {
      if (b64a.includes(char)) bu += char;
      // prettier-ignore-start
      else {
        pm = char == "+";
        if (!bu.length) {
          if (char == "-") res += "+";
          else if (char == "+") ctx?.log("this may be undefined behaviou?r\\.", "warn");
          else res += ctx?.log("nonsencical escape", "error") || char;
        } else res += U7decode(bu) + (char == "-" ? "" : char);
        bu = "";
      }
      // prettier-ignore-end
    } else {
      if ((pm = char == "+")) continue;
      if (!/[!-*,-[\]-`{|}]/.test(char)) throw new Error("invalid character: " + char);
      res += char;
    }
  }
  return res;
}
declare function U7decode(str: string): string;
