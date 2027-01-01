import { expect, test } from "bun:test";
import sshKeyHandler from "../../src/handlers/sshKey.ts";
import { decode, encode } from "../../src/common/index.ts";

// Test vectors from PuTTY's own test suite (test/cryptsuite.py)
const PPK_V3 = `PuTTY-User-Key-File-3: ssh-ed25519
Encryption: none
Comment: ed25519-key-20200105
Public-Lines: 2
AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6F
JH1W
Private-Lines: 1
AAAAIGvvIpl8jyqn8Xufkw6v3FnEGtXF3KWw55AP3/AGEBpY
Private-MAC: 816c84093fc4877e8411b8e5139c5ce35d8387a2630ff087214911d67417a54d
`;
const PPK_V2 = `PuTTY-User-Key-File-2: ssh-ed25519
Encryption: none
Comment: ed25519-key-20200105
Public-Lines: 2
AAAAC3NzaC1lZDI1NTE5AAAAIHJCszOHaI9X/yGLtjn22f0hO6VPMQDVtctkym6F
JH1W
Private-Lines: 1
AAAAIGvvIpl8jyqn8Xufkw6v3FnEGtXF3KWw55AP3/AGEBpY
Private-MAC: 2a629acfcfbe28488a1ba9b6948c36406bc28422
`;
// Made with ssh-keygen, only used here
const ECDSA_OPENSSH = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAaAAAABNlY2RzYS
1zaGEyLW5pc3RwMjU2AAAACG5pc3RwMjU2AAAAQQQdfJOScKMt0xuf+27PFnJHio5LeFFj
KrvR7xPPotdkl/RO2xn3AN6/ZOrsE4ZF5TKVjoFXAK1m8AikTWh4MkqzAAAAsERKurBESr
qwAAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBB18k5Jwoy3TG5/7
bs8WckeKjkt4UWMqu9HvE8+i12SX9E7bGfcA3r9k6uwThkXlMpWOgVcArWbwCKRNaHgySr
MAAAAhAIiVUY0/BGRqz+3c+q164E+OGaGzZZ2qYI8l310d7+SDAAAAEmNvbnZlcnQtdGVz
dC1lY2RzYQECAwQF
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

const handler = new sshKeyHandler();
const [openssh, ppk] = handler.supportedFormats;

async function toPpk(text: string) {
  const files = [{ name: "id.key", bytes: encode(text) }];
  return decode((await handler.doConvert(files, openssh, ppk))[0].bytes);
}

async function toOpenSsh(text: string) {
  const files = [{ name: "id.ppk", bytes: encode(text) }];
  return decode((await handler.doConvert(files, ppk, openssh))[0].bytes);
}

const wrap = (text: string) =>
  `-----BEGIN OPENSSH PRIVATE KEY-----\n${text}\n-----END OPENSSH PRIVATE KEY-----\n`;
const body = (text: string) => Buffer.from(text.replace(/-----.*?-----/g, ""), "base64");

test("Ed25519 PPK v2 and v3 -> OpenSSH -> PPK v3", async () => {
  expect(await toPpk(await toOpenSsh(PPK_V3))).toBe(PPK_V3);
  expect(await toPpk(await toOpenSsh(PPK_V2))).toBe(PPK_V3);
  expect(await toPpk(await toOpenSsh(PPK_V3.replaceAll("\n", "\r\n")))).toBe(PPK_V3);
});

test.each([
  ["RSA", RSA_OPENSSH, "999be14b22510f2c5a78f9beab80a9a318bff85ae39e6f4b0d990626302412c8"],
  ["ECDSA", ECDSA_OPENSSH, "041a8abda9005e52e372aa6815947745d88fa3c7dfb1e1453138a6df1f066d1b"],
])("%s OpenSSH -> PPK -> OpenSSH", async (_, key, mac) => {
  const converted = await toPpk(key);
  // The MAC covers every field of the key
  expect(converted).toContain(`Private-MAC: ${mac}\n`);

  const original = body(key);
  const back = body(await toOpenSsh(converted));
  // Everything but the 8 random check bytes should be the same
  const checkBytes = 39 + 4 + original.readUInt32BE(39) + 4;
  original.fill(0, checkBytes, checkBytes + 8);
  back.fill(0, checkBytes, checkBytes + 8);
  expect(back.equals(original)).toBe(true);
});

test("ignores whitespace and text around OpenSSH keys", async () => {
  const messy = `hi\n${RSA_OPENSSH.replaceAll("\n", " \r\n\r\n  ")}bye`;
  expect(await toPpk(messy)).toBe(await toPpk(RSA_OPENSSH));
});

test("rejects bad keys", async () => {
  const encrypted = btoa("openssh-key-v1\0\0\0\0\x0aaes256-ctr");
  const truncated = body(RSA_OPENSSH).subarray(0, 900).toString("base64");

  await expect(toPpk("not a key")).rejects.toThrow("not a complete OpenSSH");
  await expect(toPpk(RSA_OPENSSH.slice(0, 900))).rejects.toThrow("not a complete OpenSSH");
  await expect(toPpk(wrap(encrypted))).rejects.toThrow("password");
  await expect(toPpk(wrap(truncated))).rejects.toThrow("corrupted");

  await expect(toOpenSsh("not a key")).rejects.toThrow("not a PuTTY");
  await expect(toOpenSsh(PPK_V3.replace("none", "aes256-cbc"))).rejects.toThrow("password");
  await expect(toOpenSsh(PPK_V3.replace("ed25519-key", "changed"))).rejects.toThrow("corrupted");
  await expect(toOpenSsh(PPK_V3.slice(0, 200))).rejects.toThrow("corrupted");
  await expect(toOpenSsh(PPK_V3.replaceAll("ssh-ed25519", "ssh-dss"))).rejects.toThrow("Only RSA");
});
