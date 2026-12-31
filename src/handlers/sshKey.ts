import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, decode, encode } from "src/common/index.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type Algorithm = "ssh-ed25519" | "ssh-rsa";

type PublicKeyInfo =
  | { algorithm: "ssh-ed25519"; publicKey: Bytes }
  | { algorithm: "ssh-rsa"; e: bigint; n: bigint; eBytes: Bytes; nBytes: Bytes };

type PrivateKeyInfo =
  | { algorithm: "ssh-ed25519"; seed: Bytes }
  | {
      algorithm: "ssh-rsa";
      d: bigint;
      p: bigint;
      q: bigint;
      iqmp: bigint;
      dBytes: Bytes;
      pBytes: Bytes;
      qBytes: Bytes;
      iqmpBytes: Bytes;
    };

interface KeyInfo {
  algorithm: Algorithm;
  comment: Bytes;
  publicBlob: Bytes;
  privateBlob: Bytes;
  public: PublicKeyInfo;
  private: PrivateKeyInfo;
}

const OPENSSH_MAGIC = encode("openssh-key-v1\0");
const OPENSSH_BEGIN = encode("-----BEGIN OPENSSH PRIVATE KEY-----");
const OPENSSH_END = encode("-----END OPENSSH PRIVATE KEY-----");
const PPK_MAC_KEY_TEXT = encode("putty-private-key-file-mac-key");
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

const corrupted = () => new Error("This key is corrupted or incomplete");

class ByteReader {
  readonly bytes: Bytes;
  offset = 0;

  constructor(bytes: Bytes) {
    this.bytes = bytes;
  }

  get remaining() {
    return this.bytes.length - this.offset;
  }

  ensure(length: number) {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
      throw corrupted();
    }
  }

  readBytes(length: number) {
    this.ensure(length);
    const result = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return result;
  }

  readByte() {
    this.ensure(1);
    return this.bytes[this.offset++];
  }

  readUint32() {
    const bytes = this.readBytes(4);
    return ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  }

  readString() {
    return this.readBytes(this.readUint32());
  }

  assertEnd() {
    if (this.remaining !== 0) throw corrupted();
  }
}

function concatBytes(parts: Bytes[]) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function writeUint32(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw corrupted();
  return new Uint8Array([
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ]);
}

function encodeString(bytes: Bytes) {
  return concatBytes([writeUint32(bytes.length), bytes]);
}

function encodeStrings(parts: Bytes[]) {
  return concatBytes(parts.map(encodeString));
}

function bytesEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function splitLines(bytes: Bytes) {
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

function bytesToBase64(bytes: Bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(text: string) {
  if (text.length % 4 !== 0 || !BASE64_PATTERN.test(text)) throw corrupted();
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    throw corrupted();
  }
}

function wrapBase64(bytes: Bytes, width: number) {
  const text = bytesToBase64(bytes);
  const lines: string[] = [];
  for (let offset = 0; offset < text.length; offset += width) {
    lines.push(text.slice(offset, offset + width));
  }
  return lines;
}

function bytesToHex(bytes: Bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function parseMpint(bytes: Bytes) {
  // OpenSSH rejects bignums longer than SSHBUF_MAX_BIGNUM (2048) bytes, plus
  // at most one leading sign byte; at exactly 2049 bytes the first byte must
  // be the 0x00 positive-sign prefix. Larger values cannot be valid SSH keys.
  if (bytes.length > 2049) throw corrupted();
  if (bytes.length === 2049 && bytes[0] !== 0) throw corrupted();
  if (bytes.length === 0) return 0n;
  if ((bytes[0] & 0x80) !== 0) throw corrupted();
  if (bytes.length === 1 && bytes[0] === 0) throw corrupted();
  if (bytes.length > 1 && bytes[0] === 0 && (bytes[1] & 0x80) === 0) throw corrupted();
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value;
}

function modInverse(value: bigint, modulus: bigint) {
  if (modulus <= 1n) throw corrupted();
  let oldR = modulus;
  let r = ((value % modulus) + modulus) % modulus;
  let oldT = 0n;
  let t = 1n;
  while (r !== 0n) {
    const quotient = oldR / r;
    [oldR, r] = [r, oldR - quotient * r];
    [oldT, t] = [t, oldT - quotient * t];
  }
  if (oldR !== 1n) throw corrupted();
  return ((oldT % modulus) + modulus) % modulus;
}

function modPow(base: bigint, exponent: bigint, modulus: bigint) {
  let result = 1n;
  let power = ((base % modulus) + modulus) % modulus;
  let exp = exponent;
  while (exp > 0n) {
    if ((exp & 1n) === 1n) result = (result * power) % modulus;
    exp >>= 1n;
    if (exp > 0n) power = (power * power) % modulus;
  }
  return result;
}

const SMALL_PRIMES = [
  2n,
  3n,
  5n,
  7n,
  11n,
  13n,
  17n,
  19n,
  23n,
  29n,
  31n,
  37n,
  41n,
  43n,
  47n,
  53n,
  59n,
  61n,
  67n,
  71n,
  73n,
  79n,
  83n,
  89n,
  97n,
];

// Uniformly random integer in [0, limit) by rejection sampling over
// crypto.getRandomValues output. Sampling a wider range and reducing modulo
// limit would bias low values, so out-of-range draws are discarded instead.
function randomBigIntBelow(limit: bigint): bigint {
  if (limit <= 1n) return 0n;
  const bits = (limit - 1n).toString(2).length;
  const byteLength = Math.ceil(bits / 8);
  const excessBits = byteLength * 8 - bits;
  for (;;) {
    const bytes = new Uint8Array(byteLength);
    crypto.getRandomValues(bytes);
    if (excessBits > 0) bytes[0] &= 0xff >> excessBits;
    let value = 0n;
    for (const byte of bytes) value = (value << 8n) | BigInt(byte);
    if (value < limit) return value;
  }
}

function passesMillerRabinBase(value: bigint, d: bigint, s: bigint, base: bigint) {
  let x = modPow(base, d, value);
  if (x === 1n || x === value - 1n) return true;
  for (let r = 1n; r < s; r++) {
    x = (x * x) % value;
    if (x === value - 1n) return true;
  }
  return false;
}

// Miller-Rabin primality test. Neither PuTTY nor OpenSSH checks that RSA
// factors are prime when loading a key, so composite factors that satisfy
// the congruence checks would otherwise pass validation.
function isPrime(value: bigint) {
  if (value < 2n) return false;
  for (const prime of SMALL_PRIMES) {
    if (value === prime) return true;
    if (value % prime === 0n) return false;
  }
  let d = value - 1n;
  let s = 0n;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s++;
  }
  if (value < 1n << 64n) {
    // Deterministic strong probable-prime bases for 64-bit inputs.
    const bases = [2n, 325n, 9375n, 28178n, 450775n, 9780504n, 1795265022n];
    for (const base of bases) {
      const a = base % value;
      if (a === 0n) continue;
      if (!passesMillerRabinBase(value, d, s, a)) return false;
    }
    return true;
  }
  // Randomized rounds above 2^64: a uniformly random base in [2, value - 2]
  // is a strong liar for an odd composite with probability at most 1/4, so
  // 64 independent rounds bound the false-acceptance probability by
  // (1/4)^64 = 2^-128, against any input including crafted pseudoprimes.
  for (let round = 0; round < 64; round++) {
    const base = 2n + randomBigIntBelow(value - 3n);
    if (!passesMillerRabinBase(value, d, s, base)) return false;
  }
  return true;
}

const ED25519_P = (1n << 255n) - 19n;

function edMod(value: bigint) {
  const result = value % ED25519_P;
  return result >= 0n ? result : result + ED25519_P;
}

function edInv(value: bigint) {
  return modPow(value, ED25519_P - 2n, ED25519_P);
}

// Derive the Ed25519 public key for a 32-byte seed (RFC 8032 section 5.1),
// using affine twisted-Edwards arithmetic over Curve25519.
async function ed25519PublicKeyFromSeed(seed: Bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-512", seed));
  const clamped = hash.slice(0, 32);
  clamped[0] &= 248;
  clamped[31] &= 127;
  clamped[31] |= 64;
  let scalar = 0n;
  for (let i = 31; i >= 0; i--) scalar = (scalar << 8n) | BigInt(clamped[i]);

  const d = edMod(-121665n * edInv(121666n));
  const by = edMod(4n * edInv(5n));
  // Recover the base point x coordinate (even root), per RFC 8032.
  const xx = edMod((by * by - 1n) * edInv(edMod(d * by * by + 1n)));
  let bx = modPow(xx, (ED25519_P + 3n) / 8n, ED25519_P);
  if (edMod(bx * bx - xx) !== 0n) {
    const sqrtMinus1 = modPow(2n, (ED25519_P - 1n) / 4n, ED25519_P);
    bx = edMod(bx * sqrtMinus1);
  }
  if (edMod(bx * bx - xx) !== 0n) throw corrupted();
  if ((bx & 1n) === 1n) bx = ED25519_P - bx;

  const add = (p: { x: bigint; y: bigint }, q: { x: bigint; y: bigint }) => {
    const t = edMod(d * p.x * q.x * p.y * q.y);
    return {
      x: edMod((p.x * q.y + q.x * p.y) * edInv(edMod(1n + t))),
      y: edMod((p.y * q.y + p.x * q.x) * edInv(edMod(1n - t))),
    };
  };

  let result = { x: 0n, y: 1n };
  let addend = { x: bx, y: by };
  let remaining = scalar;
  while (remaining > 0n) {
    if ((remaining & 1n) === 1n) result = add(result, addend);
    remaining >>= 1n;
    if (remaining > 0n) addend = add(addend, addend);
  }

  const encoded = new Uint8Array(32);
  let y = result.y;
  for (let i = 0; i < 32; i++) {
    encoded[i] = Number(y & 255n);
    y >>= 8n;
  }
  if ((result.x & 1n) === 1n) encoded[31] |= 128;
  return encoded;
}

function parseSshPublicBlob(blob: Bytes): PublicKeyInfo {
  const reader = new ByteReader(blob);
  const algorithm = decode(reader.readString());
  if (algorithm === "ssh-ed25519") {
    const publicKey = reader.readString();
    if (publicKey.length !== 32) throw corrupted();
    reader.assertEnd();
    return { algorithm, publicKey };
  }
  if (algorithm === "ssh-rsa") {
    const eBytes = reader.readString();
    const nBytes = reader.readString();
    reader.assertEnd();
    const e = parseMpint(eBytes);
    const n = parseMpint(nBytes);
    return { algorithm, e, n, eBytes, nBytes };
  }
  throw new Error("Only RSA and Ed25519 keys are supported");
}

function parsePpkPrivateBlob(algorithm: Algorithm, blob: Bytes): PrivateKeyInfo {
  const reader = new ByteReader(blob);
  if (algorithm === "ssh-ed25519") {
    const rawSeed = reader.readString();
    // PuTTY stores the seed as a little-endian integer. Older versions trim
    // the most significant (trailing, in little-endian order) zero bytes, so
    // shorter strings denote the same seed padded with zero bytes to 32.
    if (rawSeed.length > 32) throw corrupted();
    reader.assertEnd();
    const seed = new Uint8Array(32);
    seed.set(rawSeed);
    return { algorithm, seed };
  }
  const dBytes = reader.readString();
  const pBytes = reader.readString();
  const qBytes = reader.readString();
  const iqmpBytes = reader.readString();
  reader.assertEnd();
  return {
    algorithm,
    d: parseMpint(dBytes),
    p: parseMpint(pBytes),
    q: parseMpint(qBytes),
    iqmp: parseMpint(iqmpBytes),
    dBytes,
    pBytes,
    qBytes,
    iqmpBytes,
  };
}

async function validateKeyInfo(
  algorithm: Algorithm,
  publicBlob: Bytes,
  privateBlob: Bytes,
  comment: Bytes,
): Promise<KeyInfo> {
  const publicInfo = parseSshPublicBlob(publicBlob);
  if (publicInfo.algorithm !== algorithm) throw corrupted();
  const privateInfo = parsePpkPrivateBlob(algorithm, privateBlob);
  if (privateInfo.algorithm !== algorithm) throw corrupted();

  if (publicInfo.algorithm === "ssh-rsa" && privateInfo.algorithm === "ssh-rsa") {
    if (publicInfo.e < 3n || publicInfo.n <= 0n) throw corrupted();
    if (privateInfo.d <= 0n || privateInfo.p <= 1n || privateInfo.q <= 1n) throw corrupted();
    if (privateInfo.iqmp <= 0n) throw corrupted();
    if (privateInfo.p === privateInfo.q) throw corrupted();
    if (!isPrime(privateInfo.p) || !isPrime(privateInfo.q)) throw corrupted();
    if (privateInfo.p * privateInfo.q !== publicInfo.n) throw corrupted();
    if (publicInfo.e >= publicInfo.n) throw corrupted();
    if (privateInfo.d >= publicInfo.n) throw corrupted();
    if (privateInfo.iqmp >= privateInfo.p) throw corrupted();
    if ((publicInfo.e * privateInfo.d) % (privateInfo.p - 1n) !== 1n) throw corrupted();
    if ((publicInfo.e * privateInfo.d) % (privateInfo.q - 1n) !== 1n) throw corrupted();
    if (modInverse(privateInfo.q, privateInfo.p) !== privateInfo.iqmp) throw corrupted();
    // OpenSSH requires a modulus of at least 1024 bits; a 1024-bit modulus
    // satisfies n >= 2^1023. Checked last so smaller invalid keys are still
    // rejected for their mathematical defects first.
    if (publicInfo.n < 1n << 1023n) throw corrupted();
  }

  if (publicInfo.algorithm === "ssh-ed25519" && privateInfo.algorithm === "ssh-ed25519") {
    const derivedPublicKey = await ed25519PublicKeyFromSeed(privateInfo.seed);
    if (!bytesEqual(derivedPublicKey, publicInfo.publicKey)) throw corrupted();
  }

  return {
    algorithm,
    comment,
    publicBlob,
    privateBlob,
    public: publicInfo,
    private: privateInfo,
  };
}

function validateOpenSshPadding(reader: ByteReader, privateSectionLength: number) {
  if (privateSectionLength % 8 !== 0) throw corrupted();
  if (reader.remaining >= 8) throw corrupted();
  let expected = 1;
  while (reader.remaining > 0) {
    if (reader.readByte() !== (expected & 255)) throw corrupted();
    expected++;
  }
}

async function parseOpenSshPrivateKey(input: Bytes): Promise<KeyInfo> {
  const lines = splitLines(input);
  let lineIndex = 0;
  while (lineIndex < lines.length && lines[lineIndex].length === 0) lineIndex++;

  if (lineIndex >= lines.length || !bytesEqual(lines[lineIndex], OPENSSH_BEGIN)) {
    throw new Error("This is not an OpenSSH private key");
  }
  lineIndex++;

  const base64Lines: string[] = [];
  let foundEnd = false;
  while (lineIndex < lines.length) {
    const line = lines[lineIndex++];
    if (bytesEqual(line, OPENSSH_END)) {
      foundEnd = true;
      break;
    }
    if (line.length === 0) throw corrupted();
    base64Lines.push(decode(line));
  }
  if (!foundEnd) throw corrupted();
  for (; lineIndex < lines.length; lineIndex++) {
    if (lines[lineIndex].length !== 0) throw corrupted();
  }

  const bytes = base64ToBytes(base64Lines.join(""));
  const reader = new ByteReader(bytes);
  if (!bytesEqual(reader.readBytes(OPENSSH_MAGIC.length), OPENSSH_MAGIC)) throw corrupted();

  const cipher = decode(reader.readString());
  if (cipher !== "none") throw new Error("Encrypted OpenSSH keys are not supported");
  const kdf = decode(reader.readString());
  if (kdf !== "none") throw new Error("Encrypted OpenSSH keys are not supported");
  if (reader.readString().length !== 0) throw corrupted();

  const keyCount = reader.readUint32();
  if (keyCount !== 1)
    throw new Error("Only OpenSSH files containing exactly one key are supported");
  const publicBlob = reader.readString();
  const privateSection = reader.readString();
  reader.assertEnd();

  const privateReader = new ByteReader(privateSection);
  const check1 = privateReader.readUint32();
  const check2 = privateReader.readUint32();
  if (check1 !== check2) throw corrupted();

  const algorithm = decode(privateReader.readString());
  if (algorithm !== "ssh-ed25519" && algorithm !== "ssh-rsa") {
    throw new Error("Only RSA and Ed25519 keys are supported");
  }

  if (algorithm === "ssh-ed25519") {
    const innerPublicKey = privateReader.readString();
    const secret = privateReader.readString();
    const comment = privateReader.readString();
    validateOpenSshPadding(privateReader, privateSection.length);

    const publicInfo = parseSshPublicBlob(publicBlob);
    if (publicInfo.algorithm !== "ssh-ed25519") throw corrupted();
    if (!bytesEqual(innerPublicKey, publicInfo.publicKey)) throw corrupted();
    if (secret.length !== 64) throw corrupted();
    if (!bytesEqual(secret.subarray(32), publicInfo.publicKey)) throw corrupted();

    const privateBlob = encodeString(secret.subarray(0, 32));
    return await validateKeyInfo(algorithm, publicBlob, privateBlob, comment);
  }

  const nBytes = privateReader.readString();
  const eBytes = privateReader.readString();
  const dBytes = privateReader.readString();
  const iqmpBytes = privateReader.readString();
  const pBytes = privateReader.readString();
  const qBytes = privateReader.readString();
  const comment = privateReader.readString();
  validateOpenSshPadding(privateReader, privateSection.length);

  const publicInfo = parseSshPublicBlob(publicBlob);
  if (publicInfo.algorithm !== "ssh-rsa") throw corrupted();
  if (parseMpint(nBytes) !== publicInfo.n || parseMpint(eBytes) !== publicInfo.e) throw corrupted();

  const privateBlob = encodeStrings([dBytes, pBytes, qBytes, iqmpBytes]);
  return await validateKeyInfo(algorithm, publicBlob, privateBlob, comment);
}

function parsePpkHeaderLine(line: Bytes, prefix: string) {
  const prefixBytes = encode(prefix);
  if (line.length < prefixBytes.length) throw corrupted();
  if (!bytesEqual(line.subarray(0, prefixBytes.length), prefixBytes)) throw corrupted();
  return line.subarray(prefixBytes.length);
}

function parsePpkNumberLine(line: Bytes, prefix: string) {
  const valueText = decode(parsePpkHeaderLine(line, prefix));
  if (!/^[0-9]+$/.test(valueText)) throw corrupted();
  const value = Number(valueText);
  if (!Number.isSafeInteger(value)) throw corrupted();
  return value;
}

function parsePpkBase64Lines(lines: Bytes[], start: number, count: number) {
  if (!Number.isSafeInteger(count) || count < 0 || start + count > lines.length) throw corrupted();
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const line = lines[start + i];
    if (line.length === 0 || line.length > 64 || line.length % 4 !== 0) throw corrupted();
    parts.push(decode(line));
  }
  return { bytes: base64ToBytes(parts.join("")), next: start + count };
}

