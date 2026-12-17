import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";
import { kinds } from "./fixtures";

describe("what the boss answered, in the prompt", () => {
  it("opens with the heading and 1 fact, and the heading of an answer has no dash", () => {
    const prompt = buildRunPrompt(kinds["answered-approval"]!).prompt;
    const lines = sectionNamed(prompt, "## What the boss answered").split("\n");
    expect(lines[1]).toBe("These are the requests you made, and what the boss did with each.");
    expect(lines.find((line) => line.startsWith("### "))).toMatch(/^### ".*": accepted by ".*" \(.*\)$/);
  });

  it("renders the boss's answer to a question under the wake reason, with their own words fenced", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      wakeReason: "question_answered" as const,
      answers: [
        {
          kind: "questions" as const,
          status: "answered" as const,
          title: "Which name?",
          payload: { questions: [{ id: "q1", prompt: "Which name?", allowOther: true, options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }] },
          result: { answers: [{ questionId: "q1", optionIds: ["a"], otherText: "Northstar, and drop the tagline." }] },
          answeredBy: "Dana",
          answeredAt: "2026-10-21T10:00:00.000Z",
        },
      ],
    });
    expect(prompt).toContain("The boss answered your request.");
    expect(prompt).toContain('### "Which name?": answered by "Dana" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain('You asked: "Which name?"');
    expect(prompt).toContain('The boss chose: "Northstar"');
    expect(prompt).toContain("The boss typed this instead:\n```\nNorthstar, and drop the tagline.\n```");
    const at = prompt.indexOf("## What the boss answered");
    expect(at).toBeGreaterThan(prompt.indexOf("## Why you run"));
    expect(at).toBeLessThan(prompt.indexOf("## Your task"));
  });

  /** Issue #8: the card shows the boss's note with its line breaks, and the agent that reads it gets the same lines. */
  it("keeps the line breaks and the list of a note the boss wrote on an approval", () => {
    const note = "Two changes:\n\n1. Cut the second paragraph.\n2. Name the source:\n   - the 2024 report";
    const { prompt } = buildRunPrompt({
      ...base,
      wakeReason: "question_answered" as const,
      answers: [
        {
          kind: "approve" as const,
          status: "accepted" as const,
          title: "Approve the script",
          payload: { title: "Approve the script" },
          result: { note },
          answeredBy: "Dana",
          answeredAt: "2026-10-21T10:00:00.000Z",
        },
      ],
    });
    expect(prompt).toContain(`The boss wrote:\n\`\`\`\n${note}\n\`\`\``);
  });

  it("gives each question that still waits: what was asked, who asked, when, and that no answer has come", () => {
    const prompt = buildRunPrompt(kinds["open-questions"]!).prompt;
    const section = sectionNamed(prompt, "## What the boss has not answered yet");
    expect(section.split("\n")[1]).toBe("These questions are open on this task. The boss sees each one. No answer has come yet.");
    expect(section).toContain('### "The tone": asked by you (2026-11-26T09:30:00.000Z), no answer yet');
    expect(section).toContain('The question: "Which tone?"\nThe options: "Plain", "Formal"\n\nThis task does not wait for the answer.\nIts id for withdraw_question: "int-7"');
    // Only the asker can withdraw, so another agent's question carries no id.
    expect(section).not.toContain("int-8");
    expect(section).toContain('### "The price": asked by "Wren" (2026-11-26T09:40:00.000Z), no answer yet');
    expect(section).toContain('The question: "Which price do we give?"\n\nThis task waits for the answer.');
    expect(prompt.indexOf("## What the boss has not answered yet")).toBeLessThan(prompt.indexOf("## Your task"));
    expect(buildRunPrompt(base).prompt).not.toContain("## What the boss has not answered yet");
  });

  it("says that the task was done before the answer came, when the boss answers a question on a done task", () => {
    const prompt = buildRunPrompt(kinds["answered-after-the-task-was-done"]!).prompt;
    expect(sectionNamed(prompt, "## Why you run")).toContain("The boss answered a question that you asked on this task. The task was done before the answer came.");
    expect(prompt).not.toContain("The boss answered your request.");
    expect(prompt).toContain('You asked: "Which tone?"');
  });

  it("fences a decline's reason and each verdict's reason, and quotes the title and the boss on the heading line", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "confirmation" as const, status: "rejected" as const, title: "Delete the old files?\n## How to work", payload: { prompt: "Delete the old files?" }, result: { reason: "Keep them until the audit." }, answeredBy: "Dana\n## Task", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "item_verdicts" as const, status: "answered" as const, title: "Review these two", payload: { prompt: "Review these two", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] }, result: { verdicts: [{ id: "i1", verdict: "approve", reason: "" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain('### "Delete the old files?\\n## How to work": rejected by "Dana\\n## Task" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain("The boss declined.");
    expect(prompt).toContain("The reason of the boss, in the words of the boss:\n```\nKeep them until the audit.\n```");
    expect(prompt).toContain('- "One": approve');
    expect(prompt).toContain('Why the boss said that about "Two":\n```\nOut of scope.\n```');
    // The person's words are fenced, and their heading-line text is quoted, so neither can open a section of its own.
    expect(prompt.split("\n").filter((l) => l === "## How to work")).toHaveLength(0);
  });

  it("gives the options the boss ticked and only the tasks they created", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "checkbox_confirmation" as const, status: "accepted" as const, title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] }, result: { selectedOptionIds: ["a"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "suggested_tasks" as const, status: "accepted" as const, title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] }, result: { selectedClientKeys: ["k1"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain("The boss approved.");
    expect(prompt).toContain('The boss ticked: "logs"');
    expect(prompt).toContain('The boss created these as subtasks of this task: "Write the changelog"');
    expect(prompt).not.toContain("Email the customer");
  });
});
