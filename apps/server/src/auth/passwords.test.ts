import { describe, expect, it } from "vitest";
import { hashPassword, needsRehash, verifyPassword } from "./passwords";

describe("passwords", () => {
  it("verifies the password it hashed and refuses every near miss", async () => {
    const stored = await hashPassword("correct horse battery staple");
    await expect(verifyPassword("correct horse battery staple", stored)).resolves.toBe(true);
    await expect(verifyPassword("correct horse battery stapl", stored)).resolves.toBe(false);
    await expect(verifyPassword("Correct horse battery staple", stored)).resolves.toBe(false);
    await expect(verifyPassword("", stored)).resolves.toBe(false);
  });

  it("never stores the password, in any encoding", async () => {
    const password = "hunter2-with-a-tail";
    const stored = await hashPassword(password);
    expect(stored).not.toContain(password);
    expect(stored).not.toContain(Buffer.from(password).toString("base64"));
    expect(stored).not.toContain(Buffer.from(password).toString("base64url"));
    expect(stored).not.toContain(Buffer.from(password).toString("hex"));
  });

  it("salts, so the same password twice is two different stored values that both verify", async () => {
    const [a, b] = await Promise.all([hashPassword("same"), hashPassword("same")]);
    expect(a).not.toEqual(b);
    await expect(verifyPassword("same", a)).resolves.toBe(true);
    await expect(verifyPassword("same", b)).resolves.toBe(true);
  });

  it("carries its parameters, so a hash stays verifiable after the cost is raised", async () => {
    const stored = await hashPassword("parameterised");
    const [scheme, n, r, p] = stored.split("$");
    expect(scheme).toBe("scrypt");
    expect(Number(n)).toBe(2 ** 15);
    expect(Number(r)).toBe(8);
    expect(Number(p)).toBe(1);
    expect(needsRehash(stored)).toBe(false);
  });

  it("asks for a rehash when the stored cost is below the current one", async () => {
    expect(needsRehash(`scrypt$1024$8$1$${Buffer.alloc(32).toString("base64url")}$${Buffer.alloc(64).toString("base64url")}`)).toBe(true);
  });

  /**
   * A sign-in route must not be able to tell a wrong password from a corrupt row, and must not be able to be
   * made to do unbounded work by one. Every one of these is a shape somebody could get into the column.
   */
  it("refuses a malformed stored value instead of throwing or trusting it", async () => {
    for (const stored of [
      "",
      "not-a-hash",
      "scrypt$16384$8$1$onlyfourparts",
      "bcrypt$16384$8$1$c2FsdA$aGFzaA",
      "scrypt$notanumber$8$1$c2FsdA$aGFzaA",
      "scrypt$16384$8$1$$aGFzaA",
      "scrypt$16384$8$1$c2FsdA$",
      // A cost an attacker who could write this column would love the server to accept.
      `scrypt$${2 ** 24}$8$1$c2FsdA$aGFzaA`,
    ]) {
      await expect(verifyPassword("anything", stored), stored).resolves.toBe(false);
    }
  });

  it("treats two normalisations of one typed password as the same password", async () => {
    // "café" with a combining accent, and with the precomposed character. Same keystrokes, different bytes.
    const combining = "café";
    const precomposed = "café";
    expect(combining).not.toEqual(precomposed);
    const stored = await hashPassword(combining);
    await expect(verifyPassword(precomposed, stored)).resolves.toBe(true);
  });
});