async function hmac(hash: "SHA-1" | "SHA-256", key: Bytes, data: Bytes) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
}

async function computePpkMac(
  version: 2 | 3,
  algorithm: Algorithm,
  comment: Bytes,
  publicBlob: Bytes,
  privateBlob: Bytes,
) {
  const data = encodeStrings([encode(algorithm), encode("none"), comment, publicBlob, privateBlob]);
  if (version === 3) {
    // Unencrypted v3 uses a zero-length MAC key; HMAC pads short keys with
    // zero bytes to the 64-byte block size, so 64 zero bytes are equivalent.
    return bytesToHex(await hmac("SHA-256", new Uint8Array(64), data));
  }
  const digest = await crypto.subtle.digest("SHA-1", PPK_MAC_KEY_TEXT);
  return bytesToHex(await hmac("SHA-1", new Uint8Array(digest), data));
}

async function parsePpk(input: Bytes): Promise<KeyInfo> {
  const lines = splitLines(input);
  let lineIndex = 0;
  const nextLine = () => {
    if (lineIndex >= lines.length) throw corrupted();
    return lines[lineIndex++];
  };
  if (lineIndex >= lines.length) throw corrupted();
  // TextDecoder would silently strip a UTF-8 BOM; PuTTY rejects such files.
  const firstLine = lines[lineIndex];
  if (
    firstLine.length >= 3 &&
    firstLine[0] === 0xef &&
    firstLine[1] === 0xbb &&
    firstLine[2] === 0xbf
  )
    throw new Error("This is not a PuTTY key file");

  const versionText = decode(nextLine());
  const versionMatch = /^PuTTY-User-Key-File-([0-9]+): (.+)$/.exec(versionText);
  if (!versionMatch) throw new Error("This is not a PuTTY key file");
  if (versionMatch[1] === "1") throw new Error("PPK version 1 is not supported");
  if (versionMatch[1] !== "2" && versionMatch[1] !== "3")
    throw new Error(`PPK version ${versionMatch[1]} is not supported`);
  const version = versionMatch[1] === "2" ? 2 : 3;
  const algorithm = versionMatch[2];
  if (algorithm !== "ssh-ed25519" && algorithm !== "ssh-rsa") {
    throw new Error("Only RSA and Ed25519 keys are supported");
  }

  const encryption = decode(parsePpkHeaderLine(nextLine(), "Encryption: "));
  if (encryption !== "none") throw new Error("Encrypted PPK keys are not supported");

  // PuTTY handles comments as C strings, so its MAC covers only the bytes
  // before any NUL byte.
  const comment = truncateAtNul(parsePpkHeaderLine(nextLine(), "Comment: "));
  const publicLineCount = parsePpkNumberLine(nextLine(), "Public-Lines: ");
  const publicResult = parsePpkBase64Lines(lines, lineIndex, publicLineCount);
  lineIndex = publicResult.next;

  const privateLineCount = parsePpkNumberLine(nextLine(), "Private-Lines: ");
  const privateResult = parsePpkBase64Lines(lines, lineIndex, privateLineCount);
  lineIndex = privateResult.next;

  const macText = decode(parsePpkHeaderLine(nextLine(), "Private-MAC: "));
  const expectedLength = version === 3 ? 64 : 40;
  if (macText.length !== expectedLength || !/^[0-9a-fA-F]+$/.test(macText)) throw corrupted();

  for (; lineIndex < lines.length; lineIndex++) {
    if (lines[lineIndex].length !== 0) throw corrupted();
  }

  const actualMac = await computePpkMac(
    version,
    algorithm,
    comment,
    publicResult.bytes,
    privateResult.bytes,
  );
  if (!constantTimeEqual(encode(macText), encode(actualMac)))
    throw new Error("PPK MAC validation failed");

  return await validateKeyInfo(algorithm, publicResult.bytes, privateResult.bytes, comment);
}

