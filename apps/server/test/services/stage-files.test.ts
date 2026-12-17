import { readFileSync } from "node:fs";
import { join } from "node:path";

const services = join(__dirname, "../../src/services");
const importsOf = (file: string) => [...readFileSync(join(services, file), "utf8").matchAll(/from "([^"]+)"/g)].map((match) => match[1]!);

/** The order of the 4 files: the graph reads rows, the refusals read the graph, the moves use both, and the service uses the moves. */
describe("the files of the work products", () => {
  it("stage-graph.ts imports no service", () => {
    expect(importsOf("stage-graph.ts").filter((from) => from.startsWith("./"))).toEqual([]);
  });

  it("stage-refusals.ts imports no service but the graph", () => {
    expect(importsOf("stage-refusals.ts").filter((from) => from.startsWith("./"))).toEqual(["./stage-graph"]);
  });

  it("stage-moves.ts does not import work-products.ts", () => {
    expect(importsOf("stage-moves.ts")).not.toContain("./work-products");
  });

  it("no file gives a function of another file again", () => {
    for (const file of ["stage-graph.ts", "stage-refusals.ts", "stage-moves.ts", "work-products.ts"]) expect(readFileSync(join(services, file), "utf8"), file).not.toMatch(/^export (\*|\{[^}]*\}) from /m);
  });
});
