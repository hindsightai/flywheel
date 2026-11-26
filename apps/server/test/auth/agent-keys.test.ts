import { generateAgentKey, hashAgentKey, parseBearer } from "../../src/auth/agent-keys";

describe("agent keys", () => {
  it("mints hos_ak_ plus 48 hex characters and hashes with sha256", () => {
    const key = generateAgentKey();
    expect(key.token).toMatch(/^hos_ak_[0-9a-f]{48}$/);
    expect(key.prefix).toBe(key.token.slice(0, 15));
    expect(hashAgentKey(key.token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAgentKey(key.token)).toBe(key.hash);
  });
  it("reads a bearer token and ignores other schemes", () => {
    expect(parseBearer("Bearer hos_ak_abc")).toBe("hos_ak_abc");
    expect(parseBearer("bearer hos_ak_abc")).toBe("hos_ak_abc");
    expect(parseBearer("Basic xyz")).toBeNull();
    expect(parseBearer(undefined)).toBeNull();
  });
});
