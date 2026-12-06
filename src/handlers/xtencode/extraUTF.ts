// import Formats from "src/Formats.ts";
import type { ConvertContext } from "src/ui/ProgressStore.ts";

/**
 * checks the length of a string in utf-1 by means of how it may be done for the replacement utf-8
 * @param str string to check
 * @returns the byte-length of the string in UTF-1
 * @throws SyntaxError if typescript was right
 */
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
/**
 * converts a string of an arbitrary encoding (typically assumed to be UTF-8 but technically UTF-16) to the accursed UTF-1
 * @param str the string to convert
 * @param bomify whether or not to force a BOM.
 * @returns a byte-array representing the UTF-1 encoding of the string
 */
function toUTF1(str: string, bomify: boolean = false) {
  const buf = new Uint8Array(leninU1(str) + (bomify ? 3 : 0));
  let off = 0;
  if (bomify && str.codePointAt(0) != 65279) {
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
/**
 * converts a byte-string from the accursed UTF-1 into something actually useful.
 * @param bytes the data to be decoded
 * @param ctx the context if there is one
 * @returns the decoded string
 */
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
/**
 * encodes a sequences of UTF-16 code units (packed into a BigInt) into UTF-7 modified Base64
 * @param binp the input sequence.
 * @param exzr the amount of trailing zeroes
 * @returns +(base64 encoding of sequence)-
 */
function U7encode(binp: bigint, exzr = 0) {
  if (binp < 0) return ""; // es6 (not es2015 because it will release long after 2015) value
  if (!binp) return "+" + "A".repeat(Math.ceil((exzr * 16) / 6)) + "-";
  const qui = 6 - (binp.toString(0b10).length % 6);
  let numeri = binp << BigInt(qui % 6);
  // eslint-disable no-unused-expressions
  const Ui6A: number[] = [];
  while (numeri) Ui6A.unshift(Number(numeri % 64n)) && (numeri >>= 6n);
  // eslint-enable no-unused-expressions
  return "+" + Ui6A.reduce((a, i) => a + b64a[i], "") + "-";
}
type NiceU18A = Uint8Array<ArrayBuffer>;
/**
 * encodes a string into UTF-7
 * when asBytes is true, a byte-array representing the output string is returned
 * @param str the string to be encoded.
 * @param c config options. useO: whether to use set O or encode those characters. withbom: whether to force a BOM
 * @returns a byte array representing the UTF-7 encoding.
 */
function toUTF7(str: string, c: { useO?: boolean; withbom?: boolean; asBytes: true }): NiceU18A;
/**
 * encodes a string into UTF-7
 * when asBytes is false, the output string is returned directly.
 * @param str the string to be encoded
 * @param c config options. useO: whether to use set O or encode those characters. withbom: whether to force a BOM
 * @returns the string encoded in UTF-7, which can safely be represented on most if not all systems.
 */
function toUTF7(str: string, c?: { useO?: boolean; withbom?: boolean; asBytes?: false }): string;
/**
 * encodes a String into UTF-7
 * this case should preferrably never be selected, but if it does then something may need to change.
 * @param str the string to be encoded
 * @param c config options. useO: whether to use set O or encode those characters. withbom: whether to force a BOM
 * @returns can't be entirely sure about this one actually. and that's why the overloads exist to try to eliminate that uncertainty
 */
function toUTF7(
  str: string,
  c?: { useO?: boolean; withbom?: boolean; asBytes?: boolean },
): NiceU18A | string; // if true and false cases were'nt enough already
function toUTF7(
  str: string,
  c?: { useO?: boolean; withbom?: boolean; asBytes?: boolean },
): NiceU18A | string {
  // first: a few notes.
  // because utf-7 is very stringable, the input and output for both ends are always (string) => string
  // any use of .getCharCode() instead of .getCodePoint() is intentional, because UTF-7 can only directly encode charcodes.
  const direct = /[A-Za-z,-9'():?]/;
  const optional = /[!-&*;->@[\]-`{|}]/;
  let str7 = "";
  if (c?.withbom && str.charCodeAt(0) != 65279) str7 += U7encode(65279n);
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

/**
 * decodes a string (bytes or unicode) from UTF-7.
 * @param u7 the UTF-7 encoding, either as a string or byte array
 * @param ctx context if there is one
 * @returns the decoded string
 */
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
/**
 * currently a bit of a dummy method lol (no idea if it actually works, just didn't feel like writing it so having the environment do it instead)
 * @param str encoded stuff
 * @returns presumably, whatever string the input encoded.
 */
function U7decode(str: string): string {
  let dcarr: Uint8Array | undefined;
  if ("fromBase64" in Uint8Array) {
    dcarr = Uint8Array.fromBase64(str);
  }
  if (!dcarr) {
    // i cannot use else otherwise Uint8Array is retyped to never. i wish i was kidding
    dcarr = new Uint8Array(Array.from(atob(str), (x) => x.charCodeAt(0)));
  }
  return String.fromCharCode(...new Uint16Array(dcarr.buffer));
}
