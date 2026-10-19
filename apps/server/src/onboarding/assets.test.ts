import { renderCeoCharter, renderFirstTaskBrief, renderGreeting } from "./assets";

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
    ].join("\n");
    expect(all).not.toMatch(/\b(bank|retain|reflect|recall|mental model|disposition|Hindsight)\b/i);
  });
});