function constantTimeEqual(a: Bytes, b: Bytes) {
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function truncateAtNul(bytes: Bytes) {
  const end = bytes.indexOf(0);
  return end === -1 ? bytes : bytes.subarray(0, end);
}

function sanitizePpkComment(comment: Bytes) {
  // PuTTY comments are C strings; bytes from the first NUL on would be lost.
  comment = truncateAtNul(comment);
  const result: number[] = [];
  let inNewline = false;
  for (const byte of comment) {
    if (byte === 13 || byte === 10) {
      if (!inNewline) result.push(32);
      inNewline = true;
    } else {
      result.push(byte);
      inNewline = false;
    }
  }
  return new Uint8Array(result);
}

async function writePpk(key: KeyInfo) {
  const comment = sanitizePpkComment(key.comment);
  const publicLines = wrapBase64(key.publicBlob, 64);
  const privateLines = wrapBase64(key.privateBlob, 64);
  const mac = await computePpkMac(3, key.algorithm, comment, key.publicBlob, key.privateBlob);

  const lines: Bytes[] = [
    encode(`PuTTY-User-Key-File-3: ${key.algorithm}`),
    encode("Encryption: none"),
    concatBytes([encode("Comment: "), comment]),
    encode(`Public-Lines: ${publicLines.length}`),
    ...publicLines.map(encode),
    encode(`Private-Lines: ${privateLines.length}`),
    ...privateLines.map(encode),
    encode(`Private-MAC: ${mac}`),
  ];
  return concatBytes(lines.map((line) => concatBytes([line, encode("\n")])));
}

function writeOpenSsh(key: KeyInfo) {
  let keyFields: Bytes[];
  if (key.private.algorithm === "ssh-ed25519" && key.public.algorithm === "ssh-ed25519") {
    const secret = concatBytes([key.private.seed, key.public.publicKey]);
    keyFields = [encodeString(key.public.publicKey), encodeString(secret)];
  } else if (key.private.algorithm === "ssh-rsa" && key.public.algorithm === "ssh-rsa") {
    keyFields = [
      encodeString(key.public.nBytes),
      encodeString(key.public.eBytes),
      encodeString(key.private.dBytes),
      encodeString(key.private.iqmpBytes),
      encodeString(key.private.pBytes),
      encodeString(key.private.qBytes),
    ];
  } else {
    throw corrupted();
  }

  const checkBytes = new Uint8Array(4);
  crypto.getRandomValues(checkBytes);
  const privateList = concatBytes([
    checkBytes,
    checkBytes,
    encodeString(encode(key.algorithm)),
    ...keyFields,
    encodeString(key.comment),
  ]);
  const paddingLength = (8 - (privateList.length % 8)) % 8;
  const padding = new Uint8Array(paddingLength);
  for (let i = 0; i < paddingLength; i++) padding[i] = i + 1;

  const body = concatBytes([
    OPENSSH_MAGIC,
    encodeString(encode("none")),
    encodeString(encode("none")),
    encodeString(new Uint8Array(0)),
    writeUint32(1),
    encodeString(key.publicBlob),
    encodeString(concatBytes([privateList, padding])),
  ]);

  const lines = wrapBase64(body, 70);
  return encode(
    ["-----BEGIN OPENSSH PRIVATE KEY-----", ...lines, "-----END OPENSSH PRIVATE KEY-----", ""].join(
      "\n",
    ),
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

  async doConvert(inputFiles: FileData[], inputFormat: FileFormat, outputFormat: FileFormat) {
    if (inputFormat.internal === "openssh" && outputFormat.internal === "ppk") {
      const results: FileData[] = [];
      for (const file of inputFiles) {
        const key = await parseOpenSshPrivateKey(file.bytes);
        results.push({
          name: changeExt(file.name, outputFormat.extension),
          bytes: await writePpk(key),
        });
      }
      return results;
    }
    if (inputFormat.internal === "ppk" && outputFormat.internal === "openssh") {
      const results: FileData[] = [];
      for (const file of inputFiles) {
        const key = await parsePpk(file.bytes);
        results.push({
          name: changeExt(file.name, outputFormat.extension),
          bytes: writeOpenSsh(key),
        });
      }
      return results;
    }
    throw new TypeError(
      `Unsupported conversion path: ${inputFormat.internal} -> ${outputFormat.internal}`,
    );
  }
}

export default sshKeyHandler;
