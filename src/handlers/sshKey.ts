import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, decode, encode } from "src/common/index.ts";

// Both formats hold the same pieces of data, each with its length (4 bytes) written before it.
// Converting only moves the pieces around, no key math is needed.
type Bytes = Uint8Array<ArrayBuffer>;

// How many secret pieces PuTTY stores: [seed], [d] and [d, p, q, iqmp]
const SECRET_COUNT = { ed25519: 1, ecdsa: 1, rsa: 4 };
type Kind = keyof typeof SECRET_COUNT;

interface Key {
  type: string;
  comment: Bytes;
  publicKey: Bytes;
  secrets: Bytes[];
}

const OPENSSH_MAGIC = "openssh-key-v1\0";

const corrupted = () => new Error("This key is corrupted or incomplete");

// One character per byte, so comments that aren't valid UTF-8 survive
const toBinary = (bytes: Bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
const fromBinary = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

function fromBase64(text: string) {
  try {
    return Uint8Array.fromBase64(text);
  } catch {
    throw corrupted();
  }
}

const toBase64Lines = (bytes: Bytes, width: number) =>
  bytes.toBase64().match(new RegExp(`.{1,${width}}`, "g")) ?? [];

function readPieces(bytes: Bytes, count: number) {
  const pieces: Bytes[] = [];
  let position = 0;

  while (pieces.length < count) {
    if (position + 4 > bytes.length) throw corrupted();
    const length = new DataView(bytes.buffer, bytes.byteOffset + position).getUint32(0);
    position += 4;
    if (position + length > bytes.length) throw corrupted();
    pieces.push(bytes.subarray(position, position + length));
    position += length;
  }

  return pieces;
}

function concat(parts: Bytes[]) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let position = 0;
  for (const part of parts) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}

function uint32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

const joinPieces = (pieces: Bytes[]) =>
  concat(pieces.flatMap((piece) => [uint32(piece.length), piece]));

function getKind(type: string): Kind {
  if (type === "ssh-ed25519") return "ed25519";
  if (type === "ssh-rsa") return "rsa";
  if (/^ecdsa-sha2-nistp(256|384|521)$/.test(type)) return "ecdsa";
  throw new Error("Only RSA, ECDSA and Ed25519 keys are supported");
}

function readOpenSsh(file: Bytes): Key {
  const base64 = /-----BEGIN OPENSSH PRIVATE KEY-----(.*?)-----END OPENSSH PRIVATE KEY-----/s.exec(
    decode(file),
  )?.[1];
  if (base64 === undefined) throw new Error("This is not a complete OpenSSH private key");
  const bytes = fromBase64(base64);
  if (!toBinary(bytes).startsWith(OPENSSH_MAGIC)) throw corrupted();

  const [cipher] = readPieces(bytes.subarray(15), 1);
  if (decode(cipher) !== "none") throw new Error("Keys with a password are not supported yet");

  // Without a password the start is always the same size:
  // magic (15 bytes) + three settings (20 bytes) + number of keys (4 bytes) = 39
  const [publicKey, privateSection] = readPieces(bytes.subarray(39), 2);

  // The private section starts with 8 check bytes
  const body = privateSection.subarray(8);
  const type = decode(readPieces(body, 1)[0]);

  let comment: Bytes;
  let secrets: Bytes[];
  switch (getKind(type)) {
    case "rsa": {
      const [, , , d, iqmp, p, q, rsaComment] = readPieces(body, 8);
      secrets = [d, p, q, iqmp];
      comment = rsaComment;
      break;
    }
    case "ecdsa": {
      const [, , , d, ecdsaComment] = readPieces(body, 5);
      secrets = [d];
      comment = ecdsaComment;
      break;
    }
    case "ed25519": {
      // The secret is the seed followed by another copy of the public key
      const [, , secret, edComment] = readPieces(body, 4);
      if (secret.length !== 64) throw corrupted();
      secrets = [secret.subarray(0, 32)];
      comment = edComment;
      break;
    }
  }
  return { type, comment, publicKey, secrets };
}

