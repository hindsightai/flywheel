import { type ReachedConnection } from "@hindsight-os/shared";
import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("the tools section of the prompt", () => {
  describe("the tools the agent can reach", () => {
    const connections: ReachedConnection[] = [
      { connectionId: "c1", name: "Signed in to Search Console", through: "browser", tools: [{ identity: "googlesearchconsole", name: "Google Search Console", kinds: ["search-performance"] }] },
      { connectionId: "c2", name: "GitHub", through: "direct", tools: [{ identity: "github", name: "GitHub", kinds: ["code"] }] },
    ];
    it("names each tool and how it is reached", () => {
      const section = sectionNamed(buildRunPrompt({ ...base, connections }).prompt, "## Tools you can reach");
      expect(section).toContain("Google Search Console: search performance, through the signed-in browser.");
      expect(section).toContain("GitHub: code.");
    });
    it("says that the person sets each tool to Allow, Ask me first or Off", () => {
      const section = sectionNamed(buildRunPrompt({ ...base, connections: [] }).prompt, "## Tools you can reach");
      expect(section).toContain("The person sets each tool to Allow, Ask me first or Off.");
      expect(section).toContain("A call of a tool set to Ask me first waits for the person's approval.");
      expect(section).toContain("A tool set to Off is not in your tool list. The server refuses each call of it.");
    });
    it("keeps the 4 lines on what the person sets, and holds no method", () => {
      const section = sectionNamed(buildRunPrompt({ ...base, connections: [] }).prompt, "## Tools you can reach");
      expect(section).toContain("A tool set to Off is not in your tool list. The server refuses each call of it.");
      expect(section).not.toMatch(/Name only|request_access|until the tool is connected/);
    });
    it("lists each slot of the function that has no tool, with what the team does until then", () => {
      const emptySlots = [{ label: "Web analytics", kind: "analytics", fallback: "The team reads the numbers that the person pastes." }, { label: "The site", kind: "website", fallback: "" }];
      const section = sectionNamed(buildRunPrompt({ ...base, connections: [], emptySlots }).prompt, "## Tools you can reach");
      expect(section).toContain('- No tool for: "Web analytics" (kind analytics). Until then: The team reads the numbers that the person pastes.');
      expect(section).toContain('- No tool for: "The site" (kind website). The function needs it.');
    });
    it("writes a tool with no kind without a colon", () => {
      const bare: ReachedConnection[] = [{ connectionId: "c3", name: "Foo", through: "direct", tools: [{ identity: "foo", name: "Foo", kinds: [] }] }];
      const section = sectionNamed(buildRunPrompt({ ...base, connections: bare }).prompt, "## Tools you can reach");
      expect(section).toContain("- Foo.\n");
      expect(section).not.toContain("Foo: .");
    });
    it("says so when the agent can reach no tool", () => {
      expect(sectionNamed(buildRunPrompt({ ...base, connections: [] }).prompt, "## Tools you can reach")).toContain("You can reach no tool of the organization.");
    });
    it("leaves the section out when the connections were not loaded", () => {
      expect(buildRunPrompt(base).prompt).not.toContain("## Tools you can reach");
    });
  });

  /**
   * The gallery used to fill itself from every document an agent wrote. One company's held 93 working notes and
   * not the 31 MB guide it had made, because no agent had any way to hand a file over.
   */

});
