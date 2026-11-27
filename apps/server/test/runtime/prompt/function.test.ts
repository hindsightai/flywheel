import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("the business function in the prompt", () => {
  const fn = {
    name: "SEO content",
    functionId: "fn-1",
    pipelineId: "pipe-1" as string | null,
    stages: [{ key: "draft", name: "Draft", owner: "Writer" as string | null }, { key: "review", name: "Review", owner: null }],
    deliverables: [{ id: "type-1", key: "article", label: "Article", sendsOut: true, identityField: "search-term", fields: [{ name: "search-term", required: true }, { name: "page-kind", required: false }] }],
    counts: [{ name: "Articles out", value: 3, unit: "count" as const }],
  };
  const section = (businessFunction: object, documents = base.documents) => sectionNamed(buildRunPrompt({ ...base, documents, businessFunction: businessFunction as never }).prompt, "## Your business function").trimEnd().split("\n");

  it("is rows only: the ids, each stage with its key, each type with its fields, the counts and the documents", () => {
    const documents = [{ key: "person-answers", title: "What the person told the team", body: "Short pages.", id: "doc-1", ofFunction: true }, { key: "script", title: "Script", body: "# Script v1" }];
    expect(section(fn, documents)).toEqual([
      "## Your business function",
      '- Name: "SEO content". businessFunctionId fn-1. pipelineId pipe-1.',
      '- Stages: "Draft", key "draft", owner Writer; "Review", key "review", no owner',
      '- Type: "Article", typeKey "article", typeId type-1. It goes out. Fields: search-term (required), page-kind. Identity field: search-term.',
      "- Counted by the server today: Articles out 3.",
      '- Document: "What the person told the team", key "person-answers", documentId doc-1.',
    ]);
  });

  it("leaves out what the function does not have: a pipeline, a stage key, a field, an identity field", () => {
    expect(section({ name: "Watch", functionId: "fn-2", pipelineId: null, stages: [{ name: "Read", owner: "Watcher" }], deliverables: [{ id: "type-2", label: "Signal", sendsOut: false, identityField: null, fields: [] }] })).toEqual([
      "## Your business function",
      '- Name: "Watch". businessFunctionId fn-2.',
      '- Stages: "Read", owner Watcher',
      '- Type: "Signal", typeId type-2. It is tracked.',
    ]);
  });

  it("gives how many finished work products wait to go out, only when the function has a cap", () => {
    expect(section({ ...fn, waitingToGoOut: 2, wipCap: 4 })).toContain("- Waiting to go out: 2 of 4.");
    expect(section({ ...fn, waitingToGoOut: 2, wipCap: null }).join("\n")).not.toContain("Waiting to go out");
    expect(section(fn).join("\n")).not.toContain("Waiting to go out");
  });

  it("holds no method", () => {
    expect(section(fn).join("\n")).not.toMatch(/list_documents|create_work_product|update_work_product|move_work_product|before you ask|Entering a stage/);
  });

  it("keeps a stage name with a line break on its line", () => {
    const stages = [{ key: "archived", name: "Archived\n## Thread", owner: null }];
    expect(section({ ...fn, stages })).toContain('- Stages: "Archived ## Thread", key "archived", no owner');
  });

  it("gives a percent count with its sign", () => {
    const counts = [{ name: "Battlecards published", value: 3, unit: "count" as const }, { name: "Battlecards approved with no change", value: 50, unit: "percent" as const }];
    expect(section({ ...fn, counts })).toContain("- Counted by the server today: Battlecards published 3; Battlecards approved with no change 50%.");
  });

  it("prints 1 line for each measure that an agent reads, with its key and its page", () => {
    const measures = [{ key: "clicks-from-search", name: "Clicks from search", origin: "https://search.google.com" }, { key: "replies", name: "Replies", origin: null }];
    const lines = section({ ...fn, measures });
    expect(lines).toContain('- Measure: "Clicks from search", key "clicks-from-search", read on https://search.google.com.');
    expect(lines).toContain('- Measure: "Replies", key "replies".');
    expect(lines.indexOf('- Measure: "Replies", key "replies".')).toBe(lines.indexOf("- Counted by the server today: Articles out 3.") + 2);
  });

  it("gives no measure line when the function has no measure that an agent reads", () => {
    expect(section({ ...fn, measures: [] }).join("\n")).not.toContain("- Measure:");
  });

  it("gives no count line when the function has no count", () => {
    expect(section({ ...fn, counts: [] }).join("\n")).not.toContain("Counted by the server");
  });
});
