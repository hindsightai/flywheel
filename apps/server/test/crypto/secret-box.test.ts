import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretBox, loadInstanceKey } from "../../src/crypto/secret-box";

describe("secret box", () => {
  const key = "a".repeat(64);
  it("round-trips and binds the ciphertext to its associated data", () => {
    const box = createSecretBox(key);
    const sealed = box.seal("sk-ant-123", "company:1:ANTHROPIC_API_KEY");
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(sealed).not.toContain("sk-ant-123");
    expect(box.open(sealed, "company:1:ANTHROPIC_API_KEY")).toBe("sk-ant-123");
    expect(() => box.open(sealed, "company:2:ANTHROPIC_API_KEY")).toThrow(/decrypt/);
    expect(box.seal("sk-ant-123", "x")).not.toBe(box.seal("sk-ant-123", "x"));
    expect(() => createSecretBox("abc")).toThrow(/64 hex/);
  });

  it("loads the key from FLYWHEEL_SECRETS_KEY or the key file and rejects a bad length", () => {
    const dir = mkdtempSync(join(tmpdir(), "flywheel-key-"));
    writeFileSync(join(dir, "secrets.key"), `${key}\n`);
    expect(loadInstanceKey({ secretsKey: undefined, secretsKeyFile: join(dir, "secrets.key") })).toBe(key);
    expect(loadInstanceKey({ secretsKey: key, secretsKeyFile: undefined })).toBe(key);
    expect(() => loadInstanceKey({ secretsKey: "abc", secretsKeyFile: undefined })).toThrow(/64 hex/);
    expect(loadInstanceKey({ secretsKey: undefined, secretsKeyFile: undefined })).toBeNull();
    expect(loadInstanceKey({ secretsKey: undefined, secretsKeyFile: join(dir, "missing.key") })).toBeNull();
  });
});
