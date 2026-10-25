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
    expect(charter).toContain("## When nothing has changed");
    expect(charter).toContain("Never use it to wait for a person.");
    // The charter is written the way it tells her to write: short sentences, no slogans.
    expect(charter).toContain("Simplified Technical English");
    expect(charter).not.toContain("—");
    expect(charter.endsWith("\n")).toBe(true);
  });

  /**
   * Three short lines, and none of them lists the starter objectives: the page shows those as buttons, so naming
   * them in the text makes the Boss read the same thing twice. The second line used to say she was excited.
   */
  it("returns the Chief's greeting as three short paragraphs that do not repeat the buttons", () => {
    const paragraphs = renderChiefGreeting();
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]).toBe("Hi, Boss. I'm your chief of staff. You can call me Chief.");
    expect(paragraphs[1]).toBe("You give me an objective. Driving it is my job, not yours.");
    expect(paragraphs[2]).toBe("Pick one below, or tell me your own. You can add more later, so start with one.");
    for (const p of paragraphs) {
      expect(p).not.toContain("\n");
      expect(p).not.toContain("Use LinkedIn");
      expect(p).not.toContain("YouTube");
      expect(p.length).toBeLessThan(120);
    }
  });
});
