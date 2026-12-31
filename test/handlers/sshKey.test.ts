import { expect, test } from "bun:test";
import { createHash, createHmac, createPrivateKey, createPublicKey } from "node:crypto";
import Formats from "../../src/Formats.ts";
import sshKeyHandler, { parseMpint } from "../../src/handlers/sshKey.ts";
import { decode, encode } from "../../src/common/index.ts";

type Bytes = Uint8Array<ArrayBuffer>;

const ED25519_OPENSSH = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW
QyNTUxOQAAACA32gsGpyCf5xSfHjNqUtBakUiYk52ZJQVbgm6//pMJ3gAAAJja8L362vC9
+gAAAAtzc2gtZWQyNTUxOQAAACA32gsGpyCf5xSfHjNqUtBakUiYk52ZJQVbgm6//pMJ3g
AAAEBpHaA1e/2dgre1OZwQzVvBkgGb9AKJ3+xKo0t2iXP1XjfaCwanIJ/nFJ8eM2pS0FqR
SJiTnZklBVuCbr/+kwneAAAAFGNvbnZlcnQtdGVzdC1lZDI1NTE5AQ==
-----END OPENSSH PRIVATE KEY-----
`;

const RSA_OPENSSH = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAABFwAAAAdzc2gtcn
NhAAAAAwEAAQAAAQEAyqJwRCGy3+B78RwlwR8XOiRE9FuteOF2cC5rT0XE0muQYA+FD7JE
1lFbNn0rw39w57zwOdcfOXn+iRZ+Mrh3jWtkRiAcoreLcOldF12hWyb0VAvEaQDW/HbVfp
T13GotCMZr+JHJLJbqye2J9OUT2VAe+YM3WqmQLx9c+Y9EFK8gMqSQQkdqQRS2q55S7wre
v2fTX09jg0CXCcPrit/MBg/SNsJx/loqtcGn3dYdpylpJ6mrs5/LfFJVHgsAzHOkiU6pJ/
vSiu8DufMcvGZXQESV/FmZXyEBgSi7x5D5W0JgWGz1avsRcgUQCuP9avti56EyG+wD8/q2
C5QJewg7xQAAA8hh1ftoYdX7aAAAAAdzc2gtcnNhAAABAQDKonBEIbLf4HvxHCXBHxc6JE
T0W6144XZwLmtPRcTSa5BgD4UPskTWUVs2fSvDf3DnvPA51x85ef6JFn4yuHeNa2RGIByi
t4tw6V0XXaFbJvRUC8RpANb8dtV+lPXcai0Ixmv4kckslurJ7Yn05RPZUB75gzdaqZAvH1
z5j0QUryAypJBCR2pBFLarnlLvCt6/Z9NfT2ODQJcJw+uK38wGD9I2wnH+Wiq1wafd1h2n
KWknqauzn8t8UlUeCwDMc6SJTqkn+9KK7wO58xy8ZldARJX8WZlfIQGBKLvHkPlbQmBYbP
Vq+xFyBRAK4/1q+2LnoTIb7APz+rYLlAl7CDvFAAAAAwEAAQAAAQAUvZOoJZrdd2i4QR1M
KxaBiPzV1hxnZwxsZxPsxUNkFkZszqnb9W8+UI15gk5ccErqLViZUv+LLoVzGq5IGsGB5C
AbXWYQ8aCAKiKxJZBCeDZB9AJijQd0R+WKU0znBqcdYtHiW2mv+rKFgJ7CRkBF2gGRoHCm
Av0TFa66jIN3alaNcELjBfbGDFHuZa//iT6BvQGzf5QicMrwk2RcwwduuLvMYnoIFehtXE
VXmBpO7yILsbm002a59S+heKHuiS5gWWnx8OsH3eBlhnh5lm5SkKiz16lVUil57KTlpJIe
6lPSb0sxYoPsBYPoJ8sc+SR/ammBQuWQuo91srvaIT+BAAAAgQDN7xq2gLtLixnNPecOyO
80BekQAUwWG61eGf+jzaMC6jNtUqceyltMEO50rsOWN52+11jY2vrLEWy8pynN4a43ETdM
+TfjczaS7Ud2gDSEs3FbxWd9nAiPGI8blCTCxcTFbEwnqKIQWA1Hv42Yk/iujP/54h0Q9T
b9CaEDWnfNAAAAAIEA/JLlOdjf7/xVjr9F3G3U8TBuZzmmiMaL+6J1t/xgmcFDeunz4rvs
JSzuo9CLdKXorrdkC0jGrvWbXN9/F+j74RNorH8FEvX35G74/bN86HZGBvNmNYHi6RAl1n
r5254UIE/6dRx9qM+inmK/1DPjX4Ve+kQhMoFSA7/xYXR3kakAAACBAM1iHuLhW4CG4Vnj
z78fAcuOOseRO0NhYh8XYPElfpQNiAI6tPlomHCSkUWLojXw3SkoOm3xwGYNqe77063++r
SYQOGDJi/AlvDBoc+nGkkLrJyaHEGh4Szky1/yAr7181/Bf0MRDtZys6iMXqe8WcAx6Lpf
yo7AqP6cw2ruZ2K9AAAAEGNvbnZlcnQtdGVzdC1yc2EBAg==
-----END OPENSSH PRIVATE KEY-----
`;

const ED25519_PUBLIC_BASE64 =
  "AAAAC3NzaC1lZDI1NTE5AAAAIDfaCwanIJ/nFJ8eM2pS0FqRSJiTnZklBVuCbr/+kwne";
const RSA_PUBLIC_BASE64 =
  "AAAAB3NzaC1yc2EAAAADAQABAAABAQDKonBEIbLf4HvxHCXBHxc6JET0W6144XZwLmtPRcTSa5BgD4UPskTWUVs2fSvDf3DnvPA51x85ef6JFn4yuHeNa2RGIByit4tw6V0XXaFbJvRUC8RpANb8dtV+lPXcai0Ixmv4kckslurJ7Yn05RPZUB75gzdaqZAvH1z5j0QUryAypJBCR2pBFLarnlLvCt6/Z9NfT2ODQJcJw+uK38wGD9I2wnH+Wiq1wafd1h2nKWknqauzn8t8UlUeCwDMc6SJTqkn+9KK7wO58xy8ZldARJX8WZlfIQGBKLvHkPlbQmBYbPVq+xFyBRAK4/1q+2LnoTIb7APz+rYLlAl7CDvF";
const ED25519_PPK_PRIVATE_BASE64 = "AAAAIGkdoDV7/Z2Ct7U5nBDNW8GSAZv0Aonf7EqjS3aJc/Ve";

const opensshFrom = Formats.OPENSSH_KEY.builder("openssh").from();
const opensshTo = Formats.OPENSSH_KEY.builder("openssh").to();
const ppkFrom = Formats.PPK.builder("ppk").from();
const ppkTo = Formats.PPK.builder("ppk").to();

