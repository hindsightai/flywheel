import { eq } from "drizzle-orm";
import { rules } from "@hindsight-os/db";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Part C: a rule has a scope, a check, a count and the person's words.
 *
 * A change writes a new row. So the new row must copy these six columns, or an edit, an accept or a drop loses them.
 */
let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });

const PART_C = { stageKey: "make", roleKey: "editor", checkQuestion: "Is the intro under ten seconds?" };

/** Write the scope and the check on a row. */
async function withPartC(id: string): Promise<void> {
  await ctx.db.update(rules).set(PART_C).where(eq(rules.id, id));
}

async function rowOf(id: string) {
  const [row] = await ctx.db.select().from(rules).where(eq(rules.id, id));
  return row!;
}

const partCOf = (row: Awaited<ReturnType<typeof rowOf>>) => ({
  stageKey: row.stageKey,
  roleKey: row.roleKey,
  checkQuestion: row.checkQuestion,
});

describe("replaceWithin", () => {
  it("gives a new rule no scope and no check", async () => {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Keep the intro short." }, person());
    expect(partCOf(await rowOf(rule.id))).toEqual({ stageKey: null, roleKey: null, checkQuestion: null });
    expect(rule).toMatchObject({ stageKey: null, roleKey: null, checkQuestion: null });
  });

  it("keeps the scope and the check on an edit and a drop", async () => {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Keep the intro short." }, person());
    await withPartC(rule.id);

    const edited = await ctx.services.rules.change(companyId, rule.id, { text: "Keep the intro under ten seconds." }, person());
    expect(partCOf(await rowOf(edited.id))).toEqual(PART_C);
    expect(edited).toMatchObject(PART_C);

    const dropped = await ctx.services.rules.drop(companyId, edited.id, person());
    expect(partCOf(await rowOf(dropped.id))).toEqual(PART_C);
  });

  it("keeps the scope and the check on an accept", async () => {
    const proposed = await ctx.db.transaction((tx) =>
      ctx.services.rules.createWithin(tx, companyId, { businessFunctionId: null, text: "Keep the intro short.", reason: "The person said it twice.", act: null, setting: null, source: "proposed", status: "proposed" }, person()),
    );
    await withPartC(proposed.id);

    const accepted = await ctx.db.transaction((tx) => ctx.services.rules.acceptWithin(tx, companyId, proposed.id, person()));
    expect(accepted.status).toBe("active");
    expect(partCOf(await rowOf(accepted.id))).toEqual(PART_C);
  });
});
