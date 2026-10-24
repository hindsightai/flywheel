import { renderChiefCharter, renderChiefGreeting } from "./assets";

describe("onboarding assets", () => {
  it("uses none of the memory engine's vocabulary: the first thing the Boss reads is about their company", () => {
    const all = [renderChiefCharter({ companyName: "A" }), ...renderChiefGreeting()].join("\n");
    expect(all).not.toMatch(/\b(bank|retain|reflect|recall|mental model|disposition|Hindsight)\b/i);
  });

  /** P10a: the Chief's charter names the company and the tools she speaks and drafts with; nothing else is templated. */
  it("renders the Chief's charter with the company name and no leftover placeholders", () => {
    const charter = renderChiefCharter({ companyName: "Acme" });
    expect(charter).toContain("# Chief of Staff of Acme");
    expect(charter).not.toMatch(/\{\{/);
    for (const tool of ["add_comment", "start_decomposition", "record_fact", "record_assumption", "draft_okr_tree", "request_access", "create_project", "propose_team", "company_status", "record_finding"]) expect(charter).toContain(`\`${tool}\``);
    // The tool the tree replaced is gone from her instructions, not merely unused.
    expect(charter).not.toContain("`draft_okr`");
    expect(charter).toContain("okrs-that-hold");
    // The cost guard: a quiet Boss is not a reason to post, schedule, or run.
    expect(charter).toContain("## Quiet is a signal to stay quiet");
    expect(charter).toContain("never for waiting on a person");
    expect(charter.endsWith("\n")).toBe(true);
  });

  it("returns the Chief's greeting as three paragraphs, the first word for word", () => {
    const paragraphs = renderChiefGreeting();
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]).toBe("Hi, Boss. I'm your chief of staff. You can call me Chief.");
    expect(paragraphs[2]).toContain('"Use LinkedIn to advance my career" or "Create a YouTube channel to make money"');
    for (const p of paragraphs) expect(p).not.toContain("\n");
  });
});