function concatBytes(parts: Uint8Array[]): Bytes {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function u32(value: number): Bytes {
  return new Uint8Array([
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ]);
}

function sshString(bytes: Uint8Array): Bytes {
  return concatBytes([u32(bytes.length), bytes]);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(text: string): Bytes {
  return new Uint8Array(Buffer.from(text, "base64"));
}

function wrap64(bytes: Uint8Array) {
  const text = bytesToBase64(bytes);
  const lines: string[] = [];
  for (let offset = 0; offset < text.length; offset += 64) {
    lines.push(text.slice(offset, offset + 64));
  }
  return lines;
}

function pemFromBody(body: Uint8Array) {
  const text = bytesToBase64(body);
  const lines: string[] = [];
  for (let offset = 0; offset < text.length; offset += 70) {
    lines.push(text.slice(offset, offset + 70));
  }
  return encode(
    ["-----BEGIN OPENSSH PRIVATE KEY-----", ...lines, "-----END OPENSSH PRIVATE KEY-----", ""].join(
      "\n",
    ),
  );
}

function openSshBody(fixture: string) {
  const lines = fixture.trim().split(/\r?\n/);
  return base64ToBytes(lines.slice(1, -1).join(""));
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array) {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    let matches = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return i;
  }
  return -1;
}

function replaceBytesOnce(haystack: Uint8Array, search: Uint8Array, replacement: Uint8Array) {
  if (search.length !== replacement.length) throw new Error("Replacement length mismatch");
  const index = indexOfBytes(haystack, search);
  if (index < 0) throw new Error("Search bytes not found");
  const result = haystack.slice();
  result.set(replacement, index);
  return result;
}

function mutateOpenSsh(fixture: string, mutate: (body: Bytes) => Uint8Array) {
  return pemFromBody(mutate(openSshBody(fixture)));
}

function readSshStrings(bytes: Uint8Array, count: number) {
  const fields: Bytes[] = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.length) throw new Error("Truncated SSH strings");
    const length =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0;
    offset += 4;
    if (offset + length > bytes.length) throw new Error("Truncated SSH string");
    fields.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  return { fields, remaining: bytes.length - offset };
}

function buildSshStrings(fields: Uint8Array[]): Bytes {
  return concatBytes(fields.map(sshString));
}

function parseOpenSsh(fixture: string) {
  const body = openSshBody(fixture);
  let offset = 0;
  const readU32 = () => {
    if (offset + 4 > body.length) throw new Error("Truncated body");
    const value =
      ((body[offset] << 24) |
        (body[offset + 1] << 16) |
        (body[offset + 2] << 8) |
        body[offset + 3]) >>>
      0;
    offset += 4;
    return value;
  };
  const readString = () => {
    const length = readU32();
    if (offset + length > body.length) throw new Error("Truncated body string");
    const value = body.subarray(offset, offset + length);
    offset += length;
    return value;
  };

  const magic = body.subarray(0, 15);
  offset = 15;
  const cipher = decode(readString());
  const kdf = decode(readString());
  const kdfOptions = readString();
  const keyCount = readU32();
  const publicBlob = readString();
  const privateSectionOffset = offset + 4;
  const privateSection = readString();
  const outerTrailing = body.length - offset;

  let privateOffset = 0;
  const readPrivateU32 = () => {
    const value =
      ((privateSection[privateOffset] << 24) |
        (privateSection[privateOffset + 1] << 16) |
        (privateSection[privateOffset + 2] << 8) |
        privateSection[privateOffset + 3]) >>>
      0;
    privateOffset += 4;
    return value;
  };
  const readPrivateString = () => {
    const length = readPrivateU32();
    const value = privateSection.subarray(privateOffset, privateOffset + length);
    privateOffset += length;
    return value;
  };

  const check1 = readPrivateU32();
  const check2 = readPrivateU32();
  const type = decode(readPrivateString());
  const fields: Bytes[] = [];
  if (type === "ssh-ed25519") {
    fields.push(readPrivateString(), readPrivateString());
  } else if (type === "ssh-rsa") {
    for (let i = 0; i < 6; i++) fields.push(readPrivateString());
  } else {
    throw new Error(`Unexpected key type ${type}`);
  }
  const comment = readPrivateString();
  const padding = privateSection.subarray(privateOffset);
  const paddingOk =
    privateSection.length % 8 === 0 && padding.every((byte, index) => byte === ((index + 1) & 255));

  return {
    magic: hex(magic),
    cipher,
    kdf,
    kdfOptionsHex: hex(kdfOptions),
    keyCount,
    publicBlobHex: hex(publicBlob),
    privateSectionOffset,
    check1,
    check2,
    type,
    fieldsHex: fields.map(hex),
    commentHex: hex(comment),
    paddingLength: padding.length,
    paddingOk,
    outerTrailing,
  };
}

function splitTestLines(bytes: Uint8Array): Bytes[] {
  const lines: Bytes[] = [];
  let start = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 13 && bytes[i] !== 10) continue;
    lines.push(bytes.subarray(start, i));
    if (bytes[i] === 13 && bytes[i + 1] === 10) i++;
    start = i + 1;
  }
  if (start < bytes.length) lines.push(bytes.subarray(start));
  return lines;
}

function parsePpk(input: Uint8Array) {
  const lines = splitTestLines(input);
  const header = /^PuTTY-User-Key-File-([0-9]+): (.+)$/.exec(decode(lines[0]));
  if (!header) throw new Error("Invalid test PPK header");
  const version = Number(header[1]);
  const algorithm = header[2];
  const encryption = decode(lines[1]).slice("Encryption: ".length);
  const comment = lines[2].subarray("Comment: ".length);
  let lineIndex = 3;
  const publicLineCount = Number(decode(lines[lineIndex++]).split(": ")[1]);
  const publicLineLengths = lines
    .slice(lineIndex, lineIndex + publicLineCount)
    .map((line) => line.length);
  const publicBlob = base64ToBytes(
    lines
      .slice(lineIndex, lineIndex + publicLineCount)
      .map((line) => decode(line))
      .join(""),
  );
  lineIndex += publicLineCount;
  const privateLineCount = Number(decode(lines[lineIndex++]).split(": ")[1]);
  const privateLineLengths = lines
    .slice(lineIndex, lineIndex + privateLineCount)
    .map((line) => line.length);
  const privateBlob = base64ToBytes(
    lines
      .slice(lineIndex, lineIndex + privateLineCount)
      .map((line) => decode(line))
      .join(""),
  );
  lineIndex += privateLineCount;
  const mac = decode(lines[lineIndex++]).slice("Private-MAC: ".length);
  const trailing = lines.slice(lineIndex).some((line) => line.length > 0);
  return {
    version,
    algorithm,
    encryption,
    comment,
    publicBlob,
    privateBlob,
    mac,
    publicLineLengths,
    privateLineLengths,
    trailing,
  };
}

