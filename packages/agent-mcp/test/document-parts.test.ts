import type { ApiCall } from "../src/client";
import { z } from "zod";
import { CATALOG } from "../src/catalog";

const write = CATALOG.find(t => t.name === "write_deliverable")!;
const env = { apiUrl: "http://test", apiKey: "test", agentId: "a", companyId: "c", taskId: "t", runId: "r" };
const parts = ["Recovery", "Deployment"].map(title => ({
  id: crypto.randomUUID(), ownerId: "t", companyId: "c", ownerKind: "task", title, sourceTrust: null,
  currentRevision: { id: crypto.randomUUID(), body: "Instructions for " + title },
}));
const documentParts = parts.map(p => ({documentId: p.id, revisionId: p.currentRevision.id}));
const base = { baseRevisionId: null, operationId: crypto.randomUUID(), note: "Runbook" };
const run = async (args: object, api: ReturnType<typeof vi.fn<ApiCall>>) =>
  write.call(z.object(write.input).parse({...base, ...args}), api as ApiCall, env);

it("snapshots the selected task revisions in order through normal deliverable checks", async () => {
  const api = vi.fn<ApiCall>().mockResolvedValueOnce(parts[1]).mockResolvedValueOnce(parts[0]);
  await run({documentParts: [...documentParts].reverse()}, api);
  expect(api).toHaveBeenLastCalledWith("PUT", "/api/v1/agents/me/deliverable", {
    ...base, body: "# Deployment\n\nInstructions for Deployment\n\n# Recovery\n\nInstructions for Recovery",
  });
});

it.each([{ownerId:"other"},{ownerKind:"pipeline"},{companyId:"other"},{sourceTrust:"low"},
  {currentRevision:{id:crypto.randomUUID(),body:"newer"}}])("rejects unbound, quarantined or stale content %j", async change => {
  const api = vi.fn<ApiCall>().mockResolvedValue({...parts[0], ...change});
  await expect(run({documentParts}, api)).rejects.toThrow(/task document|revision/i);
  expect(api.mock.calls.some(([method]) => method !== "GET")).toBe(false);
});

it("rejects ambiguous and duplicate inputs before writing", async () => {
  const api = vi.fn<ApiCall>();
  for (const input of [{documentParts,body:"ignore"}, {}, {documentParts:[...documentParts,...documentParts]}])
    await expect(run(input, api)).rejects.toThrow();
  expect(api).not.toHaveBeenCalled();
});

it("assembles a review copy on the same task without changing the component documents", async () => {
  const upsert = CATALOG.find(t => t.name === "upsert_document")!;
  const api = vi.fn<ApiCall>().mockResolvedValueOnce(parts[0]).mockResolvedValueOnce(parts[1]);
  const args = { baseRevisionId: null, key: "review-copy", title: "Shift", documentParts };
  const invoke = (extra:object) => upsert.call(z.object(upsert.input).parse({...args, ...extra}), api as ApiCall, env);
  await expect(invoke({ownerKind:"company"})).rejects.toThrow("this task");
  await invoke({});
  expect(api).toHaveBeenLastCalledWith("POST","/api/v1/agents/me/documents",{
    baseRevisionId:null, key:"review-copy", title:"Shift", ownerKind:"task", ownerId:"t",
    body:"# Recovery\n\nInstructions for Recovery\n\n# Deployment\n\nInstructions for Deployment",
  });
});

it("keeps an existing top-level heading without adding a competing title", async () => {
  const body = "# A clear title\n\nWhat changed.";
  const api = vi.fn<ApiCall>().mockResolvedValue({...parts[0], currentRevision:{ ...parts[0]!.currentRevision, body }});
  await run({documentParts: documentParts.slice(0, 1)}, api);
  expect(api).toHaveBeenLastCalledWith("PUT", "/api/v1/agents/me/deliverable", { ...base, body });
});
