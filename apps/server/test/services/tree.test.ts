import { nest, wouldCreateCycle, type TreeRow } from "../../src/services/tree";

const row = (id: string, parentId: string | null): TreeRow => ({ id, parentId });
const shape = (r: TreeRow, children: unknown[]): Record<string, unknown[]> => ({ [r.id]: children });

describe("wouldCreateCycle", () => {
  it("detects when the new parent is the node itself or one of its descendants", () => {
    const rows = [row("a", null), row("b", "a"), row("c", "b")];
    expect(wouldCreateCycle("a", "c", rows)).toBe(true);
    expect(wouldCreateCycle("a", "a", rows)).toBe(true);
    expect(wouldCreateCycle("c", "a", rows)).toBe(false);
    expect(wouldCreateCycle("b", "unknown", rows)).toBe(false);
  });

  it("stops on a pre-existing loop instead of spinning", () => {
    expect(wouldCreateCycle("z", "x", [row("x", "y"), row("y", "x")])).toBe(false);
  });
});

describe("nest", () => {
  it("nests children in input order, roots rows with a missing parent, and keeps loop members", () => {
    expect(nest([row("a", null), row("b", "a"), row("c", "a"), row("d", "missing")], shape)).toEqual([{ a: [{ b: [] }, { c: [] }] }, { d: [] }]);
    expect(nest([row("x", "y"), row("y", "x"), row("solo", null)], shape)).toEqual([{ solo: [] }, { x: [{ y: [] }] }]);
  });
});
