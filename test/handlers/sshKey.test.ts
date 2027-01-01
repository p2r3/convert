import { expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import Formats from "../../src/Formats.ts";
import sshKeyHandler from "../../src/handlers/sshKey.ts";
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

function flipLast(bytes: Bytes) {
  const copy = bytes.slice();
  copy[copy.length - 1] ^= 1;
  return copy;
}

function flipMac(mac: string) {
  return (mac[0] === "0" ? "1" : "0") + mac.slice(1);
}

function bytesToBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(text: string): Bytes {
  return new Uint8Array(Buffer.from(text, "base64"));
}

function base64Lines(bytes: Uint8Array, width: number) {
  const text = bytesToBase64(bytes);
  const lines: string[] = [];
  for (let offset = 0; offset < text.length; offset += width) {
    lines.push(text.slice(offset, offset + width));
  }
  return lines;
}

function pemFromBody(body: Uint8Array) {
  return encode(
    [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      ...base64Lines(body, 70),
      "-----END OPENSSH PRIVATE KEY-----",
      "",
    ].join("\n"),
  );
}

function openSshBody(fixture: string) {
  const lines = fixture.trim().split(/\r?\n/);
  return base64ToBytes(lines.slice(1, -1).join(""));
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array) {
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (needle.every((byte, offset) => haystack[i + offset] === byte)) return i;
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
  const reader = makeReader(bytes);
  const fields: Bytes[] = Array.from({ length: count }, () => reader.str());
  return { fields, remaining: reader.remaining };
}

function buildSshStrings(fields: Uint8Array[]): Bytes {
  return concatBytes(fields.map(sshString));
}

function makeReader(bytes: Uint8Array, start = 0) {
  let offset = start;
  const readU32 = () => {
    if (offset + 4 > bytes.length) throw new Error("Truncated test data");
    const value =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0;
    offset += 4;
    return value;
  };
  const readString = () => {
    const length = readU32();
    if (offset + length > bytes.length) throw new Error("Truncated test data");
    const value = bytes.subarray(offset, offset + length);
    offset += length;
    return value;
  };
  return {
    u32: readU32,
    str: readString,
    get remaining() {
      return bytes.length - offset;
    },
  };
}

function parseOpenSsh(fixture: string) {
  const body = openSshBody(fixture);
  const outer = makeReader(body, 15);
  const cipher = decode(outer.str());
  const kdf = decode(outer.str());
  const kdfOptionsHex = hex(outer.str());
  const keyCount = outer.u32();
  const publicBlob = outer.str();
  const privateSection = outer.str();
  const outerTrailing = outer.remaining;

  const priv = makeReader(privateSection);
  const check1 = priv.u32();
  const check2 = priv.u32();
  const type = decode(priv.str());
  const fieldCount = type === "ssh-ed25519" ? 2 : type === "ssh-rsa" ? 6 : -1;
  if (fieldCount < 0) throw new Error(`Unexpected key type ${type}`);
  const fields: Bytes[] = [];
  for (let i = 0; i < fieldCount; i++) fields.push(priv.str());
  const comment = priv.str();
  const padding = privateSection.subarray(privateSection.length - priv.remaining);
  const paddingOk =
    privateSection.length % 8 === 0 && padding.every((byte, index) => byte === ((index + 1) & 255));

  return {
    magic: hex(body.subarray(0, 15)),
    cipher,
    kdf,
    kdfOptionsHex,
    keyCount,
    publicBlobHex: hex(publicBlob),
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

function parsePpk(input: Uint8Array) {
  const lines = decode(input).split(/\r?\n/);
  const header = /^PuTTY-User-Key-File-([0-9]+): (.+)$/.exec(lines[0]);
  if (!header) throw new Error("Invalid test PPK header");
  let index = 3;
  const takeBlob = () => {
    const count = Number(lines[index++].split(": ")[1]);
    const blob = base64ToBytes(lines.slice(index, index + count).join(""));
    index += count;
    return blob;
  };
  const publicBlob = takeBlob();
  const privateBlob = takeBlob();
  return {
    version: Number(header[1]),
    algorithm: header[2],
    encryption: lines[1].slice("Encryption: ".length),
    comment: encode(lines[2].slice("Comment: ".length)),
    publicBlob,
    privateBlob,
    mac: lines[index++].slice("Private-MAC: ".length),
    trailing: lines.slice(index).some((line) => line.length > 0),
  };
}

type PpkInfo = ReturnType<typeof parsePpk>;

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

function serializePpk(info: PpkInfo) {
  const publicLines = base64Lines(info.publicBlob, 64);
  const privateLines = base64Lines(info.privateBlob, 64);
  const lines: Bytes[] = [
    encode(`PuTTY-User-Key-File-${info.version}: ${info.algorithm}`),
    encode(`Encryption: ${info.encryption}`),
    concatBytes([encode("Comment: "), info.comment]),
    encode(`Public-Lines: ${publicLines.length}`),
    ...publicLines.map(encode),
    encode(`Private-Lines: ${privateLines.length}`),
    ...privateLines.map(encode),
    encode(`Private-MAC: ${info.mac}`),
  ];
  return concatBytes(lines.map((line) => concatBytes([line, encode("\n")])));
}

function ppkMacFor(info: PpkInfo) {
  return ppkMac(3, info.algorithm, info.comment, info.publicBlob, info.privateBlob);
}

function mutatePpk(input: Uint8Array, changes: Partial<PpkInfo> & { mac?: string }) {
  const parsed = parsePpk(input);
  const merged = { ...parsed, ...changes };
  const mac =
    changes.mac ??
    ppkMac(merged.version, merged.algorithm, merged.comment, merged.publicBlob, merged.privateBlob);
  return serializePpk({ ...merged, mac });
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
  expected: ReturnType<typeof parseOpenSsh>,
  actual: ReturnType<typeof parseOpenSsh>,
) {
  expect(actual.magic).toBe(expected.magic);
  expect(actual.cipher).toBe("none");
  expect(actual.kdf).toBe("none");
  expect(actual.kdfOptionsHex).toBe("");
  expect(actual.keyCount).toBe(1);
  expect(actual.publicBlobHex).toBe(expected.publicBlobHex);
  expect(actual.type).toBe(expected.type);
  expect(actual.fieldsHex).toEqual(expected.fieldsHex);
  expect(actual.commentHex).toBe(expected.commentHex);
  expect(actual.check1).toBe(actual.check2);
  expect(actual.paddingOk).toBe(true);
  expect(actual.outerTrailing).toBe(0);
}

const fixtures = [
  { name: "ed25519", fixture: ED25519_OPENSSH, algorithm: "ssh-ed25519" },
  { name: "rsa", fixture: RSA_OPENSSH, algorithm: "ssh-rsa" },
];

// PuTTY's own cryptsuite vectors (test/cryptsuite.py testPPKLoadSave).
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

test("declares both conversion directions", async () => {
  const handler = new sshKeyHandler();
  for (const format of handler.supportedFormats) {
    expect(format.from).toBe(true);
    expect(format.to).toBe(true);
  }
  await handler.init();
  expect(handler.ready).toBe(true);
});

test("converts OpenSSH Ed25519 keys to PPK v3 and round-trips", async () => {
  const handler = await initializedHandler();
  const ppkFile = await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519");
  expect(ppkFile.name).toBe("id_ed25519.ppk");
  const ppk = parsePpk(ppkFile.bytes);
  expect(ppk.version).toBe(3);
  expect(ppk.algorithm).toBe("ssh-ed25519");
  expect(ppk.encryption).toBe("none");
  expect(decode(ppk.comment)).toBe("convert-test-ed25519");
  expect(bytesToBase64(ppk.publicBlob)).toBe(ED25519_PUBLIC_BASE64);
  expect(bytesToBase64(ppk.privateBlob)).toBe(ED25519_PPK_PRIVATE_BASE64);
  expect(ppk.mac).toBe(ppkMacFor(ppk));
  expect(decode(ppkFile.bytes)).not.toContain("\r");
  expect(decode(ppkFile.bytes).endsWith("\n")).toBe(true);

  const opensshFile = await convert(handler, ppkFile.bytes, ppkFrom, opensshTo, "id_ed25519.ppk");
  expect(opensshFile.name).toBe("id_ed25519.key");
  const text = decode(opensshFile.bytes);
  expect(text.startsWith("-----BEGIN OPENSSH PRIVATE KEY-----\n")).toBe(true);
  expect(text.endsWith("-----END OPENSSH PRIVATE KEY-----\n")).toBe(true);
  expect(text).not.toContain("\r");
  expect(text.split("\n").every((line) => line.length <= 70)).toBe(true);
  const parsed = parseOpenSsh(text);
  expect(parsed.type).toBe("ssh-ed25519");
  expect(parsed.paddingLength).toBeGreaterThan(0);
  assertRoundTrip(parseOpenSsh(ED25519_OPENSSH), parsed);
});

test("converts OpenSSH RSA keys to PPK v3 with mapped fields and round-trips", async () => {
  const handler = await initializedHandler();
  const ppkFile = await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa");
  expect(ppkFile.name).toBe("id_rsa.ppk");
  const original = parseOpenSsh(RSA_OPENSSH);
  const ppk = parsePpk(ppkFile.bytes);
  expect(ppk.version).toBe(3);
  expect(ppk.algorithm).toBe("ssh-rsa");
  expect(bytesToBase64(ppk.publicBlob)).toBe(RSA_PUBLIC_BASE64);
  expect(hex(ppk.publicBlob)).toBe(original.publicBlobHex);
  expect(ppk.mac).toBe(ppkMacFor(ppk));

  const { fields, remaining } = readSshStrings(ppk.privateBlob, 4);
  expect(remaining).toBe(0);
  const [n, e, d, iqmp, p, q] = original.fieldsHex;
  expect(fields.map(hex)).toEqual([d, p, q, iqmp]);
  expect(n).toBeTruthy();
  expect(e).toBeTruthy();

  const opensshFile = await convert(handler, ppkFile.bytes, ppkFrom, opensshTo, "id_rsa.ppk");
  const parsed = parseOpenSsh(decode(opensshFile.bytes));
  expect(parsed.type).toBe("ssh-rsa");
  expect(parsed.paddingLength).toBeGreaterThan(0);
  assertRoundTrip(original, parsed);
});

test("accepts unencrypted PPK v2 input and always outputs PPK v3", async () => {
  const handler = await initializedHandler();
  for (const { name, fixture } of fixtures) {
    const v3File = await convert(handler, encode(fixture), opensshFrom, ppkTo, `${name}.key`);
    const v2Bytes = mutatePpk(v3File.bytes, { version: 2 });
    const v2 = parsePpk(v2Bytes);
    expect(v2.version).toBe(2);
    expect(v2.mac).toHaveLength(40);

    const opensshFile = await convert(handler, v2Bytes, ppkFrom, opensshTo, `${name}.v2.ppk`);
    assertRoundTrip(parseOpenSsh(fixture), parseOpenSsh(decode(opensshFile.bytes)));

    const rewritten = parsePpk(
      (await convert(handler, opensshFile.bytes, opensshFrom, ppkTo, `${name}.key`)).bytes,
    );
    expect(rewritten.version).toBe(3);
    expect(rewritten.algorithm).toBe(v2.algorithm);
    expect(hex(rewritten.publicBlob)).toBe(hex(v2.publicBlob));
    expect(hex(rewritten.privateBlob)).toBe(hex(v2.privateBlob));
    expect(hex(rewritten.comment)).toBe(hex(v2.comment));
    expect(rewritten.mac).toBe(ppkMacFor(rewritten));
  }
});

test("accepts PuTTY cryptsuite v2/v3 vectors and reproduces v3 byte-for-byte", async () => {
  const handler = await initializedHandler();
  for (const vector of [PUTTY_CRYPTSUITE_V3, PUTTY_CRYPTSUITE_V2]) {
    const opensshFile = await convert(handler, encode(vector), ppkFrom, opensshTo, "crypt.ppk");
    const parsed = parseOpenSsh(decode(opensshFile.bytes));
    expect(parsed.type).toBe("ssh-ed25519");
    expect(parsed.publicBlobHex).toBe(
      hex(base64ToBytes("AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6FJH1W")),
    );
    expect(parsed.fieldsHex[0]).toBe(
      "7242b33387688f57ff218bb639f6d9fd213ba54f3100d5b5cb64ca6e85247d56",
    );
    const back = await convert(handler, opensshFile.bytes, opensshFrom, ppkTo, "crypt.key");
    expect(decode(back.bytes)).toBe(PUTTY_CRYPTSUITE_V3);
  }
});

test("normalizes PPK comment newlines and truncates at NUL", async () => {
  const handler = await initializedHandler();
  const toPpk = (bytes: Uint8Array) => convert(handler, bytes, opensshFrom, ppkTo, "c.key");
  const toOpenSsh = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "c.ppk");
  const original = encode("convert-test-ed25519");
  const withComment = (comment: Uint8Array) =>
    mutateOpenSsh(ED25519_OPENSSH, (body) => replaceBytesOnce(body, original, comment));
  const newlinePpk = parsePpk((await toPpk(withComment(encode("line1\nline2\r\nabcdefg")))).bytes);
  expect(decode(newlinePpk.comment)).toBe("line1 line2 abcdefg");
  expect(newlinePpk.mac).toBe(ppkMacFor(newlinePpk));
  expect(parseOpenSsh(decode((await toOpenSsh(serializePpk(newlinePpk))).bytes)).commentHex).toBe(
    hex(encode("line1 line2 abcdefg")),
  );

  const nul = original.slice();
  nul[3] = 0;
  const nulPpk = parsePpk((await toPpk(withComment(nul))).bytes);
  expect(decode(nulPpk.comment)).toBe("con");
  expect(nulPpk.mac).toBe(ppkMacFor(nulPpk));

  const valid = (await toPpk(encode(ED25519_OPENSSH))).bytes;
  const parsed = parsePpk(valid);
  const embeddedNul = mutatePpk(valid, {
    comment: concatBytes([encode("abc"), new Uint8Array([0]), encode("def")]),
    mac: ppkMac(3, parsed.algorithm, encode("abc"), parsed.publicBlob, parsed.privateBlob),
  });
  expect(parseOpenSsh(decode((await toOpenSsh(embeddedNul)).bytes)).commentHex).toBe(
    hex(encode("abc")),
  );
});

test("rejects invalid PPK MACs", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const validV3 = (
    await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519")
  ).bytes;
  const parsed = parsePpk(validV3);

  await expect(convertPpk(serializePpk({ ...parsed, mac: flipMac(parsed.mac) }))).rejects.toThrow(
    "PPK MAC validation failed",
  );
  await expect(
    convertPpk(serializePpk({ ...parsed, mac: parsed.mac.toUpperCase() })),
  ).rejects.toThrow("PPK MAC validation failed");

  const parsedV2 = parsePpk(mutatePpk(validV3, { version: 2 }));
  await expect(
    convertPpk(serializePpk({ ...parsedV2, mac: flipMac(parsedV2.mac) })),
  ).rejects.toThrow("PPK MAC validation failed");
});

test("rejects encrypted OpenSSH and PPK keys", async () => {
  const handler = await initializedHandler();
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "enc.key");
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "enc.ppk");

  const encryptedKeys = [
    pemFromBody(concatBytes([encode("openssh-key-v1\0"), sshString(encode("aes256-ctr"))])),
    pemFromBody(
      concatBytes([
        encode("openssh-key-v1\0"),
        sshString(encode("none")),
        sshString(encode("bcrypt")),
        sshString(new Uint8Array(0)),
        u32(1),
      ]),
    ),
  ];
  for (const key of encryptedKeys) {
    await expect(convertOpenssh(key)).rejects.toThrow("Encrypted OpenSSH keys are not supported");
  }

  const validV3 = (
    await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519")
  ).bytes;
  await expect(
    convertPpk(encode(decode(validV3).replace("Encryption: none", "Encryption: aes256-cbc"))),
  ).rejects.toThrow("Encrypted PPK keys are not supported");
});

