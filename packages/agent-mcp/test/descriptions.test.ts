import { z } from "zod";
import { CATALOG } from "../src/catalog";
import { orderIn, sentencesOf, tokensOf } from "./description-check";

type Tool = (typeof CATALOG)[number];
const ordersOf = (tool: Tool): string[] => {
  const tokens = tokensOf(z.object(tool.input));
  return sentencesOf(tool.description).flatMap((sentence, index) => {
    const why = orderIn(sentence, tokens, index === 0);
    return why ? [`${tool.name}: ${sentence} (${why})`] : [];
  });
};

describe("a tool description says what the call does", () => {
  it("holds no order", () => {
    expect(CATALOG.flatMap(ordersOf)).toEqual([]);
  });

  it("holds no order in the text of an argument", () => {
    const found: string[] = [];
    for (const tool of CATALOG) {
      const tokens = tokensOf(z.object(tool.input));
      for (const [key, schema] of Object.entries(tool.input)) {
        for (const sentence of sentencesOf((schema as z.ZodType).description ?? "")) {
          const why = orderIn(sentence, tokens, false);
          if (why) found.push(`${tool.name}.${key}: ${sentence} (${why})`);
        }
      }
    }
    expect(found).toEqual([]);
  });
});

describe("a tool whose text the boss reads", () => {
  const READ_BY_THE_PERSON = ["cancel_task", "suggest_tasks", "request_review", "block_task", "hire_agent", "retire_agent", "create_team", "create_function", "install_catalog_entry", "ask_user_questions", "request_approval", "propose_rule", "change_testing", "change_pacing", "propose_north_star_change", "propose_hypothesis", "decide_hypothesis", "set_goal", "change_goal", "decide_goal", "schedule_work", "write_skill", "edit_skill"];

  /** A limit of 1 sentence made an agent compress the reason, and the person could not read it. */
  it("gives no limit of 1 sentence to a reason that the boss reads", () => {
    const short = CATALOG.filter((tool) => READ_BY_THE_PERSON.includes(tool.name) && tool.description.includes("in one sentence")).map((tool) => tool.name);
    expect(short).toEqual([]);
  });

  it.each(READ_BY_THE_PERSON)("%s gives the skill that holds the rules for that text", (name) => {
    const tool = CATALOG.find((candidate) => candidate.name === name)!;
    expect(tool.description).toMatch(/ The boss reads [^.]+\. The section "Text that the boss reads" of the skill writing-for-a-reader applies to that text\./);
  });
});

describe("the check of 1 sentence", () => {
  const tokens = new Set(["taskId", "reason", "needsPerson"]);

  it("accepts the sentence that says what the call does", () => {
    expect(orderIn("Cancel an open task.", tokens, true)).toBeNull();
  });

  it("accepts a fact about the server, the task or the boss", () => {
    expect(orderIn("The rules decide whether the boss approves first.", tokens, false)).toBeNull();
    expect(orderIn("You are woken when the boss decides.", tokens, false)).toBeNull();
    expect(orderIn("Then the refusal says so.", tokens, false)).toBeNull();
    expect(orderIn("The plan task is never the parent of work that gives no parent.", tokens, false)).toBeNull();
  });

  it("accepts a sentence that says what an argument is, when it gives an argument of the tool", () => {
    expect(orderIn("Give reason: 1 sentence on what stops the work.", tokens, false)).toBeNull();
    expect(orderIn("Omit taskId for your own task.", tokens, false)).toBeNull();
    expect(orderIn("Give half the new work each value.", tokens, false)).toMatch(/gives no argument/);
  });

  it("accepts the tool of a related job in 1 form only, and only for a tool of the catalog", () => {
    expect(orderIn("To cancel a task that another agent created, use cancel_task.", tokens, false)).toBeNull();
    expect(orderIn("To cancel it, use cancel_everything.", tokens, false)).toMatch(/no tool/);
    expect(orderIn("Use cancel_task for a task of another agent.", tokens, false)).toMatch(/starts with an order/);
  });

  it("refuses an order at the start of a sentence, also after the sentence that says what the call does", () => {
    expect(orderIn("Read the deliverable first.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("Do not block the task for it.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("Never ask about your workspace.", tokens, true)).toMatch(/starts with an order/);
    expect(orderIn("Then close the task with update_task.", tokens, false)).toMatch(/starts with an order/);
  });

  it("refuses an order after a colon, after a semicolon and after \"then\"", () => {
    expect(orderIn("The answer says so: then open the work.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("The boss answers; say in your comment that you wait.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("That task is yours: do its work, then mark it done.", tokens, false)).toMatch(/starts with an order/);
  });

  it("refuses an order after \"If\" or \"When\" and a comma", () => {
    expect(orderIn("If you wait on another agent, find its task.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("When the boss must approve, the answer says so.", tokens, false)).toBeNull();
  });

  it("refuses a sentence that says what to do before another act", () => {
    expect(orderIn("The list helps before you write a skill.", tokens, false)).toMatch(/before you/);
  });
});