function ppkMac(
  version: number,
  algorithm: string,
  comment: Uint8Array,
  publicBlob: Uint8Array,
  privateBlob: Uint8Array,
) {
  const data = concatBytes([
    sshString(encode(algorithm)),
    sshString(encode("none")),
    sshString(comment),
    sshString(publicBlob),
    sshString(privateBlob),
  ]);
  if (version === 3) {
    return createHmac("sha256", Buffer.alloc(64)).update(data).digest("hex");
  }
  const key = createHash("sha1").update("putty-private-key-file-mac-key").digest();
  return createHmac("sha1", key).update(data).digest("hex");
}

function serializePpk(info: ReturnType<typeof parsePpk>) {
  const lines: Bytes[] = [
    encode(`PuTTY-User-Key-File-${info.version}: ${info.algorithm}`),
    encode(`Encryption: ${info.encryption}`),
    concatBytes([encode("Comment: "), info.comment]),
    encode(`Public-Lines: ${wrap64(info.publicBlob).length}`),
    ...wrap64(info.publicBlob).map(encode),
    encode(`Private-Lines: ${wrap64(info.privateBlob).length}`),
    ...wrap64(info.privateBlob).map(encode),
    encode(`Private-MAC: ${info.mac}`),
  ];
  return concatBytes(lines.map((line) => concatBytes([line, encode("\n")])));
}

function makePpkVersion(input: Uint8Array, version: number) {
  const parsed = parsePpk(input);
  const mac = ppkMac(
    version,
    parsed.algorithm,
    parsed.comment,
    parsed.publicBlob,
    parsed.privateBlob,
  );
  return serializePpk({ ...parsed, version, mac });
}

function rebuildPpkPrivate(input: Uint8Array, mutate: (privateBlob: Bytes) => Uint8Array) {
  const parsed = parsePpk(input);
  const privateBlob = mutate(parsed.privateBlob);
  const mac = ppkMac(
    parsed.version,
    parsed.algorithm,
    parsed.comment,
    parsed.publicBlob,
    privateBlob,
  );
  return serializePpk({ ...parsed, privateBlob, mac });
}

async function initializedHandler() {
  const handler = new sshKeyHandler();
  await handler.init();
  return handler;
}

async function convert(
  handler: sshKeyHandler,
  bytes: Uint8Array,
  input: typeof opensshFrom,
  output: typeof opensshFrom,
  name: string,
) {
  const [file] = await handler.doConvert([{ name, bytes: new Uint8Array(bytes) }], input, output);
  return file;
}

function assertRoundTrip(
  matchesOriginal: ReturnType<typeof parseOpenSsh>,
  roundTripped: ReturnType<typeof parseOpenSsh>,
) {
  expect(roundTripped.magic).toBe(matchesOriginal.magic);
  expect(roundTripped.cipher).toBe("none");
  expect(roundTripped.kdf).toBe("none");
  expect(roundTripped.kdfOptionsHex).toBe("");
  expect(roundTripped.keyCount).toBe(1);
  expect(roundTripped.publicBlobHex).toBe(matchesOriginal.publicBlobHex);
  expect(roundTripped.type).toBe(matchesOriginal.type);
  expect(roundTripped.fieldsHex).toEqual(matchesOriginal.fieldsHex);
  expect(roundTripped.commentHex).toBe(matchesOriginal.commentHex);
  expect(roundTripped.check1).toBe(roundTripped.check2);
  expect(roundTripped.paddingOk).toBe(true);
  expect(roundTripped.outerTrailing).toBe(0);
}

const fixtures = [
  { name: "ed25519", fixture: ED25519_OPENSSH, algorithm: "ssh-ed25519" },
  { name: "rsa", fixture: RSA_OPENSSH, algorithm: "ssh-rsa" },
];

test("sshKeyHandler declares both conversion directions", async () => {
  const handler = new sshKeyHandler();
  const openssh = handler.supportedFormats.find((format) => format.internal === "openssh");
  const ppk = handler.supportedFormats.find((format) => format.internal === "ppk");
  expect(openssh?.from).toBe(true);
  expect(openssh?.to).toBe(true);
  expect(ppk?.from).toBe(true);
  expect(ppk?.to).toBe(true);
  expect(handler.ready).toBe(false);
  await handler.init();
  expect(handler.ready).toBe(true);
});

test("converts Ed25519 OpenSSH keys to valid PPK v3 files", async () => {
  const handler = await initializedHandler();
  const output = await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519");
  expect(output.name).toBe("id_ed25519.ppk");

  const ppk = parsePpk(output.bytes);
  expect(ppk.version).toBe(3);
  expect(ppk.algorithm).toBe("ssh-ed25519");
  expect(ppk.encryption).toBe("none");
  expect(decode(ppk.comment)).toBe("convert-test-ed25519");
  expect(bytesToBase64(ppk.publicBlob)).toBe(ED25519_PUBLIC_BASE64);
  expect(bytesToBase64(ppk.privateBlob)).toBe(ED25519_PPK_PRIVATE_BASE64);
  expect(ppk.mac).toBe(ppkMac(3, ppk.algorithm, ppk.comment, ppk.publicBlob, ppk.privateBlob));
  expect(ppk.trailing).toBe(false);
  expect(ppk.publicLineLengths.every((length) => length <= 64 && length % 4 === 0)).toBe(true);
  expect(ppk.privateLineLengths.every((length) => length <= 64 && length % 4 === 0)).toBe(true);
  expect(decode(output.bytes)).not.toContain("\r");
  expect(decode(output.bytes).endsWith("\n")).toBe(true);
});

test("converts RSA OpenSSH keys to PPK v3 with correctly mapped private fields", async () => {
  const handler = await initializedHandler();
  const output = await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa");
  expect(output.name).toBe("id_rsa.ppk");

  const original = parseOpenSsh(RSA_OPENSSH);
  const ppk = parsePpk(output.bytes);
  expect(ppk.version).toBe(3);
  expect(ppk.algorithm).toBe("ssh-rsa");
  expect(bytesToBase64(ppk.publicBlob)).toBe(RSA_PUBLIC_BASE64);
  expect(hex(ppk.publicBlob)).toBe(original.publicBlobHex);
  expect(ppk.publicLineLengths.length).toBeGreaterThan(2);
  expect(ppk.privateLineLengths.length).toBeGreaterThan(1);
  expect(ppk.mac).toBe(ppkMac(3, ppk.algorithm, ppk.comment, ppk.publicBlob, ppk.privateBlob));

  const { fields, remaining } = readSshStrings(ppk.privateBlob, 4);
  expect(remaining).toBe(0);
  const [n, e, d, iqmp, p, q] = original.fieldsHex;
  expect(fields.map(hex)).toEqual([d, p, q, iqmp]);
  expect(n).toBeTruthy();
  expect(e).toBeTruthy();
});

