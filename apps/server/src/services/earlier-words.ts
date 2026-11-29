import { and, eq, isNull, like } from "drizzle-orm";
import { documentRevisions, documents, rules, type Database } from "@hindsight-os/db";
import { ANSWERS_DOCUMENT, ORGANIZATION_DEFAULT_RULES } from "@hindsight-os/shared";
import type { Logger } from "../log";

/**
 * The owner of an organization is "the boss" in each text that the product writes. An earlier version wrote "the
 * person". An install of that version holds rows with the earlier word, and each run prints them to an agent.
 *
 * This step runs at the start of the server. It changes a text only where the server wrote the text and nobody
 * changed it since:
 * - the title of the answers document of each function. The skills call the document by this title;
 * - the sentences that the server wrote into the current revision of that document. An earlier revision keeps its text;
 * - the default rule of an organization, while the active row holds the shipped text.
 *
 * A text of a team or of the boss keeps its words: a plan, a charter, a routine, a changed skill, a changed rule,
 * an answer. The server finds the answers document by its key, so a title that the step did not change breaks nothing.
 */
export const EARLIER_ANSWERS_TITLE = "What the person told the team";

/** Each sentence of the server in an answers document: as the earlier version wrote it, and as this version writes it. */
export const ANSWERS_SENTENCES: readonly (readonly [earlier: string, now: string])[] = [
  [`# ${EARLIER_ANSWERS_TITLE}\n`, `# ${ANSWERS_DOCUMENT.title}\n`],
  ["Each answer the person gave, under the question that asked for it. Newest last.", "Each answer the boss gave, under the question that asked for it. Newest last."],
  ["The person set it on the Start form.", "The boss set it on the Start form."],
  ["The team set it from the goal. The person did not change it.", "The team set it from the goal. The boss did not change it."],
  ["\nThe person left this empty. The lead decides it in the plan.", "\nThe boss left this empty. The lead decides it in the plan."],
  ["\nThe person left this empty. The team uses the default:", "\nThe boss left this empty. The team uses the default:"],
];

/** The text of each default rule as the earlier version wrote it, by the key of the rule. */
export const EARLIER_DEFAULT_RULE_TEXTS: Readonly<Record<string, string>> = {
  "what-a-person-decided": "Never write that a person approved, accepted or decided something. You know only what the person wrote.",
};

/** The body with each sentence of the server in the words of this version. The first line changes only as the first line. */
export function inTheWordsOfThisVersion(body: string): string {
  const [title, ...sentences] = ANSWERS_SENTENCES;
  let next = body.startsWith(title![0]) ? title![1] + body.slice(title![0].length) : body;
  for (const [earlier, now] of sentences) next = next.split(earlier).join(now);
  return next;
}

export interface FollowedWords {
  titles: number;
  bodies: number;
  rules: number;
}

/** The start of the server: each text that an earlier version wrote for the owner takes the word of this version. */
export async function followTheWordForTheOwner(db: Database, log: Pick<Logger, "info">): Promise<FollowedWords> {
  const answers = and(eq(documents.ownerKind, "pipeline"), eq(documents.key, ANSWERS_DOCUMENT.key));
  const titles = await db.update(documents).set({ title: ANSWERS_DOCUMENT.title }).where(and(answers, eq(documents.title, EARLIER_ANSWERS_TITLE))).returning({ id: documents.id });
  const current = await db
    .select({ id: documentRevisions.id, body: documentRevisions.body })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(answers, like(documentRevisions.body, "%person%")));
  let bodies = 0;
  for (const revision of current) {
    const body = inTheWordsOfThisVersion(revision.body);
    if (body === revision.body) continue;
    // The earlier body is part of the condition, so a revision that changed since the read keeps its text.
    bodies += (await db.update(documentRevisions).set({ body }).where(and(eq(documentRevisions.id, revision.id), eq(documentRevisions.body, revision.body))).returning({ id: documentRevisions.id })).length;
  }
  let changedRules = 0;
  for (const rule of ORGANIZATION_DEFAULT_RULES) {
    const earlier = EARLIER_DEFAULT_RULE_TEXTS[rule.key];
    if (!earlier || earlier === rule.text) continue;
    const rows = await db
      .update(rules)
      .set({ text: rule.text })
      .where(and(isNull(rules.businessFunctionId), eq(rules.source, "guardrail"), isNull(rules.act), eq(rules.status, "active"), eq(rules.text, earlier)))
      .returning({ id: rules.id });
    changedRules += rows.length;
  }
  const followed = { titles: titles.length, bodies, rules: changedRules };
  if (followed.titles + followed.bodies + followed.rules > 0) log.info("the texts of an earlier version now call the owner the boss", { ...followed });
  return followed;
}
