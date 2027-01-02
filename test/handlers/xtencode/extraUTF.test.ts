// @ts-expect-error: i really just need code to shut up about not finding bun:test
import { expect, test } from "bun:test";

import { toUTF1, fromUTF1, toUTF7, fromUTF7 } from "../../../src/handlers/xtencode/extraUTF.ts";

test("expected boms for UTF-1 and UTF-7", () => {
  const U1BOM = new Uint8Array([247, 100, 76]);
  expect(toUTF1("\ufeff")).toEqual(toUTF1("", true)); // manual bom should equal addBOM
  expect(toUTF1("\ufeff")).toEqual(U1BOM);
  expect(fromUTF1(U1BOM)).toEqual("\ufeff");

  expect(toUTF7("\ufeff")).toEqual(toUTF7("", { withbom: true }));
  const U7BOM = toUTF7("\ufeff", { asBytes: false });
  expect(U7BOM).toMatch(/\+\/v[89+/]-/);
  expect(fromUTF7(U7BOM)).toBe("\ufeff");
});

test('first set of "may be encoded as" for utf-7', () => {
  // note: for encoding, it's may, not must. that's why these are in terms of the decoder.
  expect(fromUTF7("A+ImIDkQ.")).toBe("A\u2262\u0391.");
  expect(fromUTF7("Hi Mom -+Jjo--!")).toBe("Hi Mom -\u263A-!");
  expect(fromUTF7("+ZeVnLIqe-")).toBe("\u65E5\u672C\u8A9E");
  // although, some may be good to test the encoder (asBytes set to false for ease of testing).
  expect(toUTF7("日本語", { asBytes: false })).toBe("+ZeVnLIqe-");
  // such as: ! being in set O making this example a good way to test support for that
  expect(toUTF7("Hi Mom -☺-!", { useO: true, asBytes: false })).toBe("Hi Mom -+Jjo--!");
});
test('second set of "may be encoded as" for utf-7', () => {
  // again about the same deal as the first set.
  // both, like utf-7 as a whole, come from rfc 2152, and one after the other at that.
  expect(fromUTF7("Hi Mom +Jjo-!")).toBe("Hi Mom \u263A!");
  expect(fromUTF7("+ZeVnLIqe-")).toBe("\u65E5\u672C\u8A9E");
  expect(fromUTF7("A+ImIDkQ.")).toBe("A\u2262\u0391.");
  // and here's a real good use case (with encoding expectation as well)
  expect(fromUTF7("Item 3 is +AKM-1.")).toBe("Item 3 is \u00A31.");
  expect(toUTF7("Item 3 is £1.", { asBytes: false })).toBe("Item 3 is +AKM-1.");
});

import {
  encodeUTF8Mod,
  decodeUTF8Mod,
  encodeUTFEBCDIC,
  decodeUTFEBCDIC,
} from "../../../src/handlers/xtencode/extraUTF.ts";

test("expected boms/sigs for UTF-8-Mod and UTF-EBCDIC", () => {
  // well first of all this. (one should be enough)
  expect(encodeUTF8Mod("\ufeff")).toEqual(encodeUTF8Mod("", true));
  // -8-Mod
  const MS = Uint8Array.from([0xf1, 0xbf, 0xb7, 0xbf]);
  expect(encodeUTF8Mod("\ufeff")).toEqual(MS);
  expect(decodeUTF8Mod(MS)).toEqual("\ufeff"); // implied by the converse
  // -EBCDIC
  const ES = Uint8Array.from([0xdd, 0x73, 0x66, 0x73]);
  expect(encodeUTFEBCDIC("\ufeff")).toEqual(ES);
  expect(decodeUTFEBCDIC(ES)).toEqual("\ufeff"); // implied by the converse
});

test("behaviour described in Annex B", () => {
  // like the rest this comes from UTR #16, and this behaviour specifically described in Annex B
  // oxlint-disable consistent-function-scoping
  const FEFF = (cb: Function) => () => cb(Uint8Array.from([-2, -1]));
  const FFFE = (cb: Function) => () => cb(Uint8Array.from([-1, -2]));
  const FFFF = (cb: Function) => () => cb(Uint8Array.from([-1, -1]));
  // oxlint-enable consistent-function-scoping
  // -8-Mod
  expect(FFFF(decodeUTF8Mod)).toThrow();
  expect(FEFF(decodeUTF8Mod)).toThrow();
  expect(FFFE(decodeUTF8Mod)).toThrow();
  // -EBCDIC
  expect(FEFF(decodeUTFEBCDIC)).toThrow();
  // expect(FFFF(encodeUTFEBCDIC)).toThrow(); // should not rather than can not
  expect(FFFE(decodeUTFEBCDIC)).toThrow();
});

import { encodeUTF5, decodeUTF5, encodeUTF6, decodeUTF6 } from "../../../src/handlers/xtencode/extraUTF.ts";
test("is.s.u-tokyo.ac.jp (add www if you want to go there)", () => {
  expect(encodeUTF5("\u60c5\u5831.\u7406.\u6771\u5927.\u5b66.\u65e5\u672c")).toBe("M0C5L831.N406.M771L927.LB66.M5E5M72C");
  expect(decodeUTF5("M0C5L831.N406.M771L927.LB66.M5E5M72C")).toBe("\u60c5\u5831.\u7406.\u6771\u5927.\u5b66.\u65e5\u672c"); // implied by the converse
})

import {describe, it} from "bun:test"
describe("console.log",()=>{
  it("is console.log",console.log);
})