test("round-trips PPK v3 files back to equivalent OpenSSH private keys", async () => {
  const handler = await initializedHandler();
  for (const { name, fixture, algorithm } of fixtures) {
    const ppkFile = await convert(handler, encode(fixture), opensshFrom, ppkTo, `${name}.key`);
    const opensshFile = await convert(handler, ppkFile.bytes, ppkFrom, opensshTo, `${name}.ppk`);
    expect(opensshFile.name).toBe(`${name}.key`);
    const text = decode(opensshFile.bytes);
    expect(text.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----\n")).toBe(true);
    expect(text.endsWith("-----END OPENSSH PRIVATE KEY-----\n")).toBe(true);
    expect(text).not.toContain("\r");
    expect(text.split("\n").every((line) => line.length <= 70)).toBe(true);

    const parsed = parseOpenSsh(text);
    expect(parsed.type).toBe(algorithm);
    expect(parsed.paddingLength).toBeGreaterThan(0);
    assertRoundTrip(parseOpenSsh(fixture), parsed);
  }
});

test("accepts unencrypted PPK v2 input using its SHA-1 MAC and outputs PPK v3", async () => {
  const handler = await initializedHandler();
  for (const { name, fixture } of fixtures) {
    const v3File = await convert(handler, encode(fixture), opensshFrom, ppkTo, `${name}.key`);
    const v2Bytes = makePpkVersion(v3File.bytes, 2);
    const v2 = parsePpk(v2Bytes);
    expect(v2.version).toBe(2);
    expect(v2.mac).toHaveLength(40);

    const opensshFile = await convert(handler, v2Bytes, ppkFrom, opensshTo, `${name}.v2.ppk`);
    assertRoundTrip(parseOpenSsh(fixture), parseOpenSsh(decode(opensshFile.bytes)));

    const rewrittenFile = await convert(
      handler,
      opensshFile.bytes,
      opensshFrom,
      ppkTo,
      `${name}.key`,
    );
    const rewritten = parsePpk(rewrittenFile.bytes);
    expect(rewritten.version).toBe(3);
    expect(rewritten.algorithm).toBe(v2.algorithm);
    expect(hex(rewritten.publicBlob)).toBe(hex(v2.publicBlob));
    expect(hex(rewritten.privateBlob)).toBe(hex(v2.privateBlob));
    expect(hex(rewritten.comment)).toBe(hex(v2.comment));
    expect(rewritten.mac).toBe(
      ppkMac(
        3,
        rewritten.algorithm,
        rewritten.comment,
        rewritten.publicBlob,
        rewritten.privateBlob,
      ),
    );
  }
});

test("preserves raw PPK comment bytes and normalizes OpenSSH line breaks in PPK comments", async () => {
  const handler = await initializedHandler();
  const originalComment = encode("convert-test-ed25519");
  const newlineComment = encode("line1\nline2\r\nabcdefg");
  expect(newlineComment.length).toBe(originalComment.length);

  const withNewline = mutateOpenSsh(ED25519_OPENSSH, (body) =>
    replaceBytesOnce(body, originalComment, newlineComment),
  );
  const ppkWithNewline = await convert(handler, withNewline, opensshFrom, ppkTo, "newline.key");
  const parsedNewline = parsePpk(ppkWithNewline.bytes);
  expect(decode(parsedNewline.comment)).toBe("line1 line2 abcdefg");
  expect(parsedNewline.mac).toBe(
    ppkMac(
      3,
      parsedNewline.algorithm,
      parsedNewline.comment,
      parsedNewline.publicBlob,
      parsedNewline.privateBlob,
    ),
  );
  const backNewline = await convert(
    handler,
    ppkWithNewline.bytes,
    ppkFrom,
    opensshTo,
    "newline.ppk",
  );
  expect(parseOpenSsh(decode(backNewline.bytes)).commentHex).toBe(
    hex(encode("line1 line2 abcdefg")),
  );

  const rawComment = new Uint8Array(originalComment.length);
  rawComment.set([0xff, 0xfe, 0x80]);
  for (let i = 3; i < rawComment.length; i++) rawComment[i] = 64 + i;
  const withRaw = mutateOpenSsh(ED25519_OPENSSH, (body) =>
    replaceBytesOnce(body, originalComment, rawComment),
  );
  const ppkWithRaw = await convert(handler, withRaw, opensshFrom, ppkTo, "raw.key");
  const parsedRaw = parsePpk(ppkWithRaw.bytes);
  expect(hex(parsedRaw.comment)).toBe(hex(rawComment));
  expect(parsedRaw.mac).toBe(
    ppkMac(3, parsedRaw.algorithm, parsedRaw.comment, parsedRaw.publicBlob, parsedRaw.privateBlob),
  );
  const backRaw = await convert(handler, ppkWithRaw.bytes, ppkFrom, opensshTo, "raw.ppk");
  expect(parseOpenSsh(decode(backRaw.bytes)).commentHex).toBe(hex(rawComment));
});

test("rejects malformed and invalid OpenSSH keys", async () => {
  const handler = await initializedHandler();
  const convertEd = (bytes: Uint8Array) => convert(handler, bytes, opensshFrom, ppkTo, "bad.key");

  await expect(convertEd(encode("not a key"))).rejects.toThrow("not an OpenSSH private key");
  await expect(
    convertEd(
      encode(decode(encode(ED25519_OPENSSH)).replace("-----END OPENSSH PRIVATE KEY-----\n", "")),
    ),
  ).rejects.toThrow();

  await expect(
    convertEd(encode(decode(encode(ED25519_OPENSSH)).replace("b3Blbn", "!3Blbn"))),
  ).rejects.toThrow();

  const encrypted = encode(
    [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      bytesToBase64(concatBytes([encode("openssh-key-v1\0"), sshString(encode("aes256-ctr"))])),
      "-----END OPENSSH PRIVATE KEY-----",
      "",
    ].join("\n"),
  );
  await expect(convertEd(encrypted)).rejects.toThrow("Encrypted OpenSSH keys are not supported");
  await expect(
    convertEd(
      mutateOpenSsh(ED25519_OPENSSH, (body) =>
        replaceBytesOnce(body, encode("ssh-ed25519"), encode("ssh-dss-xxx")),
      ),
    ),
  ).rejects.toThrow();

  await expect(
    convertEd(
      mutateOpenSsh(ED25519_OPENSSH, (body) => {
        const copy = body.slice();
        copy[0] ^= 1;
        return copy;
      }),
    ),
  ).rejects.toThrow();
  await expect(
    convertEd(mutateOpenSsh(ED25519_OPENSSH, (body) => body.slice(0, -1))),
  ).rejects.toThrow();
  await expect(
    convertEd(mutateOpenSsh(ED25519_OPENSSH, (body) => concatBytes([body, new Uint8Array([0])]))),
  ).rejects.toThrow();

  const parsedEd = parseOpenSsh(ED25519_OPENSSH);
  await expect(
    convertEd(
      mutateOpenSsh(ED25519_OPENSSH, (body) => {
        const copy = body.slice();
        copy[parsedEd.privateSectionOffset + 7] ^= 1;
        return copy;
      }),
    ),
  ).rejects.toThrow();
  await expect(
    convertEd(
      mutateOpenSsh(ED25519_OPENSSH, (body) => {
        const copy = body.slice();
        copy[copy.length - 1] ^= 1;
        return copy;
      }),
    ),
  ).rejects.toThrow();

  const edPublicBlob = base64ToBytes(ED25519_PUBLIC_BASE64);
  const edPublicKey = readSshStrings(edPublicBlob, 2).fields[1];
  await expect(
    convertEd(
      mutateOpenSsh(ED25519_OPENSSH, (body) => {
        const mutated = edPublicKey.slice();
        mutated[0] ^= 1;
        return replaceBytesOnce(body, edPublicKey, mutated);
      }),
    ),
  ).rejects.toThrow();

  await expect(
    convertEd(
      mutateOpenSsh(RSA_OPENSSH, (body) =>
        replaceBytesOnce(
          body,
          new Uint8Array([0, 0, 0, 3, 1, 0, 1]),
          new Uint8Array([0, 0, 0, 3, 0, 0, 1]),
        ),
      ),
    ),
  ).rejects.toThrow();
});

test("rejects PPK files with invalid MACs, encryption, versions, or structure", async () => {
  const handler = await initializedHandler();
  const validV3 = (
    await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519")
  ).bytes;
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");

  const parsed = parsePpk(validV3);
  const badV3Mac = serializePpk({
    ...parsed,
    mac: (parsed.mac[0] === "0" ? "1" : "0") + parsed.mac.slice(1),
  });
  await expect(convertPpk(badV3Mac)).rejects.toThrow("PPK MAC validation failed");

  const validV2 = makePpkVersion(validV3, 2);
  const parsedV2 = parsePpk(validV2);
  const badV2Mac = serializePpk({
    ...parsedV2,
    mac: (parsedV2.mac[0] === "0" ? "1" : "0") + parsedV2.mac.slice(1),
  });
  await expect(convertPpk(badV2Mac)).rejects.toThrow("PPK MAC validation failed");

  await expect(
    convertPpk(encode(decode(validV3).replace("Encryption: none", "Encryption: aes256-cbc"))),
  ).rejects.toThrow("Encrypted PPK keys are not supported");
  await expect(convertPpk(encode(decode(validV3).replace("File-3:", "File-1:")))).rejects.toThrow(
    "PPK version 1 is not supported",
  );
  await expect(convertPpk(encode(decode(validV3).replace("File-3:", "File-4:")))).rejects.toThrow(
    "PPK version 4 is not supported",
  );
  await expect(
    convertPpk(encode(decode(validV3).replace("ssh-ed25519", "ssh-dss-xxx"))),
  ).rejects.toThrow("Only RSA and Ed25519 keys are supported");
  await expect(
    convertPpk(encode(decode(validV3).replace("Public-Lines: 2", "Public-Lines: 3"))),
  ).rejects.toThrow();
  await expect(convertPpk(concatBytes([validV3, encode("trailing\n")]))).rejects.toThrow();

  const lines = decode(validV3).split("\n");
  lines[4] = lines[4].slice(0, -1);
  await expect(convertPpk(encode(lines.join("\n")))).rejects.toThrow();
});

test("rejects PPK files whose RSA or Ed25519 key material is inconsistent", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");

  const edPpk = (await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519"))
    .bytes;
  const wrongEdLength = rebuildPpkPrivate(edPpk, (privateBlob) => {
    const copy = privateBlob.slice();
    copy[3] = 31;
    return copy;
  });
  await expect(convertPpk(wrongEdLength)).rejects.toThrow();

  const rsaPpk = (await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa")).bytes;
  const wrongP = rebuildPpkPrivate(rsaPpk, (privateBlob) => {
    const { fields, remaining } = readSshStrings(privateBlob, 4);
    expect(remaining).toBe(0);
    const p = fields[1].slice();
    p[p.length - 1] ^= 1;
    return buildSshStrings([fields[0], p, fields[2], fields[3]]);
  });
  await expect(convertPpk(wrongP)).rejects.toThrow();

  const wrongIqmp = rebuildPpkPrivate(rsaPpk, (privateBlob) => {
    const { fields } = readSshStrings(privateBlob, 4);
    const iqmp = fields[3].slice();
    iqmp[iqmp.length - 1] ^= 1;
    return buildSshStrings([fields[0], fields[1], fields[2], iqmp]);
  });
  await expect(convertPpk(wrongIqmp)).rejects.toThrow();

  const noncanonicalMpint = rebuildPpkPrivate(rsaPpk, (privateBlob) => {
    const { fields } = readSshStrings(privateBlob, 4);
    const d = fields[0].slice();
    d[0] = 0;
    d[1] &= 0x7f;
    return buildSshStrings([d, fields[1], fields[2], fields[3]]);
  });
  await expect(convertPpk(noncanonicalMpint)).rejects.toThrow();
});

// --- Regression tests added from independent review against PuTTY/OpenSSH ---
// PuTTY's own cryptsuite test vectors (test/cryptsuite.py testPPKLoadSave in
// the PuTTY source tree), at c884da0. PuTTY asserts ppk_save_sb reproduces
// the v3 text byte-for-byte, so these are independent of this implementation.
const PUTTY_CRYPTSUITE_V3 = `PuTTY-User-Key-File-3: ssh-ed25519
Encryption: none
Comment: ed25519-key-20200105
Public-Lines: 2
AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6F
JH1W
Private-Lines: 1
AAAAIGvvIpl8jyqn8Xufkw6v3FnEGtXF3KWw55AP3/AGEBpY
Private-MAC: 816c84093fc4877e8411b8e5139c5ce35d8387a2630ff087214911d67417a54d
`;
const PUTTY_CRYPTSUITE_V2 = `PuTTY-User-Key-File-2: ssh-ed25519
Encryption: none
Comment: ed25519-key-20200105
Public-Lines: 2
AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6F
JH1W
Private-Lines: 1
AAAAIGvvIpl8jyqn8Xufkw6v3FnEGtXF3KWw55AP3/AGEBpY
Private-MAC: 2a629acfcfbe28488a1ba9b6948c36406bc28422
`;

function mpintRaw(value: bigint): Bytes {
  if (value === 0n) return new Uint8Array(0);
  let hex = value.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  if ((bytes[0] & 0x80) !== 0) return concatBytes([new Uint8Array([0]), bytes]);
  return bytes;
}

function bigintModInverse(value: bigint, modulus: bigint): bigint {
  let oldR = modulus;
  let r = ((value % modulus) + modulus) % modulus;
  let oldT = 0n;
  let t = 1n;
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldT, t] = [t, oldT - quotient * t];
  }
  if (oldR !== 1n) throw new Error("not invertible");
  return ((oldT % modulus) + modulus) % modulus;
}

