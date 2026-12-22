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