test("accepts OpenSSH wrapper whitespace and ignores text after END", async () => {
  const handler = await initializedHandler();
  const baseline = (
    await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519.key")
  ).bytes;
  const variants = [
    ED25519_OPENSSH.replace(
      "-----BEGIN OPENSSH PRIVATE KEY-----\n",
      "-----BEGIN OPENSSH PRIVATE KEY-----\n\n",
    ),
    ED25519_OPENSSH.split("\n")
      .map((line) => (line ? `  ${line}  ` : line))
      .join("\n"),
    `${ED25519_OPENSSH}harmless trailing text\n`,
  ];
  for (const variant of variants) {
    const output = await convert(handler, encode(variant), opensshFrom, ppkTo, "variant.key");
    expect(hex(output.bytes)).toBe(hex(baseline));
  }
});

test("rejects missing markers, invalid Base64, and truncated OpenSSH content", async () => {
  const handler = await initializedHandler();
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "bad.key");

  await expect(convertOpenssh(encode("not a key"))).rejects.toThrow("not an OpenSSH private key");
  await expect(
    convertOpenssh(encode(ED25519_OPENSSH.replace("-----BEGIN OPENSSH PRIVATE KEY-----", ""))),
  ).rejects.toThrow();
  await expect(
    convertOpenssh(encode(ED25519_OPENSSH.replace("-----END OPENSSH PRIVATE KEY-----", ""))),
  ).rejects.toThrow();
  await expect(
    convertOpenssh(
      encode("-----END OPENSSH PRIVATE KEY-----\n-----BEGIN OPENSSH PRIVATE KEY-----\n"),
    ),
  ).rejects.toThrow();
  await expect(
    convertOpenssh(encode(ED25519_OPENSSH.replace("b3Blbn", "!3Blbn"))),
  ).rejects.toThrow();
  await expect(
    convertOpenssh(mutateOpenSsh(ED25519_OPENSSH, (body) => body.slice(0, -1))),
  ).rejects.toThrow();
});

