import type { FileData, FileFormat, FormatHandler } from "../FormatHandler.ts";
import Formats from "src/Formats.ts";
import { changeExt, decode, encode } from "src/common/index.ts";

// In SSH keys, every piece of data has its length (4 bytes) written before it.

// STEP A: split the bytes into pieces
function readPieces(bytes: Uint8Array) {
  const pieces: Uint8Array[] = [];
  let position = 0;

  while (position + 4 <= bytes.length) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + position).getUint32(0);
    position += 4;
    pieces.push(bytes.subarray(position, position + length));
    position += length;
  }

  return pieces;
}

// STEP B: join pieces back, with the length before each one
function joinPieces(pieces: Uint8Array[]) {
  const result: number[] = [];

  for (const piece of pieces) {
    const length = piece.length;
    result.push(length >>> 24, (length >>> 16) & 255, (length >>> 8) & 255, length & 255);
    result.push(...piece);
  }

  return new Uint8Array(result);
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function convertKey(fileText: string) {
  // 1. Remove the BEGIN / END lines and decode the rest
  if (!fileText.includes("BEGIN OPENSSH PRIVATE KEY")) {
    throw new Error("This is not an OpenSSH private key");
  }
  const base64 = fileText.replace(/-----.*?-----/g, "").replace(/\s/g, "");
  const bytes = fromBase64(base64);

  // 2. The start of the file is always the same size without a password:
  // title (15 bytes) + three settings (20 bytes) + number of keys (4 bytes) = 39
  const settings = readPieces(bytes.subarray(15, 35));
  if (decode(settings[0]) !== "none") {
    throw new Error("Keys with a password are not supported yet");
  }
  const [publicKey, privateSection] = readPieces(bytes.subarray(39));

  // 3. The private section starts with 8 check bytes, then the pieces
  const [type, , secret, comment] = readPieces(privateSection.subarray(8));
  if (decode(type) !== "ssh-ed25519") {
    throw new Error("Only Ed25519 keys are supported for now");
  }
  // PuTTY only needs the first 32 bytes of the secret
  const privateKey = joinPieces([secret.subarray(0, 32)]);

  // 4. Make the MAC (a seal that shows if the file was changed)
  const macKey = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(64), // no password, so the key is all zeros
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const dataToSeal = joinPieces([type, encode("none"), comment, publicKey, privateKey]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, dataToSeal));
  const macText = Array.from(mac, (byte) => byte.toString(16).padStart(2, "0")).join("");

  // 5. Write the PuTTY file
  return [
    "PuTTY-User-Key-File-3: ssh-ed25519",
    "Encryption: none",
    `Comment: ${decode(comment)}`,
    "Public-Lines: 2",
    toBase64(publicKey).slice(0, 64),
    toBase64(publicKey).slice(64),
    "Private-Lines: 1",
    toBase64(privateKey),
    `Private-MAC: ${macText}`,
    "",
  ].join("\r\n");
}

// This part connects our function to the website
class sshKeyHandler implements FormatHandler {
  public readonly name = "sshKey";
  public supportedFormats = [
    Formats.OPENSSH_KEY.builder("openssh").from(),
    Formats.PPK.builder("ppk").lossless().to(),
  ];
  public ready = false;

  async init() {
    this.ready = true;
  }

  async doConvert(inputFiles: FileData[], _input: FileFormat, output: FileFormat) {
    const results: FileData[] = [];

    for (const file of inputFiles) {
      const ppk = await convertKey(decode(file.bytes));
      results.push({ name: changeExt(file.name, output.extension), bytes: encode(ppk) });
    }

    return results;
  }
}

export default sshKeyHandler;
