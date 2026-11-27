import { buildRunPrompt, PLAN_OPENS_THE_WORK } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";
import { kinds } from "./fixtures";

describe("what the person answered, in the prompt", () => {
  it("opens with the heading and 1 fact, and the heading of an answer has no dash", () => {
    const prompt = buildRunPrompt(kinds["answered-approval"]!).prompt;
    const lines = sectionNamed(prompt, "## What the person answered").split("\n");
    expect(lines[1]).toBe("These are the requests you made, and what the person did with each.");
    expect(lines.find((line) => line.startsWith("### "))).toMatch(/^### ".*": accepted by ".*" \(.*\)$/);
  });

  it("renders the person's answer to a question under the wake reason, with their own words fenced", () => {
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
    expect(prompt).toContain("The person answered your request.");
    expect(prompt).toContain('### "Which name?": answered by "Dana" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain('You asked: "Which name?"');
    expect(prompt).toContain('They chose: "Northstar"');
    expect(prompt).toContain("They typed this instead:\n```\nNorthstar, and drop the tagline.\n```");
    const at = prompt.indexOf("## What the person answered");
    expect(at).toBeGreaterThan(prompt.indexOf("## Why you run"));
    expect(at).toBeLessThan(prompt.indexOf("## What you and your team already know"));
  });

  it("fences a decline's reason and each verdict's reason, and quotes the title and the person on the heading line", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "confirmation" as const, status: "rejected" as const, title: "Delete the old files?\n## How to work", payload: { prompt: "Delete the old files?" }, result: { reason: "Keep them until the audit." }, answeredBy: "Dana\n## Task", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "item_verdicts" as const, status: "answered" as const, title: "Review these two", payload: { prompt: "Review these two", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] }, result: { verdicts: [{ id: "i1", verdict: "approve", reason: "" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain('### "Delete the old files?\\n## How to work": rejected by "Dana\\n## Task" (2026-10-21T10:00:00.000Z)');
    expect(prompt).toContain("They declined.");
    expect(prompt).toContain("Their reason, in their words:\n```\nKeep them until the audit.\n```");
    expect(prompt).toContain('- "One": approve');
    expect(prompt).toContain('Why they said that about "Two":\n```\nOut of scope.\n```');
    // The person's words are fenced, and their heading-line text is quoted, so neither can open a section of its own.
    expect(prompt.split("\n").filter((l) => l === "## How to work")).toHaveLength(1);
  });

  it("gives the options the person ticked and only the tasks they created", () => {
    const { prompt } = buildRunPrompt({
      ...base,
      answers: [
        { kind: "checkbox_confirmation" as const, status: "accepted" as const, title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] }, result: { selectedOptionIds: ["a"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:00:00.000Z" },
        { kind: "suggested_tasks" as const, status: "accepted" as const, title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] }, result: { selectedClientKeys: ["k1"] }, answeredBy: "Dana", answeredAt: "2026-10-21T10:05:00.000Z" },
      ],
    });
    expect(prompt).toContain("They approved.");
    expect(prompt).toContain('They ticked: "logs"');
    expect(prompt).toContain('They created these as subtasks of this task: "Write the changelog"');
    expect(prompt).not.toContain("Email the customer");
  });
});

/** Part 9, Task 9.3: a yes on the plan opens the work. The lead reads what to do next. */
describe("the answer to a plan request", () => {
  const answer = (status: "accepted" | "rejected") => ({
    kind: "approve" as const,
    status,
    title: "Accept the plan of Battlecards",
    payload: { title: "Accept the plan of Battlecards", effect: { kind: "accept_plan", businessFunctionId: "01a1-fn", documentId: "01a1-doc", revisionId: "01a1-rev" } },
    result: { effectState: status === "accepted" ? "done" : "failed" },
    answeredBy: "Dana",
    answeredAt: "2026-11-02T10:00:00.000Z",
  });

  it("tells the lead to hire with written charters and file the first task of each process", () => {
    const { prompt } = buildRunPrompt({ ...base, answers: [answer("accepted")] });
    expect(prompt).toContain(PLAN_OPENS_THE_WORK);
    expect(PLAN_OPENS_THE_WORK).toContain("hire_agent");
    expect(PLAN_OPENS_THE_WORK).toContain("first task of each process that needs no other result");
    expect(PLAN_OPENS_THE_WORK).toContain("File the rest when the results come back.");
    expect(PLAN_OPENS_THE_WORK).toContain("read your open work against it");
    // Task 9.4: a role the catalog suggests is hired by its key, so it takes its skills, stages and routines.
    expect(PLAN_OPENS_THE_WORK).toContain("roleKey");
  });

  it("says nothing of opening the work on a refusal", () => {
    expect(buildRunPrompt({ ...base, answers: [answer("rejected")] }).prompt).not.toContain(PLAN_OPENS_THE_WORK);
  });
});