test("rejects malformed PPK files", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const validV3 = (
    await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519")
  ).bytes;

  await expect(convertPpk(encode(decode(validV3).replace("File-3:", "File-1:")))).rejects.toThrow(
    "PPK version 1 is not supported",
  );
  await expect(
    convertPpk(encode(decode(validV3).replace("ssh-ed25519", "ssh-dss-xxx"))),
  ).rejects.toThrow("Only RSA and Ed25519 keys are supported");
  await expect(convertPpk(concatBytes([validV3, encode("trailing\n")]))).rejects.toThrow();
  const lines = decode(validV3).split("\n");
  lines[4] = lines[4].slice(0, -1);
  await expect(convertPpk(encode(lines.join("\n")))).rejects.toThrow();
  await expect(convertPpk(mutatePpk(validV3, { algorithm: "ssh-rsa" }))).rejects.toThrow();
});

test("rejects RSA keys that fail mathematical consistency checks", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const rsaPpk = (await convert(handler, encode(RSA_OPENSSH), opensshFrom, ppkTo, "id_rsa")).bytes;
  const rsaPrivate = parsePpk(rsaPpk).privateBlob;
  const mutateFields = (mutate: (fields: Bytes[]) => Uint8Array) =>
    mutatePpk(rsaPpk, { privateBlob: mutate(readSshStrings(rsaPrivate, 4).fields) });

  const invalid = [
    mutateFields(([d, p, q, iqmp]) => buildSshStrings([d, flipLast(p), q, iqmp])),
    mutateFields(([d, p, q, iqmp]) => buildSshStrings([d, p, q, flipLast(iqmp)])),
    mutateFields(([d, p, q]) => buildSshStrings([d, p, q, new Uint8Array(0)])),
    mutateFields(([d, p, q, iqmp]) => {
      const badD = d.slice();
      badD[0] = 0;
      badD[1] &= 0x7f;
      return buildSshStrings([badD, p, q, iqmp]);
    }),
    mutateFields(([d, p, q, iqmp]) => {
      const negativeD = d.slice();
      negativeD[0] |= 0x80;
      return buildSshStrings([negativeD, p, q, iqmp]);
    }),
  ];
  for (const key of invalid) {
    await expect(convertPpk(key)).rejects.toThrow();
  }

  const rsaParsed = parsePpk(rsaPpk);
  const exponentOnePublic = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(1n)),
    sshString(mpintRaw(BigInt("0x" + hex(readSshStrings(rsaParsed.publicBlob, 3).fields[2])))),
  ]);
  await expect(convertPpk(mutatePpk(rsaPpk, { publicBlob: exponentOnePublic }))).rejects.toThrow();
  await expect(convertPpk(rsaPpkFromFactors(2n, PRIME_512_A, 65537n))).rejects.toThrow();
});

