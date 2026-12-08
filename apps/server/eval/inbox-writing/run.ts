// Import the prompt builder from the checkout under evaluation.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type * as PromptModule from "../../src/runtime/prompt";
import type { PromptInput } from "../../src/runtime/prompt";

interface Scenario {
  id: string;
  subject: string;
  role: string;
  team: string;
  path: "reply" | "system" | "initiation" | "update" | "private";
  turns: [string, string][];
  facts: string;
  surface: string;
}

async function main() {
  const root = resolve(process.argv[2] ?? ".");
  const builderUrl = pathToFileURL(resolve(root, "apps/server/src/runtime/prompt/index.ts")).href;
  const { buildRunPrompt } = await import(builderUrl) as typeof PromptModule;
  const cases: Scenario[] = JSON.parse(await readFile(new URL("cases.json", import.meta.url), "utf8"));
  const slugs = ["asking-the-person-to-answer-or-approve", "starting-and-ending-a-task"];
  const skills = await Promise.all(slugs.map(async slug => {
    const file = await readFile(resolve(root, "packages/skills-catalog/skills", slug, "SKILL.md"), "utf8");
    const [, metadata, body] = file.split(/^---\s*$/m);
    if (!metadata || !body) throw new Error(`Invalid skill file for ${slug}`);
    const description = metadata.match(/^description: "?(.+?)"?$/m)?.[1];
    if (!description) throw new Error(`Missing description for ${slug}`);
    return { slug, description, body: body.trim() };
  }));

  for (const c of cases) {
    const thread = c.turns.map(([author, body], index) => ({
      author, body, createdAt: new Date(Date.UTC(2026, 11, 8, 9, index)).toISOString(),
    }));
    const latest = thread.at(-1);
    const request = { threadId: "fixture-thread", subject: c.subject, attemptId: "fixture-attempt" };
    const wakePayload: Record<string, unknown> = {};
    if (c.path === "reply") {
      if (!latest || latest.author !== "Boss") throw new Error(`Missing boss reply in ${c.id}`);
      wakePayload.requestThreadReplies = [{ ...request, body: latest.body }];
    }
    if (c.path === "system") {
      wakePayload.legacyRequests = [{ ...request, authorAttemptId: "fixture-attempt", payload: c.surface }];
    }
    const input: PromptInput = {
      agent: { name: c.role, slug: "fixture-role", title: c.role, charter: "You own this work for the team." },
      company: { name: c.team }, tools: "mcp", publicUrl: null,
      abilities: { readsWeb: false, runsCommands: false, fetchesFiles: false },
      task: {
        identifier: "DEMO-1", title: c.subject, description: c.facts,
        status: "in_progress", priority: 2, parent: null, children: [],
      },
      wakeReason: c.path === "reply" ? "question_answered" : "assigned", wakePayload,
      ...(c.path === "private" ? { privateTurns: thread.filter(turn => turn.author === "Boss")
        .map(turn => ({ id: "fixture-boss-turn", body: turn.body })) } : {}),
      thread, wakeComments: [], answers: [], skills,
      documents: [{ key: "surface", title: "Visible review surface", body: c.surface, source: "task" }],
    };
    const { systemPrompt, prompt } = buildRunPrompt(input);
    console.log(JSON.stringify({ id: c.id, systemPrompt, prompt }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