function writeOpenSsh({ type, comment, publicKey, secrets }: Key) {
  let pieces: Bytes[];
  switch (getKind(type)) {
    case "rsa": {
      const [, e, n] = readPieces(publicKey, 3);
      const [d, p, q, iqmp] = secrets;
      pieces = [n, e, d, iqmp, p, q];
      break;
    }
    case "ecdsa": {
      const [, curve, point] = readPieces(publicKey, 3);
      pieces = [curve, point, secrets[0]];
      break;
    }
    case "ed25519": {
      const [, point] = readPieces(publicKey, 2);
      // Older PuTTY versions leave out zeros at the end of the seed
      if (secrets[0].length > 32) throw corrupted();
      const seed = new Uint8Array(32);
      seed.set(secrets[0]);
      pieces = [point, concat([seed, point])];
      break;
    }
  }

  const check = crypto.getRandomValues(new Uint8Array(4));
  const body = concat([check, check, joinPieces([encode(type), ...pieces, comment])]);
  const padding = Uint8Array.from({ length: -body.length & 7 }, (_, i) => i + 1);

  const bytes = concat([
    encode(OPENSSH_MAGIC),
    joinPieces([encode("none"), encode("none"), new Uint8Array()]),
    uint32(1), // number of keys
    joinPieces([publicKey, concat([body, padding])]),
  ]);
  return encode(
    [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      ...toBase64Lines(bytes, 70),
      "-----END OPENSSH PRIVATE KEY-----",
      "",
    ].join("\n"),
  );
}

// The MAC is a seal that shows if the file was changed
async function ppkMac(version: string, type: string, comment: Bytes, pub: Bytes, secret: Bytes) {
  const [hash, macKey] =
    version === "3"
      ? ["SHA-256", new Uint8Array(64)] // no password, so the key is all zeros
      : ["SHA-1", await crypto.subtle.digest("SHA-1", encode("putty-private-key-file-mac-key"))];
  const key = await crypto.subtle.importKey("raw", macKey, { name: "HMAC", hash }, false, ["sign"]);
  const data = joinPieces([encode(type), encode("none"), comment, pub, secret]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data)).toHex();
}

async function readPpk(file: Bytes): Promise<Key> {
  const lines = toBinary(file).split(/\r\n|\r|\n/);
  let position = 0;
  const readHeader = (name: string) => {
    const line = lines[position++];
    if (!line?.startsWith(`${name}: `)) throw corrupted();
    return line.slice(name.length + 2);
  };
  const readBlock = (name: string) => {
    const start = position + 1;
    position = start + Number(readHeader(name));
    return fromBase64(lines.slice(start, position).join(""));
  };

  const version = /^PuTTY-User-Key-File-([23]): /.exec(lines[0])?.[1];
  if (!version) throw new Error("This is not a PuTTY version 2 or 3 private key");
  const type = readHeader(`PuTTY-User-Key-File-${version}`);
  const secretCount = SECRET_COUNT[getKind(type)];
  if (readHeader("Encryption") !== "none") {
    throw new Error("Keys with a password are not supported yet");
  }
  const comment = fromBinary(readHeader("Comment"));
  const publicKey = readBlock("Public-Lines");
  const secret = readBlock("Private-Lines");
  if (readHeader("Private-MAC") !== (await ppkMac(version, type, comment, publicKey, secret))) {
    throw corrupted();
  }
  return { type, comment, publicKey, secrets: readPieces(secret, secretCount) };
}

async function writePpk(key: Key) {
  // The comment has to fit on one line
  const commentText = toBinary(key.comment).replace(/[\r\n\0]+/g, " ");
  const secret = joinPieces(key.secrets);
  const publicLines = toBase64Lines(key.publicKey, 64);
  const secretLines = toBase64Lines(secret, 64);
  const mac = await ppkMac("3", key.type, fromBinary(commentText), key.publicKey, secret);

  return fromBinary(
    [
      `PuTTY-User-Key-File-3: ${key.type}`,
      "Encryption: none",
      `Comment: ${commentText}`,
      `Public-Lines: ${publicLines.length}`,
      ...publicLines,
      `Private-Lines: ${secretLines.length}`,
      ...secretLines,
      `Private-MAC: ${mac}`,
      "",
    ].join("\n"),
  );
}

class sshKeyHandler implements FormatHandler {
  public readonly name = "sshKey";
  public supportedFormats = [
    Formats.OPENSSH_KEY.builder("openssh").fromTo(),
    Formats.PPK.builder("ppk").lossless().fromTo(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(inputFiles: FileData[], input: FileFormat, output: FileFormat) {
    const results: FileData[] = [];

    for (const file of inputFiles) {
      const bytes =
        input.internal === "ppk"
          ? writeOpenSsh(await readPpk(file.bytes))
          : await writePpk(readOpenSsh(file.bytes));
      results.push({ name: changeExt(file.name, output.extension), bytes });
    }

    return results;
  }
}

export default sshKeyHandler;