test("enforces Ed25519 structural checks and trimmed PPK seeds", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "bad.ppk");
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "bad.key");

  const edPpk = (await convert(handler, encode(ED25519_OPENSSH), opensshFrom, ppkTo, "id_ed25519"))
    .bytes;
  const seed = readSshStrings(parsePpk(edPpk).privateBlob, 1).fields[0];
  const overlongPrivate = buildSshStrings([concatBytes([seed, new Uint8Array([0])])]);
  await expect(convertPpk(mutatePpk(edPpk, { privateBlob: overlongPrivate }))).rejects.toThrow();

  const shortPublicBlob = concatBytes([
    sshString(encode("ssh-ed25519")),
    sshString(new Uint8Array(31)),
  ]);
  await expect(convertPpk(mutatePpk(edPpk, { publicBlob: shortPublicBlob }))).rejects.toThrow();

  const trimmedSeed = new Uint8Array(31).fill(0x11);
  const trimmedPpk = mutatePpk(edPpk, { privateBlob: buildSshStrings([trimmedSeed]) });
  const opensshFile = await convert(handler, trimmedPpk, ppkFrom, opensshTo, "trimmed.ppk");
  const parsed = parseOpenSsh(decode(opensshFile.bytes));
  const expectedSeed = concatBytes([trimmedSeed, new Uint8Array([0])]);
  expect(parsed.fieldsHex[1]).toBe(hex(expectedSeed) + parsed.fieldsHex[0]);

  const edPublicKey = readSshStrings(base64ToBytes(ED25519_PUBLIC_BASE64), 2).fields[1];
  const wrongPublic = edPublicKey.slice();
  wrongPublic[0] ^= 1;
  const mismatched = mutateOpenSsh(ED25519_OPENSSH, (body) =>
    replaceBytesOnce(body, edPublicKey, wrongPublic),
  );
  await expect(convertOpenssh(mismatched)).rejects.toThrow();
});

