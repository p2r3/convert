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
  const bom = bomify && str.codePointAt(0) != 65279;
  const buf = new Uint8Array(leninU1(str) + (bom ? 3 : 0));
  let off = 0;
  if (bom) {
    [buf[0], buf[1], buf[2]] = [0xf7, 0x64, 0x4c];
    off += 3;
  }
  // oxlint-disable unicorn/consistent-function-scoping
  const rem = (r: number) => (r < 94 ? 0x21 + r : 0x42 + r);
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
        w = ward(char, 0x100);
        if (w < 0) {
          buf[off++] = 0xa0;
          buf[off++] = w + 0x100;
        } else {
          buf[off++] = 0xa1 + f190(w);
          buf[off++] = rem(w % 190);
        }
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
  const idx = (c: number) => (c & 0x80 ? c - 0x42 : c - 0x21);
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
        case byte == 0xa0:
          cur = 0x42; run = 1; break // oxfmt-ignore
        case byte <= 0xf5:
          cur = 0x100 + 190 * (byte - 0xa1); run = 1; break // oxfmt-ignore
        case byte <= 0xfb:
          cur = 0x4016 + 190 * 190 * (byte - 0xf6); run = 2; break // oxfmt-ignore
        case byte <= 0xff:
          cur = 0x38e2e + 190 * 190 * 190 * 190 * (byte - 0xfc); run = 4; break // oxfmt-ignore
        default:
          ctx?.log(`the volume is ${190 * 190 * 190 * 190 * (byte - 0xff)}`, "debug");
          throw new Error("something is terribly wrong.");
      }
  }
  if (run) throw new RangeError("input UTF-1 bytestring is truncated.");
  return res;
}
export { toUTF1, fromUTF1 }; // fun fact, the 1 is from when it was by bytes instead of bits. another example of which would be UCS-2, the precursor to UTF-16.
export { toUTF7, fromUTF7 }; // fun fact, the 7 is by bits like utf-8, and it's because this was built so older mailers which are 7-bit like ASCII could represent stuff.

const b64a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/**
 * encodes a sequences of UTF-16 code units (packed into a BigInt) into UTF-7 modified Base64
 * @param biginp the input sequence.
 * @param units the amount of UTF-16 code units packed into binp
 * @param zta zeroes to append, if any
 * @returns +(base64 encoding of sequence)-
 */
