import {
  createCipheriv,
  createDecipheriv,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  type KeyObject,
} from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

/** What every sealed file starts with. */
const format = Buffer.from("Zaino sealed file 1\n");
const cipher = "aes-256-gcm";
const tagBytes = 16;
const publicKeyBytes = 44;

/** The reason why nothing was done, for the person at this computer. It never quotes a record. */
export class Refusal extends Error {}

/** The file was changed, is not complete, or was sealed for another key. Nobody can tell which. */
export class CannotOpen extends Error {}

/** The key that seals files, which cannot open them, and the one that opens them. */
export function createKeys() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    saveKey: publicKey.export({ type: "spki", format: "pem" }),
    unlockKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

const bytesOf = (publicKey: KeyObject) => publicKey.export({ type: "spki", format: "der" });

/**
 * The key of one file, from a pair of keys that is made for that file and the pair that `createKeys` made. It depends on the
 * save key, which is not in the file. So nobody who only has files can make one that opens.
 */
function fileKey(privateKey: KeyObject, publicKey: KeyObject, saveKey: Buffer, sender: Buffer) {
  const secret = diffieHellman({ privateKey, publicKey });
  return Buffer.from(hkdfSync("sha256", secret, "", Buffer.concat([format, sender, saveKey]), 32));
}

/** Each file has its own key, so a part's number is enough to never use a nonce twice, and it fixes the order. */
function nonce(number: number) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(number, 8);
  return bytes;
}

function sealPart(key: Buffer, number: number, part: Uint8Array) {
  const sealing = createCipheriv(cipher, key, nonce(number));
  const sealed = Buffer.concat([sealing.update(part), sealing.final(), sealing.getAuthTag()]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(sealed.length);
  return Buffer.concat([length, sealed]);
}

/**
 * Writes the parts, none of which is empty, to a new file that only the unlock key opens. Leaves no file behind when a part
 * cannot be had, and never replaces one. The file has another name until it is whole, because this can stop at any time.
 */
export async function seal(path: string, saveKey: KeyObject, parts: AsyncIterable<Uint8Array>) {
  const own = generateKeyPairSync("x25519");
  const sender = bytesOf(own.publicKey);
  const key = fileKey(own.privateKey, saveKey, bytesOf(saveKey), sender);
  const unfinished = `${path}.partial`;
  const file = openSync(unfinished, "wx", 0o600);
  try {
    try {
      // Renaming would replace it. Only one process at a time gets here, because of the unfinished file.
      if (existsSync(path)) throw new Refusal(`Nothing was saved, because this file already exists: ${path}`);
      writeFileSync(file, Buffer.concat([format, sender]));
      let number = 0;
      for await (const part of parts) writeFileSync(file, sealPart(key, number++, part));
      // An empty part marks the end, so that a file that was cut off does not open.
      writeFileSync(file, sealPart(key, number, Buffer.alloc(0)));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(unfinished, path);
  } catch (error) {
    rmSync(unfinished);
    throw error;
  }
}

/** Reads the parts one by one. Only after the last one is it sure that the file is whole, and it throws `CannotOpen` if not. */
export function* open(path: string, unlockKey: KeyObject): Generator<Buffer, void> {
  const { size } = statSync(path);
  const file = openSync(path, "r");
  const read = (length: number) => {
    // A damaged length can be larger than the memory.
    const bytes = Buffer.alloc(Math.min(length, size));
    if (readSync(file, bytes) < length) throw new CannotOpen();
    return bytes;
  };
  try {
    if (!read(format.length).equals(format)) throw new CannotOpen();
    const sender = read(publicKeyBytes);
    const key = decrypt(() =>
      fileKey(unlockKey, createPublicKey({ key: sender, type: "spki", format: "der" }), bytesOf(createPublicKey(unlockKey)), sender),
    );
    for (let number = 0; ; number++) {
      const sealed = read(read(4).readUInt32BE());
      const part = decrypt(() => {
        const opening = createDecipheriv(cipher, key, nonce(number), { authTagLength: tagBytes });
        opening.setAuthTag(sealed.subarray(-tagBytes));
        return Buffer.concat([opening.update(sealed.subarray(0, -tagBytes)), opening.final()]);
      });
      if (part.length === 0) break;
      yield part;
    }
    if (readSync(file, Buffer.alloc(1)) > 0) throw new CannotOpen();
  } finally {
    closeSync(file);
  }
}

/** Node reports a wrong key and changed bytes with many different errors, which say nothing more. */
function decrypt<T>(run: () => T) {
  try {
    return run();
  } catch {
    throw new CannotOpen();
  }
}
