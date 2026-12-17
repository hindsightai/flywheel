import { describe, expect, it } from "vitest";
import { EvidenceDefinition } from "../src/api/work-evidence";
import { findSolution } from "../src/solutions";

describe("past work suggestions", () => {
  it("identifies the unit for creative and tracked work without enabling export on install", () => {
    expect(findSolution("run-a-youtube-channel")?.similarWork).toMatchObject({ typeKey: "short-video", commitmentDecisionKey: "concept", terminals: [{ outcome: "published", evidence: "accepted_observation" }] });
    expect(findSolution("answer-support-tickets")?.similarWork).toMatchObject({ typeKey: "ticket", terminals: [{ stageKey: "resolved", outcome: "resolved" }] });
    expect(findSolution("order-to-cash")?.similarWork).toMatchObject({ mode: "exceptions", terminals: [{ evidence: "bank_confirmation" }] });
    expect(findSolution("start-from-nothing")?.similarWork).toBeUndefined();
  });
});

it("only builds public links from declared identities on a fixed HTTPS destination", () => {
  const definition = findSolution("run-a-youtube-channel")!.finalEvidence![0]!.definition;
  const link = { origin: "https://example.org", path: "/artifacts", queryParameter: "id", identityField: "videoId" };
  for (const change of [
    { origin: "https://127.0.0.1" }, { origin: "https://printer.local" }, { origin: "http://example.org" }, { origin: "https://name@example.org" }, { origin: "https://example.org/other" },
    { path: "//another.example" }, { path: "/a/../b" }, { queryParameter: "v&next" }, { identityField: "visibility" },
  ]) expect(EvidenceDefinition.safeParse({ ...definition, publicLink: { ...link, ...change } }).success).toBe(false);
  expect(EvidenceDefinition.safeParse({ ...definition, publicLink: link }).success).toBe(true);
});

it("accepts descriptions and conditions on a team's own evidence fields", () => {
  const state = { name: "settled", kind: "boolean" };
  const base = { identityFields: ["invoice"], acceptedValues: { settled: true }, reporter: "person", requireApproval: false };
  const field = { name: "receipt", kind: "text", description: "The receipt number on the settlement notice." };
  const parse = (source: string, value: unknown) => EvidenceDefinition.safeParse({
    ...base, fields: [{ name: "invoice", kind: "text" }, state, { ...field, allowedWhen: { field: source, value } }],
  });
  expect(parse("settled", true).data?.fields[2]).toMatchObject(field);
  expect(parse("missing", true).success).toBe(false);
  expect(parse("settled", "true").success).toBe(false);
  expect(parse("receipt", "anything").success).toBe(false);
});