function edPublicFromSeed(seed: Uint8Array): Bytes {
  // Independent derivation via Node's Ed25519 implementation (PKCS#8 seed).
  const der = concatBytes([
    new Uint8Array(Buffer.from("302e020100300506032b657004220420", "hex")),
    new Uint8Array(seed),
  ]);
  const privateKey = createPrivateKey({ key: Buffer.from(der), format: "der", type: "pkcs8" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }) as Buffer;
  return new Uint8Array(spki.subarray(spki.length - 32));
}

function replaceAllBytes(haystack: Uint8Array, search: Uint8Array, replacement: Uint8Array) {
  if (search.length !== replacement.length) throw new Error("Replacement length mismatch");
  const result = haystack.slice();
  let from = 0;
  for (let found = indexOfBytes(result.subarray(from), search); found >= 0;) {
    result.set(replacement, from + found);
    from += found + search.length;
    found = indexOfBytes(result.subarray(from), search);
  }
  return result;
}

function withPpkOverrides(
  valid: Uint8Array,
  overrides: Partial<ReturnType<typeof parsePpk>> & { mac?: string },
) {
  const parsed = parsePpk(valid);
  const merged = { ...parsed, ...overrides };
  const mac =
    overrides.mac ??
    ppkMac(merged.version, merged.algorithm, merged.comment, merged.publicBlob, merged.privateBlob);
  return serializePpk({ ...merged, mac });
}

