import { renderCeoCharter, renderChiefCharter, renderChiefGreeting, renderFirstTaskBrief, renderGreeting } from "./assets";

describe("onboarding assets", () => {
  it("renders the CEO charter with the name, the company, and the description section only when there is one", () => {
    const withDescription = renderCeoCharter({ ceoName: "CEO", companyName: "Acme", companyDescription: "Short videos." });
    expect(withDescription).toContain("# You are CEO, the CEO of Acme");
    expect(withDescription).toContain("## About the company\n\nShort videos.");
    expect(renderCeoCharter({ ceoName: "Ada", companyName: "Acme", companyDescription: "" })).not.toContain("About the company");
    expect(renderCeoCharter({ ceoName: "Ada", companyName: "Acme", companyDescription: "   " })).not.toContain("About the company");
  });

  it("renders the brief and the greeting without leftover placeholders", () => {
    for (const text of [renderFirstTaskBrief({ companyName: "Acme" }), renderGreeting({ ceoName: "CEO", companyName: "Acme" })]) {
      expect(text).not.toMatch(/\{\{/);
      expect(text).toContain("Acme");
    }
    expect(renderGreeting({ ceoName: "Ada", companyName: "Acme" })).toContain("I'm Ada, the CEO of Acme");
  });

  it("uses none of the memory engine's vocabulary: the first thing the operator reads is about their company", () => {
    const all = [
      renderCeoCharter({ ceoName: "CEO", companyName: "A", companyDescription: "A thing." }),
      renderFirstTaskBrief({ companyName: "A" }),
      renderGreeting({ ceoName: "CEO", companyName: "A" }),
      renderChiefCharter({ companyName: "A" }),
      ...renderChiefGreeting(),
    ].join("\n");
    expect(all).not.toMatch(/\b(bank|retain|reflect|recall|mental model|disposition|Hindsight)\b/i);
  });

  /** P10a: the Chief's charter names the company and the tools she speaks and drafts with; nothing else is templated. */
  it("renders the Chief's charter with the company name and no leftover placeholders", () => {
    const charter = renderChiefCharter({ companyName: "Acme" });
    expect(charter).toContain("# Chief of Staff of Acme");
    expect(charter).not.toMatch(/\{\{/);
    for (const tool of ["add_comment", "draft_okr", "propose_team", "company_status", "record_finding"]) expect(charter).toContain(`\`${tool}\``);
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