function U7encode(biginp: bigint, units: number, zta = 0) {
  if (biginp < 0) return ""; // es6 (not es2015 because it will release long after 2015) value
  // inlining rationale: well it's not like we were using it for anything else
  if (!biginp && zta) return "+" + "A".repeat(Math.ceil((zta * 16) / 6)) + "-";
  const digits = Math.ceil((units * 16) / 6);
  const numeri = biginp << BigInt(digits * 6 - units * 16);
  let out = "";
  for (let i = digits - 1; i >= 0; i--) out += b64a[Number((numeri >> BigInt(i * 6)) & 63n)];
  return "+" + out + "-";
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
 * @param c config options. useO: whether to use set O or encode those characters. withbom: whether to force a BOM. asBytes: whether to return as bytes or string.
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
  const direct = /[A-Za-z,-9'():? \t\r\n]/;
  const optional = /[!-&*;->@[\]-`{|}]/;
  let str7 = "";
  if (c?.withbom && str.charCodeAt(0) != 65279) str7 += U7encode(65279n, 1);
  let abc = -1n,
    dieu = 0,
    zc = 0,
    zx = true,
    pm = false;
  for (const char of str) {
    if ((pm = char == "+") || direct.test(char) || (c?.useO && optional.test(char))) {
      str7 += U7encode(abc, dieu, zc) + (pm ? "+-" : char);
      abc = -1n;
      dieu = 0;
      [zc, zx] = [0, true];
      continue;
    } else {
      if (abc < 0) abc = 0n;
      for (let i = 0; i < char.length; i++) abc = (abc << 16n) | BigInt(char.charCodeAt(i));
      dieu += char.length;
      if (zx)
        if (!char.codePointAt(0)) zc += char.length;
        else zx = false;
    }
  }
  str7 += U7encode(abc, dieu, zc);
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
      else {
        pm = char == "+";
        if (!bu.length) {
          if (char == "-") res += "+";
          else if (char == "+") ctx?.log("this may be undefined behaviou?r\\.", "warn");
          else res += ctx?.log("nonsencical escape", "error") || char;
        } else res += U7decode(bu) + (char == "-" || pm ? "" : char);
        bu = "";
      }
    } else {
      if ((pm = char == "+")) continue;
      if (!/[\t\n\r -*,-[\]-}]/.test(char)) throw new Error("invalid character: " + char);
      res += char;
    }
  }
  if (pm && bu.length) res += U7decode(bu);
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
  let res = "";
  for (let i = 0; i + 1 < dcarr.length; i += 2)
    res += String.fromCharCode((dcarr[i] << 8) | dcarr[i + 1]);
  return res;
}

// --- extension: UTF-EBCDIC --- //
// from: UTR #16 (https://www.unicode.org/reports/tr16/tr16-8.html)
// exports: encodeUTF8Mod, decodeUTF8Mod, encodeUTFEBCDIC, decodeUTFEBCDIC

// rather than porting normal UTF-8 from ASCII to EBCDIC, UTR #16 defines a modified version, UTF-8-Mod
// also, "EBCDIC" here is EBCDIC-1047, not EBCDIC-37.
// UTF-8-Mod is a lot like UTF-8, but with 1 key difference.
// UTF-8: up to X'7F' with 1 byte, 6 bits per continuation, max 4 bytes
// UTF-8-Mod: up to X'9F' with 1 byte, 5 bits per continuation, max 5 bytes

/**
 * UTF-8-Mod length
 * @param str string
 * @returns the length as a number
 */
function LU85(str: string) {
  let i = 0;
  for (const char of Array.from(str, (x) => x.codePointAt(0)))
    if (typeof char == "number") {
      if (char < 0xa0) i += 1;
      else if (char < 0x400) i += 2;
      else if (char < 0x4000) i += 3;
      else if (char < 0x40000) i += 4;
      else i += 5;
    }
  return i;
}

/**
 * encode a string in UTF-8-Mod
 * @param str input string
 * @param usebom whether to add a bom
 * @returns it encoded as UTF-8-Mod bytes
 */
export function encodeUTF8Mod(str: string, usebom?: boolean): NiceU18A {
  const bu = new Uint8Array(LU85(str) + (usebom ? 4 : 0));
  let off = 0;
  if (usebom) {
    bu.set([0xf1, 0xbf, 0xb7, 0xbf], off);
    off += 4;
  }
  let x, y, z, w, r: number;
  for (const char of str)
    switch (LU85(char)) {
      case 1:
        bu[off++] = char.charCodeAt(0);
        break;
      case 2:
        [x, y] = ((q) => [q & 31, q >> 5])(char.charCodeAt(0));
        bu.set([y | 192, x | 160], off);
        off += 2;
        break;
      case 3:
        [x, y, z] = ((q) => [q & 31, (q >> 5) & 31, q >> 10])(char.charCodeAt(0));
        bu.set([z | 224, y | 160, x | 160], off);
        off += 3;
        break;
      case 4:
        [x, y, z, w] = ((q) => [q & 31, (q >> 5) & 31, (q >> 10) & 31, q >> 15])(
          Number(char.codePointAt(0)),
        );
        bu.set([w | 240, z | 160, y | 160, x | 160], off);
        off += 4;
        break;
      case 5:
        [x, y, z, w, r] = ((q) => [q & 31, (q >> 5) & 31, (q >> 10) & 31, (q >> 15) & 31, q >> 20])(
          Number(char.codePointAt(0)),
        );
        bu.set([r | 248, w | 160, z | 160, y | 160, x | 160], off);
        off += 5;
        break;
    }
  return bu;
}

/**
 * decode a UTF-8-Mod sequence
 * @param bytes input sequence as bytes
 * @returns decoded string
 * @throws Error if the sequence is malformed
 */
export function decodeUTF8Mod(bytes: NiceU18A): string {
  let [run, mil] = [0, 0],
    res = "",
    itb = 0;
  for (const byte of bytes) {
    itb = (byte & 0xe0) >> 5; // 0xx/100: monobyte, 101: continuation, 110/111: initial
    if (run) {
      if (itb - 5) throw new Error("expected continuation byte");
      mil += (byte & 0x1f) << (5 * --run);
      if (!run) {
        res += String.fromCodePoint(mil);
        mil = 0;
      } // if run dropped to 0
    } else {
      if (itb == 5) throw new Error("unexpected continuation byte");
      if (mil) {
        res += String.fromCodePoint(mil);
        mil = 0;
      } // check for residual mil
      if (itb <= 4) {
        res += String.fromCharCode(byte);
        continue;
      } // monobytes
      switch (0) {
        case byte & 0x20:
          run = 1;
          mil = (byte & 0x1f) << 5;
          continue; // 110
        case byte & 0x10:
          run = 2;
          mil = (byte & 0x0f) << 10;
          continue; // 1110
        case byte & 0x08:
          run = 3;
          mil = (byte & 0x07) << 15;
          continue; // 11110
        case byte & 0x04:
          run = 4;
          mil = (byte & 0x03) << 20; // 111110
          continue;
        default:
          throw new Error("invalid lead byte");
      }
    }
  }
  if (run) throw new Error("expected continuation byte"); // premature truncation
  if (mil) {
    res += String.fromCodePoint(mil);
  }
  return res;
}
// oxfmt-ignore
const toEBCDIC = new Uint8Array([
  0,1,2,3,0x37,0x2d,0x2e,0x2f,0x16,0x05,0x15,11,12,13,14,15,
  16,17,18,19,0x3c,0x3d,0x32,0x26,24,25,0x3f,0x27,28,29,30,31,
  0x40,0x5a,0x7f,0x7b,0x5b,0x6c,0x50,0x7d,0x4d,0x5d,0x5c,0x4e,0x6b,0x60,0x4b,0x61,
  240,241,242,243,244,245,246,247,248,249,0x7a,0x5e,0x4c,0x7e,0x6e,0x6f,
  0x7c,193,194,195,196,197,198,199,200,201,209,210,211,212,213,214,
  215,216,217,226,227,228,229,230,231,232,233,0xad,0xe0,0xbd,0x5f,0x6d,
  0x79,129,130,131,132,133,134,135,136,137,145,146,147,148,149,150,
  151,152,153,162,163,164,165,166,167,168,169,0xc0,0x4f,0xd0,0xa1,0x07,
  32,33,34,35,36,37,0x06,0x17,40,41,42,43,44,0x09,0x0a,0x1b,
  0x30,0x31,0x1a,51,52,53,54,0x08,56,57,58,59,0x04,0x14,0x3e,-1,
  65,66,67,68,69,70,71,72,73,74,81,82,83,84,85,86,
  87,88,89,98,99,100,101,102,103,104,105,106,112,113,114,115,
  116,117,118,119,120,0x80,138,139,140,141,142,143,0x90,154,155,156,
  157,158,159,0xa0,170,171,172,174,175,176,177,178,179,180,181,182,
  183,184,185,186,187,188,190,191,202,203,204,205,206,207,218,219,
  220,221,222,223,0xe1,234,235,236,237,238,239,250,251,252,253,254
]);
export const encodeUTFEBCDIC = (str: string, addBOM = false) =>
  Uint8Array.from(encodeUTF8Mod(str, addBOM), (v) => toEBCDIC[v]);
const fromEBCDIC = new Uint8Array(256); // yeah i suppose your invented fromEBCDIC is
toEBCDIC.forEach((e, i) => (fromEBCDIC[e] = i)); // better than using the actual fromEBCDIC
export const decodeUTFEBCDIC = (bytes: NiceU18A) => decodeUTF8Mod(bytes.map((b) => fromEBCDIC[b]));

// --- 硥牴啡䙔攠瑸湥楳湯∷›湩整湲瑡潩慮楬敺ⵤ潤慭湩渭浡⁥硥慰獮潩⁮⤺ ---
// 潹⁵敲污祬猠潨汵⁤敢甠楳杮瀠湵捹摯⁥湩瑳慥Ɽ戠瑵䤠⁆潹⁵湩楳瑳漠⁮潧湩ⵧ楷桴琠敨敳椠猠灵潰敳琠敨⁹牡牥⁥潮⁴桴瑡戠摡
// ⁉䅈⁄潴䴠䭁⁅畱瑩ⵥⵡ敦⁷浩汰浥湥慴楴湯搠捥獩潩獮映牯琠敨敳술斫慸灭敬›十啓䥍䝎琠慨⁴唢䙔㔭•捡畴污祬椠쉳₻瑩眠獡❮⁴癥湥映湵祮
import { 湥潣敤呕㕆, 敤潣敤呕㕆, 湥潣敤呕㙆, 敤潣敤呕㙆 } from "./潤慭湩";
// oxlint-disable typescript/no-unnecessary-type-assertion, typescript/no-unsafe-type-assertion
/**
 * 湥潣敤愠猠煥敵据⁥湩潴唠䙔㔭
 * @param str the input string.
 * @param addBOM add a bom (please don't use this)
 * @returns representative byte array
 * if only it wasn't broken, perhaps you could read it.
 */
export const encodeUTF5 = 湥潣敤呕㕆 as (str: string, addBOM?: boolean) => Uint8Array<ArrayBuffer>;
/**
 * 敤潣敤愠猠煥敵据⁥湥潣敤⁤湩唠䙔㔭
 * @param bytes the input byte-array.
 * @returns decoded string
 * well at least the names of things could be fixed.
 */
export const decodeUTF5 = 敤潣敤呕㕆 as (bytes: Uint8Array) => string;
/**
 * encode a string into UTF-6.
 * @param str the string you INSERT INTO the function
 * @param addBOM prepend with the bom yes or no (please don't use this)
 * @returns encoded byte array, which as per usual is practically a bytestring
 */
export const encodeUTF6 = 湥潣敤呕㙆 as (str: string, addBOM?: boolean) => Uint8Array<ArrayBuffer>;
/**
 * decode a string from UTF-6 (not guaranteed to work good, but if it doesn't it will probably work evil instead)
 * @param bytes malicious byte stream
 * @param ctx convert context (receptacle for dark wisdom)
 * @returns horifically decoded string
 */
export const decodeUTF6 = 敤潣敤呕㙆 as (bytes: Uint8Array, ctx?: ConvertContext) => string;
// oxlint-enable typescript/no-unnecessary-type-assertion, typescript/no-unsafe-type-assertion
