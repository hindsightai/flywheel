import { z } from "zod";
import { agentActionSentenceKey, shapeOf } from "@hindsightai/shared";
import { CATALOG } from "../src/catalog";

const UUID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f90";

/** A value the schema accepts, built from its definition. Optional fields are filled, so every branch that needs one runs. */
function sample(schema: z.ZodType): unknown {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
  switch (def.type) {
    case "string":
      return UUID;
    case "number":
    case "int":
      return 1;
    case "boolean":
      return false;
    case "enum":
      return Object.values(def.entries as Record<string, unknown>)[0];
    case "literal":
      return (def.values as unknown[])[0];
    case "array":
      return [sample(def.element as z.ZodType)];
    case "object":
      return Object.fromEntries(Object.entries(def.shape as Record<string, z.ZodType>).map(([key, value]) => [key, sample(value)]));
    case "optional":
    case "nullable":
    case "default":
    case "readonly":
    case "catch":
    case "nonoptional":
      return sample(def.innerType as z.ZodType);
    case "pipe":
      return sample(def.in as z.ZodType);
    case "union":
      return sample((def.options as z.ZodType[])[0]!);
    case "record":
      return {};
    default:
      return UUID;
  }
}

/** The writes one tool sends, as the audit stores their action. */
async function writesOf(name: string): Promise<string[]> {
  const tool = CATALOG.find((candidate) => candidate.name === name)!;
  const writes: string[] = [];
  const api = (async (method: string, path: string) => {
    if (method !== "GET") writes.push(`${method} ${shapeOf(path.split("?")[0]!)}`);
    return { id: UUID, items: [] };
  }) as Parameters<(typeof CATALOG)[number]["call"]>[1];
  const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: UUID, agentId: UUID, runId: UUID, taskId: UUID };
  try {
    const args = sample(z.object(tool.input)) as Record<string, unknown>;
    // The inline body and a composed snapshot are mutually exclusive.
    if ("body" in args && "documentParts" in args) delete args.documentParts;
    await tool.call(args as never, api, env);
  } catch {
    // A tool that reads the answer of its write may throw on the stub's answer. The write is already recorded.
  }
  return writes;
}

describe("audit sentences", () => {
  // `api_request` sends whatever the agent names, so no route belongs to it.
  const tools = CATALOG.filter((tool) => tool.sideEffect === "write" && tool.name !== "api_request");

  it("finds a write for every write tool", async () => {
    for (const tool of tools) expect(await writesOf(tool.name), tool.name).not.toEqual([]);
  });

  it("has a sentence for the shape of every write a write tool sends", async () => {
    const missing: string[] = [];
    for (const tool of tools) for (const action of await writesOf(tool.name)) if (agentActionSentenceKey(action) === null) missing.push(`${tool.name}: ${action}`);
    expect(missing).toEqual([]);
  });
});
