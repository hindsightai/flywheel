import type { BusinessFunction, DeliverableField, DeliverableType, Pipeline, PipelineStage, WorkProductActivity, WorkProductFact, WorkProductListItem, WorkProductTask } from "@hindsight-os/shared";

/**
 * The pure parts of the Work page and the work product page. Spec 2026-11-03, section 4.
 *
 * A tab is one work product type of the team. A lane is one stage of that type, in order. A card is one work
 * product. The pages draw what these functions return, and the tests read them without a DOM.
 */

/** One type of the team, with the function that owns it and its stages in order. */
export interface WorkTab {
  type: DeliverableType;
  fn: BusinessFunction;
  /** The type's stages, first stage first. Empty for a type with no stages. */
  stages: PipelineStage[];
}

/** The chips over the lanes. Each one keeps the cards that pass it. */
export const WORK_FILTERS = ["all", "waiting", "blocked", "working"] as const;
export type WorkFilter = (typeof WORK_FILTERS)[number];

export interface WorkLane {
  /** The stage id, or `none` for the work products of a type with no stages. */
  key: string;
  stage: PipelineStage | null;
  terminal: boolean;
  cards: WorkProductListItem[];
}

/**
 * The tabs of a team: every type of its functions, in the order the functions and their types list them.
 *
 * A type with no stages and no work product has nothing to show, so it gets no tab.
 */
export function workTabs(functions: readonly BusinessFunction[], pipelines: readonly Pipeline[], items: readonly WorkProductListItem[]): WorkTab[] {
  const byPipeline = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline]));
  const typesWithWork = new Set(items.map((item) => item.type.id));
  const tabs: WorkTab[] = [];
  for (const fn of functions) {
    for (const type of fn.deliverableTypes) {
      const pipeline = type.pipelineId ? byPipeline.get(type.pipelineId) : undefined;
      const stages = [...(pipeline?.stages ?? [])].sort((a, b) => a.position - b.position);
      if (stages.length === 0 && !typesWithWork.has(type.id)) continue;
      tabs.push({ type, fn, stages });
    }
  }
  return tabs;
}

/** Does this work product pass the chip the person pressed? */
export function passesWork(item: WorkProductListItem, filter: WorkFilter): boolean {
  if (filter === "waiting") return item.flags.waitingOnYou;
  if (filter === "blocked") return item.flags.blocked;
  if (filter === "working") return item.workingNow !== null;
  return true;
}

/** True while the work product is not sent out and not closed. */
export const isOpenWork = (item: Pick<WorkProductListItem, "sentOutAt" | "closedAt">): boolean => item.sentOutAt === null && item.closedAt === null;

/**
 * One lane per stage of the type, in order, with the work products in each.
 *
 * Inside a lane the work product that waits on the person comes first, then a blocked one, then the rest, newest
 * first. A work product in a stage the type no longer has, or of a type with no stages, goes in a last lane.
 */
export function workLanes(stages: readonly PipelineStage[], items: readonly WorkProductListItem[]): WorkLane[] {
  const known = new Set(stages.map((stage) => stage.id));
  const lanes: WorkLane[] = stages.map((stage) => ({ key: stage.id, stage, terminal: stage.isTerminal, cards: sortCards(items.filter((item) => item.stage?.id === stage.id)) }));
  const loose = items.filter((item) => item.stage === null || !known.has(item.stage.id));
  if (loose.length > 0) lanes.push({ key: "none", stage: null, terminal: false, cards: sortCards(loose) });
  return lanes;
}

const rank = (item: WorkProductListItem): number => (item.flags.waitingOnYou ? 0 : item.flags.blocked ? 1 : 2);

function sortCards(cards: WorkProductListItem[]): WorkProductListItem[] {
  return [...cards].sort((a, b) => rank(a) - rank(b) || Date.parse(b.sentOutAt ?? b.updatedAt) - Date.parse(a.sentOutAt ?? a.updatedAt));
}

/** A field's name as a person reads it: `searches_a_month` reads "Searches a month". */
export function fieldLabel(name: string): string {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

/** A field value as one line of text. Null for a value with nothing to show. */
export function fieldText(value: unknown, kind: DeliverableField["kind"] | undefined, yes: string, no: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? yes : no;
  if (typeof value === "number") return kind === "money" ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : value.toLocaleString("en-US");
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (Array.isArray(value)) return value.length === 0 ? null : value.map(String).join(", ");
  return JSON.stringify(value);
}

/**
 * The type's fields with their values, in the order the type lists them, then any value the type does not list.
 *
 * The card shows the first row. The properties panel shows every row.
 */
export function fieldRows(fields: Record<string, unknown>, declared: readonly DeliverableField[], yes: string, no: string): { name: string; label: string; text: string }[] {
  const order = [...declared.map((field) => field.name), ...Object.keys(fields).filter((name) => !declared.some((field) => field.name === name))];
  const rows: { name: string; label: string; text: string }[] = [];
  for (const name of order) {
    const text = fieldText(fields[name], declared.find((field) => field.name === name)?.kind, yes, no);
    if (text !== null) rows.push({ name, label: fieldLabel(name), text });
  }
  return rows;
}

/** The newest reading of each measure, newest first. */
export function newestFacts(facts: readonly WorkProductFact[]): WorkProductFact[] {
  const seen = new Set<string>();
  const out: WorkProductFact[] = [];
  for (const fact of [...facts].sort((a, b) => Date.parse(b.readAt) - Date.parse(a.readAt))) {
    if (seen.has(fact.measureId)) continue;
    seen.add(fact.measureId);
    out.push(fact);
  }
  return out;
}

/** Where a stage of the stage bar stands: before the current stage, the current stage, or after it. */
export type StageStep = "done" | "current" | "later";

/**
 * The stage bar: each stage, where it stands, and when the work product last entered it.
 *
 * The activity is newest first. A `created`, `moved` or `sent_back` event names the stage it went into. A work
 * product with no stage has every stage later.
 */
export function stageSteps(stages: readonly { id: string }[], currentId: string | null, activity: readonly WorkProductActivity[]): { id: string; step: StageStep; enteredAt: string | null }[] {
  const index = stages.findIndex((stage) => stage.id === currentId);
  return stages.map((stage, position) => {
    const entered = activity.find((event) => event.toStage?.id === stage.id && event.kind !== "fields_changed");
    const step: StageStep = index === -1 ? "later" : position < index ? "done" : position === index ? "current" : "later";
    return { id: stage.id, step, enteredAt: entered?.createdAt ?? null };
  });
}

/** A task that is not done and not cancelled. */
export const isOpenTask = (task: Pick<WorkProductTask, "status">): boolean => task.status !== "done" && task.status !== "cancelled";

/**
 * The tasks under the stage each one served, in stage order, oldest task first.
 *
 * A task with no stage, or with a stage the type no longer has, goes in a last group with a null stage.
 */
export function tasksByStage<S extends { id: string }>(stages: readonly S[], tasks: readonly WorkProductTask[]): { stage: S | null; tasks: WorkProductTask[] }[] {
  const ordered = [...tasks].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const known = new Set(stages.map((stage) => stage.id));
  const groups: { stage: S | null; tasks: WorkProductTask[] }[] = [];
  for (const stage of stages) {
    const mine = ordered.filter((task) => task.stageId === stage.id);
    if (mine.length > 0) groups.push({ stage, tasks: mine });
  }
  const loose = ordered.filter((task) => task.stageId === null || !known.has(task.stageId));
  if (loose.length > 0) groups.push({ stage: null, tasks: loose });
  return groups;
}
