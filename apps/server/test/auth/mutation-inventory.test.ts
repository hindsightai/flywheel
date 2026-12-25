import { ChangeWorkDefinition, DeliveryAction } from "@hindsightai/shared";
import { CATALOG } from "../../../../packages/agent-mcp/src/catalog";
import { isAgentAllowed } from "../../src/auth/agent-surface";
import { createTestContext } from "../support/harness";
import { inventory } from "./mutation-inventory";

const routes = inventory.flatMap(row => row.routes.map(route => ({ route, grant: row.grant, owner: row.owner })));

it("has exactly one classification for every registered HTTP mutation and MCP command", async () => {
  const ctx = await createTestContext();
  try {
    const registered = ctx.app.routes.filter(r => !["GET", "ALL", "HEAD", "OPTIONS"].includes(r.method));
    expect(routes.map(r => r.route).sort()).toEqual([...new Set(registered.map(r => r.method + " " + r.path))].sort());
    const tools = inventory.flatMap(row => Array.from<string>(row.tools)).sort();
    expect(tools).toEqual(CATALOG.map(t => t.sideEffect + " " + t.name).sort());
  } finally {
    await ctx.close();
  }
});

it.each(routes)("$route reaches $owner with the declared principal", ({ route, grant }) => {
  const [method, template] = route.split(" ");
  const path = template!.replace(/:[a-zA-Z]+/g, "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50");
  expect(isAgentAllowed(method!, path)).toBe(/^(run|standing|agent)/.test(grant));
});

it("classifies reads, recorded reads and mutations within compound commands", () => {
  const definitions = { read: "read", preview: "read", apply: "write", migrate: "write", adopt_policy: "write" };
  const delivery = { read_delivery: "review receipt", set_delivery_spec: "write", save_work_product: "write",
    request_delivery_review: "write", record_delivery_review: "write" };
  expect(ChangeWorkDefinition.options.map(schema => schema.shape.action.value).sort()).toEqual(Object.keys(definitions).sort());
  expect(DeliveryAction.options.map(schema => schema.shape.action.value).sort()).toEqual(Object.keys(delivery).sort());
});
