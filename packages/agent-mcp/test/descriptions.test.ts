import { z } from "zod";
import { CATALOG } from "../src/catalog";
import { orderIn, sentencesOf, tokensOf } from "./description-check";

/** The tools whose description still holds an order. A change that takes the orders out of a tool takes the tool out of this list. */
const NOT_YET: readonly string[] = [
  "create_task", "update_task", "create_work_product", "move_work_product", "record_review", "stop_work_product",
  "write_deliverable", "report_progress", "upsert_document", "attach_file", "hand_over", "request_review",
  "block_task", "reassign_task", "hire_agent", "retire_agent", "ask_user_questions", "request_approval",
  "request_credential", "request_access", "list_connections", "create_project",
  "propose_rule", "write_plan", "request_plan_approval", "set_goal", "decide_team_test", "change_scheduled_work",
  "read_team_page", "search_team_pages", "keep_team_page", "suggest_connection", "record_reading", "record_lookback",
  "recall", "use_skill", "record_reflection", "list_deliverable_types", "declare_deliverable_type", "list_routines",
  "delete_routine", "declare_measure", "set_target", "set_cadence", "start_experiment", "list_skills",
  "get_skill",
];

type Tool = (typeof CATALOG)[number];
const ordersOf = (tool: Tool): string[] => {
  const tokens = tokensOf(z.object(tool.input));
  return sentencesOf(tool.description).flatMap((sentence, index) => {
    const why = orderIn(sentence, tokens, index === 0);
    return why ? [`${tool.name}: ${sentence} (${why})`] : [];
  });
};

describe("a tool description says what the call does", () => {
  it("holds no order, outside the list of tools that are not done yet", () => {
    expect(CATALOG.filter((tool) => !NOT_YET.includes(tool.name)).flatMap(ordersOf)).toEqual([]);
  });

  it("has a list that only gets shorter: each tool of the list is a tool, and still holds an order", () => {
    const names = new Set(CATALOG.map((tool) => tool.name));
    expect(NOT_YET.filter((name) => !names.has(name))).toEqual([]);
    expect(CATALOG.filter((tool) => NOT_YET.includes(tool.name) && ordersOf(tool).length === 0).map((tool) => tool.name)).toEqual([]);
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

describe("the check of 1 sentence", () => {
  const tokens = new Set(["taskId", "reason", "needsPerson"]);

  it("accepts the sentence that says what the call does", () => {
    expect(orderIn("Cancel an open task.", tokens, true)).toBeNull();
  });

  it("accepts a fact about the server, the task or the person", () => {
    expect(orderIn("The rules decide whether a person approves first.", tokens, false)).toBeNull();
    expect(orderIn("You are woken when the person decides.", tokens, false)).toBeNull();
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
    expect(orderIn("The person answers; say in your comment that you wait.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("That task is yours: do its work, then mark it done.", tokens, false)).toMatch(/starts with an order/);
  });

  it("refuses an order after \"If\" or \"When\" and a comma", () => {
    expect(orderIn("If you wait on another agent, find its task.", tokens, false)).toMatch(/starts with an order/);
    expect(orderIn("When a person must approve, the answer says so.", tokens, false)).toBeNull();
  });

  it("refuses a sentence that says what to do before another act", () => {
    expect(orderIn("The list helps before you write a skill.", tokens, false)).toMatch(/before you/);
  });
});