test("accepts PuTTY cryptsuite v2/v3 vectors and reproduces v3 byte-for-byte", async () => {
  const handler = await initializedHandler();
  for (const vector of [PUTTY_CRYPTSUITE_V3, PUTTY_CRYPTSUITE_V2]) {
    const opensshFile = await convert(handler, encode(vector), ppkFrom, opensshTo, "crypt.ppk");
    const parsed = parseOpenSsh(decode(opensshFile.bytes));
    expect(parsed.type).toBe("ssh-ed25519");
    expect(parsed.publicBlobHex).toBe(
      hex(base64ToBytes("AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6FJH1W")),
    );
    // Inner public key copy; matches the public_blob in PuTTY's cryptsuite.
    expect(parsed.fieldsHex[0]).toBe(
      "7242b33387688f57ff218bb639f6d9fd213ba54f3100d5b5cb64ca6e85247d56",
    );
    const back = await convert(handler, opensshFile.bytes, opensshFrom, ppkTo, "crypt.key");
    expect(decode(back.bytes)).toBe(PUTTY_CRYPTSUITE_V3);
  }
});

test("rejects uppercase PPK MACs, leading-zero versions and header tampering", async () => {
  const handler = await initializedHandler();
  const valid = (await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519"))
    .bytes;
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const parsed = parsePpk(valid);

  // PuTTY compares the MAC text with strcmp against lowercase hex.
  await expect(
    convertPpk(withPpkOverrides(valid, { mac: parsed.mac.toUpperCase() })),
  ).rejects.toThrow("PPK MAC validation failed");
  await expect(convertPpk(encode(decode(valid).replace("File-3:", "File-03:")))).rejects.toThrow(
    "PPK version 03 is not supported",
  );

  const lines = decode(valid).split("\n");
  const duplicated = [...lines.slice(0, 3), lines[2], ...lines.slice(3)].join("\n");
  await expect(convertPpk(encode(duplicated))).rejects.toThrow();
  const reordered = [lines[0], lines[2], lines[1], ...lines.slice(3)].join("\n");
  await expect(convertPpk(encode(reordered))).rejects.toThrow();
  const missingMac = lines.filter((line) => !line.startsWith("Private-MAC:")).join("\n");
  await expect(convertPpk(encode(missingMac))).rejects.toThrow();
  await expect(
    convertPpk(encode(decode(valid).replace("Public-Lines: 2", "Public-Lines: 999999999"))),
  ).rejects.toThrow();

  const longLines = decode(valid).split("\n");
  longLines[4] = longLines[4] + "AAAA";
  await expect(convertPpk(encode(longLines.join("\n")))).rejects.toThrow();

  // Header algorithm inconsistent with the public blob, with a MAC recomputed
  // over the inconsistent header, must still be rejected.
  const rsaHeader = withPpkOverrides(valid, { algorithm: "ssh-rsa" });
  await expect(convertPpk(rsaHeader)).rejects.toThrow();

  await expect(
    convertPpk(concatBytes([new Uint8Array([0xef, 0xbb, 0xbf]), valid])),
  ).rejects.toThrow();
  await expect(convertPpk(new Uint8Array(0))).rejects.toThrow();
  await expect(convertPpk(new Uint8Array(1024 * 1024).fill(65))).rejects.toThrow();
});

test("rejects RSA keys with composite factors, bad exponents and malformed mpints", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");

  // p composite (10007*10009, both factors > small-prime trial division),
  // q prime, with d a trueinverse modulo lcm(p-1, q-1): every congruence
  // check passes, only primality of p can reject this key.
  const p = 10007n * 10009n;
  const q = 101n;
  const e = 65537n;
  const n = p * q;
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  const lambda = ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);
  const d = bigintModInverse(e, lambda);
  const iqmp = bigintModInverse(q, p);
  const publicBlob = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(e)),
    sshString(mpintRaw(n)),
  ]);
  const privateBlob = buildSshStrings([mpintRaw(d), mpintRaw(p), mpintRaw(q), mpintRaw(iqmp)]);
  const comment = encode("composite");
  const mac = ppkMac(3, "ssh-rsa", comment, publicBlob, privateBlob);
  const compositePpk = serializePpk({
    version: 3,
    algorithm: "ssh-rsa",
    encryption: "none",
    comment,
    publicBlob,
    privateBlob,
    mac,
    publicLineLengths: [],
    privateLineLengths: [],
    trailing: false,
  });
  await expect(convertPpk(compositePpk)).rejects.toThrow();

  const rsaPpk = (await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa")).bytes;
  const negativeMpint = rebuildPpkPrivate(rsaPpk, (blob) => {
    const { fields } = readSshStrings(blob, 4);
    const bad = fields[0].slice();
    bad[0] |= 0x80;
    return buildSshStrings([bad, fields[1], fields[2], fields[3]]);
  });
  await expect(convertPpk(negativeMpint)).rejects.toThrow();

  const zeroIqmp = rebuildPpkPrivate(rsaPpk, (blob) => {
    const { fields } = readSshStrings(blob, 4);
    return buildSshStrings([fields[0], fields[1], fields[2], new Uint8Array(0)]);
  });
  await expect(convertPpk(zeroIqmp)).rejects.toThrow();

  const rsaParsed = parsePpk(rsaPpk);
  const exponentOnePublic = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(1n)),
    sshString(mpintRaw(BigInt("0x" + hex(readSshStrings(rsaParsed.publicBlob, 3).fields[2])))),
  ]);
  await expect(
    convertPpk(withPpkOverrides(rsaPpk, { publicBlob: exponentOnePublic })),
  ).rejects.toThrow();
});

