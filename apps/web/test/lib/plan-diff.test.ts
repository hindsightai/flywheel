import { diffPlan, diffWords, plainText } from "../../src/lib/plan-diff";
import { rolesInPlan } from "../../src/lib/plan-hires";

const plan = (sections: Record<string, string>) => ["# Plan", "", ...Object.entries(sections).flatMap(([heading, text]) => [`## ${heading}`, "", text, ""])].join("\n");

describe("diffPlan", () => {
  it("marks each heading as unchanged, changed or new", () => {
    const before = plan({ "What we are trying to achieve": "More readers.", "The team": "- **Editor** (`editor`). Owns the plan." });
    const after = plan({ "What we are trying to achieve": "More readers from search.", "The team": "- **Editor** (`editor`). Owns the plan.", "Risks we watch": "A page goes stale." });
    const diff = diffPlan(after, before);
    expect(diff.map((section) => [section.heading, section.change])).toEqual([
      ["What we are trying to achieve", "changed"],
      ["The team", "same"],
      ["Risks we watch", "new"],
    ]);
  });

  it("lists a heading the revision dropped as removed, after the others", () => {
    const diff = diffPlan(plan({ "The team": "Editor." }), plan({ "The team": "Editor.", "Old part": "Gone." }));
    expect(diff.map((section) => [section.heading, section.change])).toEqual([
      ["The team", "same"],
      ["Old part", "removed"],
    ]);
  });

  it("matches a heading with no regard to letter case", () => {
    const diff = diffPlan(plan({ "The Team": "Editor." }), plan({ "The team": "Editor." }));
    expect(diff[0]!.change).toBe("same");
  });

  it("gives the words that a changed heading adds and removes", () => {
    const diff = diffPlan(plan({ Goal: "Bring engineers from search." }), plan({ Goal: "Bring visitors from search." }));
    const words = diff[0]!.words;
    expect(words.filter((part) => part.change === "removed").map((part) => part.text.trim())).toEqual(["visitors"]);
    expect(words.filter((part) => part.change === "added").map((part) => part.text.trim())).toEqual(["engineers"]);
  });
});

describe("diffWords", () => {
  it("keeps the words both texts share", () => {
    const parts = diffWords("one two three", "one three");
    expect(parts.map((part) => `${part.change}:${part.text}`).join("|")).toBe("same:one |added:two |same:three");
  });

  it("gives the text back in full when it does not change", () => {
    expect(diffWords("a b", "a b")).toEqual([{ text: "a b", change: "same" }]);
  });
});

describe("plainText", () => {
  it("removes the markdown marks and keeps a list as bullets", () => {
    expect(plainText("- **Editor** (`editor`). See [the guide](https://example.com).")).toBe("• Editor (editor). See the guide.");
  });
});

describe("rolesInPlan", () => {
  it("reads the bold name of each top-level item under The team", () => {
    const body = plan({
      "What we are trying to achieve": "- **Not a role**",
      "The team": "- **Editor** (`editor`). Owns the plan.\n- **Researcher** (`researcher`). Picks terms.\n  - **Suggested charter**: nested.\n- A line with no bold name.",
    });
    expect(rolesInPlan(body)).toEqual(["Editor", "Researcher"]);
  });

  it("reads the bold name of each top-level item under Agents to hire", () => {
    const body = plan({
      "Who the work is for": "- **Not a role**",
      "Agents to hire": "- **Fact checker** (`researcher`). Checks each claim.\n- **Editor** (`editor`). Edits the drafts.",
    });
    expect(rolesInPlan(body)).toEqual(["Fact checker", "Editor"]);
  });

  it("gives no roles when the plan has neither Agents to hire nor The team", () => {
    expect(rolesInPlan(plan({ "What we are trying to achieve": "More readers." }))).toEqual([]);
    expect(rolesInPlan(plan({ "Who the work is for": "- **Editor** (`editor`). Edits the drafts." }))).toEqual([]);
  });
});
