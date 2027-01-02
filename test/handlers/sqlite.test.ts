import { expect, test } from "bun:test";
import Formats from "../../src/Formats.ts";
import { detectFormatMatches } from "../../src/detectFormat.ts";
import sqliteHandler from "../../src/handlers/sqlite.ts";

const csvFormat = Formats.CSV.builder("csv").fromTo();
const sqliteFormat = Formats.SQLITE3.builder("sqlite3").fromTo();

/** Converts a CSV to a database and back. */
async function roundTrip(csv: string) {
  const handler = new sqliteHandler();
  const database = await handler.doConvert(
    [{ name: "data.csv", bytes: new TextEncoder().encode(csv) }],
    csvFormat,
    sqliteFormat,
  );
  const [output] = await handler.doConvert(database, sqliteFormat, csvFormat);
  return {
    // the file stores its CREATE TABLE statements as plain text
    database: new TextDecoder().decode(database[0].bytes),
    csv: new TextDecoder().decode(output.bytes),
  };
}

test.each([
  ["leading zeros", "zip\n02134\n00501\n"],
  ["a plus sign", "phone\n+14155550100\n"],
  ["integers too big for a number", "id\n1234567890123456789\n"],
  ["decimals too long for a number", "value\n0.12345678901234567891\n"],
  ["exponents", "sku\n1E5\n"],
  ["hex", "code\n0x1F\n"],
  ["a leading zero after the first row", "id\n5\n007\n"],
  ["a leading zero after an empty cell", "name,id\na,\nb,007\n"],
])("CSV to SQLite keeps %s", async (_, csv) => {
  expect((await roundTrip(csv)).csv).toBe(csv);
});

test("CSV to SQLite still uses number columns for plain numbers", async () => {
  const { database, csv } = await roundTrip("count,price,note\n5,1.50,a\n,-2,b\n-7,0.25,3\n");
  expect(database).toContain('"count" INTEGER, "price" REAL, "note" TEXT');
  expect(csv).toBe("count,price,note\n5,1.5,a\n,-2,b\n-7,0.25,3\n");
});

test("detects Discord History Tracker databases by their .dht extension", () => {
  const handler = new sqliteHandler();
  const [match] = detectFormatMatches(
    { name: "history.dht", type: "application/vnd.sqlite3" },
    handler.supportedFormats,
  );
  expect(match.format.format).toBe("dht");
  expect(match.match).toBe("exact");

  const [inferred] = detectFormatMatches({ name: "history.dht" }, handler.supportedFormats);
  expect(inferred.format.format).toBe("dht");
  expect(inferred.match).toBe("extension");
});

test("Discord History Tracker databases export their tables as CSV", async () => {
  const handler = new sqliteHandler();
  const dhtFormat = handler.supportedFormats.find((format) => format.format === "dht")!;
  const csv = 'id,author,content\n1,alice,hello\n2,bob,"hi, world"\n';

  const [database] = await handler.doConvert(
    [{ name: "messages.csv", bytes: new TextEncoder().encode(csv) }],
    csvFormat,
    sqliteFormat,
  );
  const [output] = await handler.doConvert(
    [{ name: "history.dht", bytes: database.bytes }],
    dhtFormat,
    csvFormat,
  );

  expect(output.name).toBe("messages.csv");
  expect(new TextDecoder().decode(output.bytes)).toBe(csv);
});
