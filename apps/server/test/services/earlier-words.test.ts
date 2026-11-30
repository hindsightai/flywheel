import { and, eq } from "drizzle-orm";
import { documentRevisions, documents, rules } from "@hindsight-os/db";
import { ANSWERS_DOCUMENT, ORGANIZATION_DEFAULT_RULES } from "@hindsight-os/shared";
import { ANSWERS_SENTENCES, EARLIER_ANSWERS_TITLE, EARLIER_DEFAULT_RULE_TEXTS, followTheWordForTheOwner, inTheWordsOfThisVersion } from "../../src/services/earlier-words";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "earlierwords" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const boss = () => ({ kind: "user" as const, id: ctx.operator.id });
const quiet = { info: () => {} } as never;
const start = () => followTheWordForTheOwner(ctx.db, quiet);

/** A section that an install of an earlier version wrote for a field the boss left empty. This version writes none. */
const LEFT_EMPTY = "## Shorts, long form or both?\nThe boss left this empty. The team uses the default: Shorts and long form.";

/** The answers document of a new function, as this version writes it. */
async function anAnswersDocument() {
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/solutions/run-a-youtube-channel/instantiate`, { name: "Example channel" });
  expect(res.status).toBe(201);
  const [row] = await ctx.db
    .select({ id: documents.id, title: documents.title, revisionId: documentRevisions.id, body: documentRevisions.body })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.key, ANSWERS_DOCUMENT.key)));
  return row!;
}

/** Puts the words of the earlier version into the rows, as an install of that version holds them. */
async function asTheEarlierVersionWroteIt(row: { id: string; revisionId: string; body: string }): Promise<string> {
  let body = row.body;
  for (const [earlier, now] of ANSWERS_SENTENCES) body = body.split(now).join(earlier);
  await ctx.db.update(documents).set({ title: EARLIER_ANSWERS_TITLE }).where(eq(documents.id, row.id));
  await ctx.db.update(documentRevisions).set({ body }).where(eq(documentRevisions.id, row.revisionId));
  return body;
}

const defaultRule = async () => (await ctx.services.rules.list(companyId)).filter((rule) => rule.businessFunctionId === null && rule.act === null && rule.status === "active");

describe("the texts of an earlier version, at the start of the server", () => {
  it("writes the answers document of a new function in the words of this version, so the step finds nothing", async () => {
    const row = await anAnswersDocument();
    expect(row.title).toBe("What the boss told the team");
    expect(row.body.startsWith("# What the boss told the team\n\nEach answer the boss gave, under the question that asked for it. Newest last.")).toBe(true);
    expect(row.body).not.toMatch(/\b[Tt]he person\b/);
    expect(await start()).toEqual({ titles: 0, bodies: 0, rules: 0 });
  });

  it("gives the answers document of an earlier install the title and the sentences of this version, 1 time", async () => {
    const made = await anAnswersDocument();
    const row = { ...made, body: `${made.body}\n\n${LEFT_EMPTY}` };
    const earlier = await asTheEarlierVersionWroteIt(row);
    expect(earlier).toContain("# What the person told the team\n");
    expect(earlier).toContain("The person left this empty.");
    expect(await start()).toMatchObject({ titles: 1, bodies: 1 });
    const [after] = await ctx.db.select({ title: documents.title, body: documentRevisions.body }).from(documents).innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId)).where(eq(documents.id, row.id));
    expect(after).toEqual({ title: row.title, body: row.body });
    expect(await start()).toEqual({ titles: 0, bodies: 0, rules: 0 });
  });

  it("keeps a title that somebody changed, and keeps the words of an answer", async () => {
    const row = await anAnswersDocument();
    await ctx.db.update(documents).set({ title: "What I told the team" }).where(eq(documents.id, row.id));
    const answer = "## Who do we write for?\nWrite for the person who buys the tool. The person left this empty is my own sentence.";
    await ctx.db.update(documentRevisions).set({ body: `${row.body}\n\n${answer}` }).where(eq(documentRevisions.id, row.revisionId));
    expect(await start()).toEqual({ titles: 0, bodies: 0, rules: 0 });
    expect(inTheWordsOfThisVersion(`# Notes\n\n# ${EARLIER_ANSWERS_TITLE}\n\n${answer}`)).toBe(`# Notes\n\n# ${EARLIER_ANSWERS_TITLE}\n\n${answer}`);
  });

  it("gives the default rule of an earlier install the text of this version, while nobody changed it", async () => {
    await anAnswersDocument();
    const [rule] = await defaultRule();
    expect(rule!.text).toBe(ORGANIZATION_DEFAULT_RULES[0]!.text);
    await ctx.db.update(rules).set({ text: EARLIER_DEFAULT_RULE_TEXTS["what-a-person-decided"]! }).where(eq(rules.id, rule!.id));
    expect(await start()).toEqual({ titles: 0, bodies: 0, rules: 1 });
    expect((await defaultRule()).map((one) => [one.id, one.text])).toEqual([[rule!.id, "Never write that the boss approved, accepted or decided something. You know only what the boss wrote."]]);
  });

  it("keeps the text of a default rule that the boss changed", async () => {
    await anAnswersDocument();
    const [rule] = await defaultRule();
    await ctx.services.rules.change(companyId, rule!.id, { text: "Never write what a person decided. Quote my words.", reason: "My own words" }, boss());
    expect(await start()).toEqual({ titles: 0, bodies: 0, rules: 0 });
    expect((await defaultRule()).map((one) => one.text)).toEqual(["Never write what a person decided. Quote my words."]);
  });
});