test("rejects Ed25519 keys whose seed does not derive the public key", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "bad.key");

  const edPublicKey = readSshStrings(base64ToBytes(ED25519_PUBLIC_BASE64), 2).fields[1];
  const wrongPublic = edPublicKey.slice();
  wrongPublic[0] ^= 1;
  const wrongPublicBlob = concatBytes([sshString(encode("ssh-ed25519")), sshString(wrongPublic)]);

  const edPpk = (await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519"))
    .bytes;
  await expect(
    convertPpk(withPpkOverrides(edPpk, { publicBlob: wrongPublicBlob })),
  ).rejects.toThrow();

  // Flip every embedded copy of the public key consistently, so only the
  // seed-to-public derivation check can reject the OpenSSH key.
  const allCopiesWrong = mutateOpenSsh(ED25519_OPENSSH, (body) =>
    replaceAllBytes(body, edPublicKey, wrongPublic),
  );
  await expect(convertOpenssh(allCopiesWrong)).rejects.toThrow();
});

test("handles PuTTY little-endian trimmed Ed25519 seeds and rejects overlong seeds", async () => {
  const handler = await initializedHandler();
  const seed = new Uint8Array(32);
  seed.fill(0x11);
  seed[31] = 0;
  const publicKey = edPublicFromSeed(seed);
  const publicBlob = concatBytes([sshString(encode("ssh-ed25519")), sshString(publicKey)]);
  const comment = encode("short-seed");

  const trimmedPrivate = sshString(seed.subarray(0, 31));
  const trimmedPpk = serializePpk({
    version: 3,
    algorithm: "ssh-ed25519",
    encryption: "none",
    comment,
    publicBlob,
    privateBlob: trimmedPrivate,
    mac: ppkMac(3, "ssh-ed25519", comment, publicBlob, trimmedPrivate),
    publicLineLengths: [],
    privateLineLengths: [],
    trailing: false,
  });
  const opensshFile = await convert(handler, trimmedPpk, ppkFrom, opensshTo, "short.ppk");
  const parsed = parseOpenSsh(decode(opensshFile.bytes));
  // The OpenSSH secret must be the full 32-byte seed followed by the public key.
  expect(parsed.fieldsHex[1]).toBe(hex(seed) + hex(publicKey));

  const overlongPrivate = sshString(concatBytes([seed, new Uint8Array([0])]));
  const overlongPpk = serializePpk({
    version: 3,
    algorithm: "ssh-ed25519",
    encryption: "none",
    comment,
    publicBlob,
    privateBlob: overlongPrivate,
    mac: ppkMac(3, "ssh-ed25519", comment, publicBlob, overlongPrivate),
    publicLineLengths: [],
    privateLineLengths: [],
    trailing: false,
  });
  await expect(convert(handler, overlongPpk, ppkFrom, opensshTo, "long.ppk")).rejects.toThrow();
});

test("truncates PPK comments at NUL bytes in both directions", async () => {
  const handler = await initializedHandler();
  const originalComment = encode("convert-test-ed25519");

  const nulComment = originalComment.slice();
  nulComment[3] = 0;
  const withNul = mutateOpenSsh(ED25519_OPENSSH, (body) =>
    replaceBytesOnce(body, originalComment, nulComment),
  );
  const ppkFile = await convert(handler, withNul, opensshFrom, ppkTo, "nul.key");
  const ppk = parsePpk(ppkFile.bytes);
  expect(decode(ppk.comment)).toBe("con");
  expect(ppk.mac).toBe(ppkMac(3, ppk.algorithm, ppk.comment, ppk.publicBlob, ppk.privateBlob));

  const valid = (await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519"))
    .bytes;
  const parsed = parsePpk(valid);
  const nulPpkComment = concatBytes([encode("abc"), new Uint8Array([0]), encode("def")]);
  const nulPpk = withPpkOverrides(valid, {
    comment: nulPpkComment,
    mac: ppkMac(
      parsed.version,
      parsed.algorithm,
      encode("abc"),
      parsed.publicBlob,
      parsed.privateBlob,
    ),
  });
  const opensshFile = await convert(handler, nulPpk, ppkFrom, opensshTo, "nul.ppk");
  expect(parseOpenSsh(decode(opensshFile.bytes)).commentHex).toBe(hex(encode("abc")));
});

test("rejects further malformed OpenSSH envelopes", async () => {
  const handler = await initializedHandler();
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "bad.key");

  await expect(convertOpenssh(new Uint8Array(0))).rejects.toThrow();
  await expect(convertOpenssh(new Uint8Array(1024 * 1024).fill(65))).rejects.toThrow();
  await expect(
    convertOpenssh(encode(decode(encode(ED25519_OPENSSH)) + "garbage\n")),
  ).rejects.toThrow();

  const twoKeys = pemFromBody(
    concatBytes([
      encode("openssh-key-v1\0"),
      sshString(encode("none")),
      sshString(encode("none")),
      sshString(new Uint8Array(0)),
      u32(2),
    ]),
  );
  await expect(convertOpenssh(twoKeys)).rejects.toThrow("exactly one key");

  const bcryptKdf = pemFromBody(
    concatBytes([
      encode("openssh-key-v1\0"),
      sshString(encode("none")),
      sshString(encode("bcrypt")),
      sshString(new Uint8Array(0)),
      u32(1),
    ]),
  );
  await expect(convertOpenssh(bcryptKdf)).rejects.toThrow(
    "Encrypted OpenSSH keys are not supported",
  );
});

// Builds a PPK whose RSA numbers satisfy every congruence/bound check, so
// acceptance or rejection hinges on primality of the factors alone.
// Test primes found by deterministic prime search (not key material):
// PRIME_1024 is the smallest prime above 2^1023, PRIME_512_A the largest
// prime below 2^512, PRIME_512_B the smallest prime at/above 2^1023/PRIME_512_A
// (so PRIME_512_A * PRIME_512_B is exactly 1024 bits), and PRIME_511 the
// largest prime below 2^511 (so PRIME_512_A * PRIME_511 is exactly 1023 bits).
const PRIME_1024 = BigInt(
  "0x8000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000483",
);
const PRIME_512_A = BigInt(
  "0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffdc7",
);
const PRIME_512_B = BigInt(
  "0x80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000329",
);
const PRIME_511 = BigInt(
  "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff45",
);

function rsaPpkFromFactors(p: bigint, q: bigint, e: bigint) {
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  const lambda = ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);
  const d = bigintModInverse(e, lambda);
  const iqmp = bigintModInverse(q, p);
  const n = p * q;
  const publicBlob = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(e)),
    sshString(mpintRaw(n)),
  ]);
  const privateBlob = buildSshStrings([mpintRaw(d), mpintRaw(p), mpintRaw(q), mpintRaw(iqmp)]);
  const comment = encode("mr-test");
  return serializePpk({
    version: 3,
    algorithm: "ssh-rsa",
    encryption: "none",
    comment,
    publicBlob,
    privateBlob,
    mac: ppkMac(3, "ssh-rsa", comment, publicBlob, privateBlob),
    publicLineLengths: [],
    privateLineLengths: [],
    trailing: false,
  });
}

