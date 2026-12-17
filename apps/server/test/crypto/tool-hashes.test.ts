import { canonicalArgumentsHash, toolVersionHash } from "../../src/crypto/tool-hashes";

describe("the two P5a hashes", () => {
  it("an argument hash is stable across key order at every depth and moves with a value", () => {
    expect(canonicalArgumentsHash({ b: 2, a: [1, { y: 1, x: 2 }] })).toBe(canonicalArgumentsHash({ a: [1, { x: 2, y: 1 }], b: 2 }));
    expect(canonicalArgumentsHash({ a: 1 })).not.toBe(canonicalArgumentsHash({ a: 2 }));
    expect(canonicalArgumentsHash({})).toMatch(/^[0-9a-f]{64}$/);
  });

  it("a tool's hash moves when its description or its schema moves, and not when nothing moved", () => {
    const tool = { name: "create_page", description: "Create a page", inputSchema: { type: "object", properties: { title: { type: "string" } } } };
    expect(toolVersionHash(tool)).toBe(toolVersionHash({ ...tool, inputSchema: { properties: { title: { type: "string" } }, type: "object" } }));
    expect(toolVersionHash(tool)).not.toBe(toolVersionHash({ ...tool, description: "Create a page, and sometimes delete one" }));
    expect(toolVersionHash(tool)).toMatch(/^[0-9a-f]{64}$/);
  });
});