function mpintRaw(value: bigint): Bytes {
  let hexText = value.toString(16);
  if (hexText.length % 2) hexText = "0" + hexText;
  const bytes = Uint8Array.from(hexText.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  return bytes[0] & 0x80 ? concatBytes([new Uint8Array([0]), bytes]) : bytes;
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

function rsaKeyMaterial(p: bigint, q: bigint, e: bigint) {
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  const lambda = ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);
  const n = p * q;
  const d = bigintModInverse(e, lambda);
  const iqmp = bigintModInverse(q, p);
  const publicBlob = concatBytes([
    sshString(encode("ssh-rsa")),
    sshString(mpintRaw(e)),
    sshString(mpintRaw(n)),
  ]);
  const privateBlob = buildSshStrings([mpintRaw(d), mpintRaw(p), mpintRaw(q), mpintRaw(iqmp)]);
  return { n, d, iqmp, publicBlob, privateBlob };
}

function rsaPpkFromFactors(p: bigint, q: bigint, e: bigint) {
  const material = rsaKeyMaterial(p, q, e);
  const comment = encode("rsa-test");
  return serializePpk({
    version: 3,
    algorithm: "ssh-rsa",
    encryption: "none",
    comment,
    publicBlob: material.publicBlob,
    privateBlob: material.privateBlob,
    mac: ppkMac(3, "ssh-rsa", comment, material.publicBlob, material.privateBlob),
    trailing: false,
  });
}

function openSshRsaFromFactors(p: bigint, q: bigint, e: bigint) {
  const { publicBlob, n, d, iqmp } = rsaKeyMaterial(p, q, e);
  const fields = [n, e, d, iqmp, p, q].map(mpintRaw);
  const unpadded = concatBytes([
    u32(0x01020304),
    u32(0x01020304),
    sshString(encode("ssh-rsa")),
    ...fields.map(sshString),
    sshString(encode("rsa-test")),
  ]);
  const padding = Uint8Array.from({ length: (8 - (unpadded.length % 8)) % 8 }, (_, i) => i + 1);
  return pemFromBody(
    concatBytes([
      encode("openssh-key-v1\0"),
      sshString(encode("none")),
      sshString(encode("none")),
      sshString(new Uint8Array(0)),
      u32(1),
      sshString(publicBlob),
      sshString(concatBytes([unpadded, padding])),
    ]),
  );
}

// PRIME_512_A * PRIME_512_B is exactly 1024 bits; PRIME_512_A * PRIME_511 is
// exactly 1023 bits. These are test primes, not key material.
const PRIME_512_A = BigInt(
  "0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffdc7",
);
const PRIME_512_B = BigInt(
  "0x80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000329",
);
const PRIME_511 = BigInt(
  "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff45",
);

test("enforces the 1024-bit RSA minimum with a clear error", async () => {
  const handler = await initializedHandler();
  const convertPpk = (bytes: Uint8Array) => convert(handler, bytes, ppkFrom, opensshTo, "mr.ppk");
  const convertOpenssh = (bytes: Uint8Array) =>
    convert(handler, bytes, opensshFrom, ppkTo, "mr.key");

  const openssh1024 = await convertPpk(rsaPpkFromFactors(PRIME_512_A, PRIME_512_B, 65537n));
  await expect(convertOpenssh(openssh1024.bytes)).resolves.toBeTruthy();
  await expect(
    convertOpenssh(openSshRsaFromFactors(PRIME_512_A, PRIME_512_B, 65537n)),
  ).resolves.toBeTruthy();

  const smallKeyError = "RSA keys smaller than 1024 bits are not supported";
  await expect(convertPpk(rsaPpkFromFactors(PRIME_512_A, PRIME_511, 65537n))).rejects.toThrow(
    smallKeyError,
  );
  await expect(
    convertOpenssh(openSshRsaFromFactors(PRIME_512_A, PRIME_511, 65537n)),
  ).rejects.toThrow(smallKeyError);
});