test("Miller-Rabin boundary primes are accepted", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "mr.ppk");

  // Smallest-prime boundary path (equality with a trial-division prime).
  // Cofactors are large enough that every modulus here is >= 1024 bits, as
  // required by the minimum-modulus check in validateKeyInfo.
  await expect(convertPpk(rsaPpkFromFactors(3n, PRIME_1024, 65537n))).resolves.toBeTruthy();
  // Largest prime below 2^64: deterministic Miller-Rabin path.
  await expect(
    convertPpk(rsaPpkFromFactors(18446744073709551557n, PRIME_1024, 65537n)),
  ).resolves.toBeTruthy();
  // Smallest prime above 2^64 (2^64 + 13): randomized Miller-Rabin path.
  // Primes pass every base, so acceptance is exact, never probabilistic.
  await expect(
    convertPpk(rsaPpkFromFactors(18446744073709551629n, PRIME_1024, 65537n)),
  ).resolves.toBeTruthy();
});

test("rejects invalid RSA factors <= 2", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");

  // 2 is prime, but it is not a valid RSA prime factor; validateKeyInfo
  // explicitly rejects factors <= 2.
  await expect(convertPpk(rsaPpkFromFactors(2n, PRIME_1024, 65537n))).rejects.toThrow();
});

test("Miller-Rabin rejects composites and strong pseudoprimes, repeatedly", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "mr.ppk");

  // 3215031751 = 151 * 751 * 28351 is a strong pseudoprime to bases 2, 3, 5, 7
  // and has no factor among the trial-division primes (all factors > 97).
  const spsp = rsaPpkFromFactors(3215031751n, PRIME_1024, 65537n);
  await expect(convertPpk(spsp)).rejects.toThrow();

  // Composite above 2^64: (2^64 + 13) * 101 with a 1024-bit prime cofactor.
  // Only the randomized Miller-Rabin path can reject this (no factor <= 97
  // divides p, and the modulus is >= 1024 bits).
  const bigComposite = rsaPpkFromFactors(18446744073709551629n * 101n, PRIME_1024, 65537n);
  for (let i = 0; i < 3; i++) {
    await expect(convertPpk(bigComposite)).rejects.toThrow();
  }
  // Repeated randomized validation of a genuine RSA key never rejects it.
  for (let i = 0; i < 3; i++) {
    const file = await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa");
    await expect(
      convert(handler, file.bytes, ppkFrom, opensshTo, "id_rsa.ppk"),
    ).resolves.toBeTruthy();
  }
});

test("random base sampling discards out-of-range draws and recovers", async () => {
  const handler = await initializedHandler();
  const valid = rsaPpkFromFactors(18446744073709551629n, PRIME_1024, 65537n);
  // oxlint-disable-next-line typescript/unbound-method
  const original = crypto.getRandomValues;
  let calls = 0;
  try {
    // First two draws are all-ones (out of range after masking, so the
    // rejection sampler must discard them); later draws use real randomness.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    crypto.getRandomValues = ((array: Uint8Array) => {
      calls++;
      if (calls <= 2) array.fill(0xff);
      else original.call(crypto, array);
      return array;
    }) as typeof crypto.getRandomValues;
    const file = await convert(handler, valid, ppkFrom, opensshTo, "mr.ppk");
    expect(file.name).toBe("mr.key");
    // The first prime (2^64 + 13) goes through the randomized path: 64 rounds
    // need 64 accepted draws, plus the 2 mocked all-ones draws that must be
    // discarded and resampled within the first round — at least 66 draws in
    // total for that prime alone (the cofactor's rounds and the output
    // checkint draw only increase the count further).
    expect(calls).toBeGreaterThanOrEqual(66);
  } finally {
    crypto.getRandomValues = original;
  }
});

test("parseMpint enforces OpenSSH's 2048-byte bignum limit exactly", () => {
  // OpenSSH (sshbuf_get_bignum2): at most 2049 encoded bytes, and at exactly
  // 2049 bytes the first byte must be the 0x00 positive-sign prefix.
  const max2048 = new Uint8Array(2048);
  max2048[0] = 0x01;
  expect(parseMpint(max2048)).toBe(1n << 16376n);

  const canonical2049 = new Uint8Array(2049);
  canonical2049[1] = 0x80;
  expect(parseMpint(canonical2049)).toBe(1n << 16383n);

  const nonzeroLeading2049 = new Uint8Array(2049);
  nonzeroLeading2049[0] = 0x01;
  expect(() => parseMpint(nonzeroLeading2049)).toThrow();

  const maxLeading2049 = new Uint8Array(2049);
  maxLeading2049[0] = 0x7f;
  expect(() => parseMpint(maxLeading2049)).toThrow();

  const tooBig = new Uint8Array(2050);
  tooBig[1] = 0x80;
  expect(() => parseMpint(tooBig)).toThrow();
});

// Builds an OpenSSH RSA private key from explicit factors (test helper).
function openSshRsaFromFactors(p: bigint, q: bigint, e: bigint) {
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  const lambda = ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);
  const d = bigintModInverse(e, lambda);
  const iqmp = bigintModInverse(q, p);
  const n = p * q;
  const publicBlob = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(e)),
    sshString(mpintRaw(n)),
  ]);
  const unpadded = concatBytes([
    u32(0x01020304),
    u32(0x01020304),
    sshString(encode("ssh-rsa")),
    buildSshStrings([
      mpintRaw(n),
      mpintRaw(e),
      mpintRaw(d),
      mpintRaw(iqmp),
      mpintRaw(p),
      mpintRaw(q),
    ]),
    sshString(encode("mr-test")),
  ]);
  const paddingLength = (8 - (unpadded.length % 8)) % 8;
  const padding = new Uint8Array(paddingLength);
  for (let i = 0; i < paddingLength; i++) padding[i] = i + 1;
  const body = concatBytes([
    encode("openssh-key-v1\0"),
    sshString(encode("none")),
    sshString(encode("none")),
    sshString(new Uint8Array(0)),
    u32(1),
    sshString(publicBlob),
    sshString(concatBytes([unpadded, padding])),
  ]);
  return pemFromBody(body);
}

test("enforces OpenSSH's 1024-bit minimum RSA modulus in both directions", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "mr.ppk");
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "mr.key");

  // Exactly 1024-bit modulus (PRIME_512_A * PRIME_512_B): accepted both ways.
  const at1024Ppk = rsaPpkFromFactors(PRIME_512_A, PRIME_512_B, 65537n);
  const openssh1024 = await convertPpk(at1024Ppk);
  await expect(convertOpenssh(openssh1024.bytes)).resolves.toBeTruthy();
  await expect(
    convertOpenssh(openSshRsaFromFactors(PRIME_512_A, PRIME_512_B, 65537n)),
  ).resolves.toBeTruthy();

  // 1023-bit modulus (PRIME_512_A * PRIME_511): every other validation passes
  // (prime factors, congruences), so only the minimum-size check can reject.
  await expect(convertPpk(rsaPpkFromFactors(PRIME_512_A, PRIME_511, 65537n))).rejects.toThrow();
  await expect(
    convertOpenssh(openSshRsaFromFactors(PRIME_512_A, PRIME_511, 65537n)),
  ).rejects.toThrow();
});
