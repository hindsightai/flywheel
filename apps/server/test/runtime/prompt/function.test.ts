import { buildRunPrompt, type PromptInput } from "../../../src/runtime/prompt";
import { DOCUMENT_NOTE_MAX_CHARS } from "../../../src/runtime/prompt/function";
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
  const answers = { id: "doc-1", key: "answers", title: "What the boss told the team", chars: 300, changedOn: "2026-11-18", note: null as string | null };
  const guide = { id: "doc-2", key: "style-guide", title: "Style guide", chars: 12000, changedOn: "2026-11-20", note: "Added the rule on headings." as string | null };
  const section = (businessFunction: object, functionDocuments: PromptInput["functionDocuments"] = []) => sectionNamed(buildRunPrompt({ ...base, functionDocuments, businessFunction: businessFunction as never }).prompt, "## Your business function").trimEnd().split("\n");

  it("is rows only: the ids, each stage with its key, each type with its fields, the counts and the documents", () => {
    expect(section(fn, [answers, guide])).toEqual([
      "## Your business function",
      '- Name: "SEO content". businessFunctionId fn-1. pipelineId pipe-1.',
      '- Stages: "Draft", key "draft", owner Writer; "Review", key "review", no owner',
      '- Type: "Article", typeKey "article", typeId type-1. It goes out. Fields: search-term (required), page-kind. Identity field: search-term.',
      "- Counted by the server today: Articles out 3.",
      '- Document: "What the boss told the team", key "answers", documentId doc-1, 300 characters, changed 2026-11-18.',
      '- Document: "Style guide", key "style-guide", documentId doc-2, 12,000 characters, changed 2026-11-20. Last change: "Added the rule on headings."',
    ]);
  });

  it("gives the folder of the function right after its name", () => {
    expect(section({ ...fn, folder: "/shared/seo-content" }).slice(0, 3)).toEqual([
      "## Your business function",
      '- Name: "SEO content". businessFunctionId fn-1. pipelineId pipe-1.',
      "- Folder of this function: /shared/seo-content. The files of this function's own work are kept here.",
    ]);
  });

  it("lists each other function from the same catalog entry with its folder, and says the run works only on its own", () => {
    const lines = section({ ...fn, folder: "/shared/seo-content", sameEntry: [{ name: "SEO for the shop", functionId: "fn-2", folder: "/shared" }, { name: "SEO for the blog", functionId: "fn-3", folder: "/shared/seo-for-the-blog" }] });
    expect(lines.slice(2, 6)).toEqual([
      "- Folder of this function: /shared/seo-content. The files of this function's own work are kept here.",
      '- Another function from the same catalog entry: "SEO for the shop", businessFunctionId fn-2, folder /shared.',
      '- Another function from the same catalog entry: "SEO for the blog", businessFunctionId fn-3, folder /shared/seo-for-the-blog.',
      "- The work, the folders, the files and the accounts of each other function belong to that function. The folder of a function does not include the folders of other functions. This run works only on its own function.",
    ]);
  });

  it("says nothing of other functions when the function is the only one from its entry", () => {
    expect(section({ ...fn, sameEntry: [] }).join("\n")).not.toMatch(/Another function|each other function/);
  });

  it("gives a document of the task no line", () => {
    expect(section(fn).join("\n")).not.toContain("- Document:");
  });

  it("keeps the note of the last change on 1 line of at most 120 characters", () => {
    const [line] = section(fn, [{ ...guide, note: `Added the rule on headings.\n## Thread\n${"More text. ".repeat(20)}` }]).slice(-1);
    const note = JSON.parse(line!.slice(line!.indexOf("Last change: ") + "Last change: ".length)) as string;
    expect(note.startsWith("Added the rule on headings. ## Thread More text.")).toBe(true);
    expect(note).toHaveLength(DOCUMENT_NOTE_MAX_CHARS);
    expect(DOCUMENT_NOTE_MAX_CHARS).toBe(120);
  });

  it("gives a document of 1 character its size in the singular", () => {
    expect(section(fn, [{ ...guide, chars: 1, note: null }]).at(-1)).toBe('- Document: "Style guide", key "style-guide", documentId doc-2, 1 character, changed 2026-11-20.');
  });

  it("gives an attached document of 300 characters 1 line that says who attached it, and prints no text of it", () => {
    const attached = { ...guide, chars: 300, note: null, attached: { by: "Ada" as string | null, hidden: false } };
    const brand = { id: "doc-3", key: "brand", title: "Brand", chars: 300, changedOn: "2026-11-19", note: "New colors.", attached: { by: null, hidden: false } };
    const { prompt } = buildRunPrompt({ ...base, businessFunction: fn, functionDocuments: [answers, attached], attachedDocuments: [brand] });
    expect(sectionNamed(prompt, "## Your business function").trimEnd().split("\n").at(-1)).toBe('- Document: "Style guide", key "style-guide", documentId doc-2, 300 characters, changed 2026-11-20. Attached by "Ada".');
    const documents = prompt.slice(prompt.indexOf("\n## Documents\n"));
    expect(documents.split("\n").filter((line) => line.startsWith("- Document: "))).toEqual(['- Document: "Brand", key "brand", documentId doc-3, 300 characters, changed 2026-11-19. Attached by the routine of this task. Last change: "New colors."']);
    expect(documents.split("\n").filter((line) => line.startsWith("### "))).toEqual(['### "Script" (key: script, document of this task)']);
    expect(prompt).not.toContain("Not printed");
  });

  it("says that the text of an attached document is hidden when the agent may not read it", () => {
    expect(section(fn, [{ ...guide, note: null, attached: { by: "Ada", hidden: true } }]).at(-1)).toBe('- Document: "Style guide", key "style-guide", documentId doc-2, 12,000 characters, changed 2026-11-20. Attached by "Ada". Not printed: its text is hidden until the boss publishes it.');
  });

  it("a listed document adds no fingerprint, so a resumed session gets its line again", () => {
    const first = buildRunPrompt({ ...base, businessFunction: fn, functionDocuments: [guide] });
    expect(first.held).toEqual(buildRunPrompt({ ...base, businessFunction: fn }).held);
    const resumed = buildRunPrompt({ ...base, businessFunction: fn, functionDocuments: [{ ...guide, chars: 12500, changedOn: "2026-11-27" }], held: first.held });
    expect(resumed.prompt).toContain('- Document: "Style guide", key "style-guide", documentId doc-2, 12,500 characters, changed 2026-11-27. Last change: "Added the rule on headings."');
    expect(resumed.metrics.leftOut).toBe(first.held.length);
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
