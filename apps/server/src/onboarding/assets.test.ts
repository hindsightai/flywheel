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
    for (const tool of ["add_comment", "start_decomposition", "set_shape", "record_fact", "record_assumption", "draft_okr_tree", "request_access", "create_project", "attach_deliverable", "propose_team", "company_status", "record_finding"]) expect(charter).toContain(`\`${tool}\``);
    // The tool the tree replaced is gone from her instructions, not merely unused.
    expect(charter).not.toContain("`draft_okr`");
    expect(charter).toContain("writing-okrs");
    // The cost guard: a quiet Boss is not a reason to post, schedule, or run.
    expect(charter).toContain("## When nothing has changed");
    expect(charter).toContain("Never use it to wait for a person.");
    // The charter is written the way it tells her to write: short sentences, no slogans.
    expect(charter).toContain("Simplified Technical English");
    expect(charter).not.toContain("—");
    expect(charter.endsWith("\n")).toBe(true);
  });

  /**
   * D1 and D2: the charter used to describe one company, the measured one. Her six-step job put numbers on
   * everything, so a company that just needed one thing made had to invent a number to get a team.
   */
  it("names both shapes and what each one gets", () => {
    const charter = renderChiefCharter({ companyName: "Acme" });
    expect(charter).toContain("## Two shapes");
    expect(charter).toContain("initiative");
    expect(charter).toContain("project");
    expect(charter).toContain("A project carries no key results.");
    expect(charter).toContain("`set_shape`");
    // She picks. The Boss never classifies his own request.
    expect(charter).toContain("Never ask the Boss which shape");
    // And the old rule is still true for the shape it is about.
    expect(charter).toContain("A number belongs to a key result");
  });

  /** D3: the charter is what she reads on every run, so the layer belongs there too. */
  it("names the operational layer and the two kinds of work", () => {
    const charter = renderChiefCharter({ companyName: "Acme" });
    expect(charter).toContain("## How the work gets done");
    expect(charter).toContain("bounded");
    expect(charter).toContain("repeats");
    expect(charter).toContain("Every number has at least one piece of work behind it.");
    expect(charter).toContain("One piece of work on the plan is one project.");
    expect(charter).toContain("Never more than two against one number.");
    // The number-with-no-work failure, named once so she knows what the rule is for.
    expect(charter).toContain("A number with no work behind it is a wish.");
  });

  /**
   * The greeting explains the process: an objective, then key results, then more objectives later. That text is
   * the Boss's own and it stays. It used to arrive as one paragraph of about 400 characters, which is too long to
   * read in a chat, and it named the two starter objectives that the page already shows as buttons.
   */
  it("explains the process in four short messages and does not repeat the buttons", () => {
    const paragraphs = renderChiefGreeting();
    expect(paragraphs).toHaveLength(4);
    expect(paragraphs[0]).toBe("Hi, Boss. I'm your chief of staff. You can call me Chief.");
    expect(paragraphs[1]).toContain("It is my job to accomplish it for you.");
    expect(paragraphs[2]).toContain("key results");
    expect(paragraphs[3]).toContain("You can define more objectives later.");
    for (const p of paragraphs) {
      expect(p).not.toContain("\n");
      expect(p).not.toContain("Use LinkedIn");
      expect(p).not.toContain("YouTube");
      expect(p.length).toBeLessThan(160);
    }
  });
});
