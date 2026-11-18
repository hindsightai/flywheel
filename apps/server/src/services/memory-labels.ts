import { and, eq, inArray } from "drizzle-orm";
import { businessFunctions, experiments, hypotheses, measures, type Executor } from "@hindsight-os/db";
import type { EntityLabelGroup } from "@hindsight-os/hindsight-client";
import { pacingOf, type HypothesisStatus, type PacingSettings } from "@hindsight-os/shared";
import { findCompanyById } from "../repos/companies";

/**
 * PRD 4.15.2: the entity label groups of a team bank. Hindsight reads each retained fact and gives it the values of
 * these groups that fit. Each group has `tag: true`, so each value it gives is also a tag, `<key>:<value>`. Each key
 * is also a key of a static tag, so one filter finds both kinds of fact.
 */

const DAY_MS = 86_400_000;

export interface LabelHypothesis {
  slug: string;
  title: string;
  expected: Record<string, unknown>;
  status: HypothesisStatus;
  decidedOn: string | null;
}
export interface LabelMeasure {
  key: string;
  name: string;
  unit: string;
  fromName: string;
}
export interface LabelTest {
  choiceField: string;
  values: readonly string[];
  question: string;
  status: "running" | "kept" | "dropped";
  /** The day of the decision. Null for a running test. */
  decidedOn: string | null;
}

const OPEN: readonly HypothesisStatus[] = ["proposed", "testing"];

const EFFECTS = [
  { value: "helped", description: "The fact says that the work or the change moved the measure toward the goal of the team." },
  { value: "hurt", description: "The fact says that the work or the change moved the measure away from the goal of the team." },
  { value: "no-change", description: "The fact says that the work or the change did not move the measure." },
];
const CAUSES = [
  { value: "our-work", description: "The fact says that work of the team caused the change in the measure." },
  { value: "outside-event", description: "The fact says that an event outside the team caused the change in the measure." },
  { value: "seasonal", description: "The fact says that the time of year or the day of the week caused the change in the measure." },
  { value: "channel-change", description: "The fact says that a change of the platform or the channel caused the change in the measure." },
];

/** The words of the expected effect of a hypothesis, such as "up, ten percent, by 2026-12-15". */
function expectedWords(expected: Record<string, unknown>): string {
  const parts = ["direction", "size", "showsBy"].map((key) => expected[key]).filter((value): value is string => typeof value === "string" && value.trim() !== "");
  return parts.length > 0 ? parts.join(", ") : "not given";
}

/**
 * The five groups of PRD 4.15.2, in this order: hypothesis, measure, choice, effect, cause. `hypothesis` holds the
 * open hypotheses and those decided in the last `decisionWindowDays`. `choice` holds `<field>=<value>` for both
 * values of each test that runs or was decided in that window. Measure keys and choice values are in lower case,
 * because Hindsight compares labels in lower case.
 */
export function labelsOf(input: { hypotheses: readonly LabelHypothesis[]; measures: readonly LabelMeasure[]; tests: readonly LabelTest[] }, today: string, settings: Pick<PacingSettings, "decisionWindowDays">): EntityLabelGroup[] {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - settings.decisionWindowDays * DAY_MS).toISOString().slice(0, 10);
  const recent = (decidedOn: string | null) => decidedOn !== null && decidedOn >= since;
  const shownHypotheses = input.hypotheses.filter((h) => OPEN.includes(h.status) || recent(h.decidedOn));
  const shownTests = input.tests.filter((test) => test.status === "running" || recent(test.decidedOn));
  const group = (key: string, description: string, values: EntityLabelGroup["values"], type: EntityLabelGroup["type"] = "multi-values"): EntityLabelGroup => ({ key, description, type, values, optional: true, tag: true });
  return [
    group(
      "hypothesis",
      "The hypothesis of the team that the fact gives evidence for or against.",
      shownHypotheses.map((h) => ({ value: h.slug, description: `${h.title}. Expected effect: ${expectedWords(h.expected)}.` })),
    ),
    group(
      "measure",
      "The measure of the team that the fact names or speaks to.",
      [...new Map(input.measures.map((m) => [m.key.toLowerCase(), { value: m.key.toLowerCase(), description: `${m.name}: ${m.unit}${m.fromName ? `, read from ${m.fromName}` : ""}.` }])).values()],
    ),
    group(
      "choice",
      "The value of a choice that a test of the team compares, when the fact names it.",
      shownTests.flatMap((test) => test.values.map((value) => ({ value: `${test.choiceField}=${value}`.toLowerCase(), description: `A value of the test: ${test.question}` }))),
    ),
    group("effect", "The fact says that a piece of work or a change moved a measure toward the goal of the team, away from it, or not at all.", EFFECTS.map((v) => ({ ...v })), "value"),
    group("cause", "The fact names a reason for a change in a measure.", CAUSES.map((v) => ({ ...v }))),
  ];
}

/**
 * The groups of one team from its rows. The window is the longest `decisionWindowDays` of the team's functions, so a
 * decision stays in the list for as long as any function of the team compares it.
 */
export async function labelsOfTeam(db: Executor, companyId: string, teamId: string, now: Date): Promise<EntityLabelGroup[]> {
  const fns = await db.select({ id: businessFunctions.id, pacing: businessFunctions.pacing }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, teamId)));
  const ids = fns.map((fn) => fn.id);
  const organization = (await findCompanyById(db, companyId))?.pacing;
  const decisionWindowDays = Math.max(pacingOf({}, organization).decisionWindowDays, ...fns.map((fn) => pacingOf(fn.pacing, organization).decisionWindowDays));
  const ofTeam = await db
    .select({ slug: hypotheses.slug, title: hypotheses.title, expected: hypotheses.expected, status: hypotheses.status, decidedOn: hypotheses.decidedOn })
    .from(hypotheses)
    .where(and(eq(hypotheses.companyId, companyId), eq(hypotheses.teamId, teamId)))
    .orderBy(hypotheses.createdAt, hypotheses.id);
  const declared = ids.length > 0 ? await db.select({ key: measures.key, name: measures.name, unit: measures.unit, fromName: measures.fromName }).from(measures).where(inArray(measures.businessFunctionId, ids)).orderBy(measures.createdAt, measures.id) : [];
  const tests =
    ids.length > 0
      ? await db
          .select({ choiceField: experiments.choiceField, values: experiments.values, question: experiments.question, status: experiments.status, updatedAt: experiments.updatedAt })
          .from(experiments)
          .where(and(eq(experiments.companyId, companyId), inArray(experiments.businessFunctionId, ids)))
          .orderBy(experiments.createdAt, experiments.id)
      : [];
  return labelsOf(
    {
      hypotheses: ofTeam,
      measures: declared,
      // A decided test keeps no day of its own. Its last update is the decision.
      tests: tests.map((test) => ({ choiceField: test.choiceField, values: test.values, question: test.question, status: test.status, decidedOn: test.status === "running" ? null : test.updatedAt.toISOString().slice(0, 10) })),
    },
    now.toISOString().slice(0, 10),
    { decisionWindowDays },
  );
}
