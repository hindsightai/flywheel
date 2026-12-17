import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * How a `company_secrets.ciphertext` value is sealed. It lives with the column because two processes open it: the
 * server (adapters and the executor) and the CLI's supervisor, which reads the memory service's sign-in at start.
 */
export interface SecretBox {
  seal(plaintext: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

/** AES-256-GCM with a random 96-bit IV; the associated data binds a value to its company and key. */
export function createSecretBox(hexKey: string): SecretBox {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== 32 || !/^[0-9a-f]{64}$/i.test(hexKey)) throw new Error("The secrets key must be 64 hex characters (32 bytes)");
  return {
    seal(plaintext, aad) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(aad, "utf8"));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(":");
    },
    open(sealed, aad) {
      const [v, iv, tag, body] = sealed.split(":");
      if (v !== "v1" || !iv || !tag || !body) throw new Error("Could not decrypt: unknown ciphertext format");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
      decipher.setAAD(Buffer.from(aad, "utf8"));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      try {
        return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
      } catch {
        throw new Error("Could not decrypt: wrong key or tampered value");
      }
    },
  };
}
