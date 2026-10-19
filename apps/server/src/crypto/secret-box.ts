import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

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

/**
 * HOS_SECRETS_KEY (hex) wins; else the key file the CLI generated. Null when neither is configured, and null when the
 * file is not there yet (a server started before `onboard` finished): secret writes then answer 503 instead of crashing.
 */
export function loadInstanceKey(config: { secretsKey: string | undefined; secretsKeyFile: string | undefined }): string | null {
  const raw = config.secretsKey ?? (config.secretsKeyFile && existsSync(config.secretsKeyFile) ? readFileSync(config.secretsKeyFile, "utf8").trim() : null);
  if (raw === null) return null;
  if (!/^[0-9a-f]{64}$/.test(raw)) throw new Error("The secrets key must be 64 hex characters");
  return raw;
}
