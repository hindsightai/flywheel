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
 * Pass the displayed items to omit empty, unstaged types on boards. History offers every declared type.
 */
export function workTabs(functions: readonly BusinessFunction[], pipelines: readonly Pipeline[], items?: readonly WorkProductListItem[]): WorkTab[] {
  const byPipeline = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline]));
  const typesWithWork = items && new Set(items.map((item) => item.type.id));
  const tabs: WorkTab[] = [];
  for (const fn of functions) {
    for (const type of fn.deliverableTypes) {
      const pipeline = type.pipelineId ? byPipeline.get(type.pipelineId) : undefined;
      const stages = [...(pipeline?.stages ?? [])].sort((a, b) => a.position - b.position);
      if (stages.length === 0 && typesWithWork && !typesWithWork.has(type.id)) continue;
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

const URL_ONLY = /^https?:\/\/\S+$/i;

/**
 * The one field line under the title on a card. A value that repeats the title says nothing, so the card skips it.
 * A bare link is the last choice: it shows only when no other value differs from the title.
 */
export function cardLine(rows: readonly { text: string }[], title: string): string | null {
  const same = (text: string) => text.trim().toLowerCase() === title.trim().toLowerCase();
  const differ = rows.filter((row) => !same(row.text));
  return (differ.find((row) => !URL_ONLY.test(row.text.trim())) ?? differ[0])?.text ?? null;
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

/** The readings the work product page shows: the newest reading of each measure, then each early reading of that measure, newest first. */
export function shownFacts(facts: readonly WorkProductFact[]): WorkProductFact[] {
  const byTime = [...facts].sort((a, b) => Date.parse(b.readAt) - Date.parse(a.readAt));
  return newestFacts(facts).flatMap((newest) => [newest, ...byTime.filter((fact) => fact.measureId === newest.measureId && fact.id !== newest.id && fact.early)]);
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

/** A stage as the next-stage rule reads it. */
type StageLike = { id: string; name: string; position: number; isTerminal: boolean };

/**
 * Where the work product goes when the tasks of its stage are done. Spec 2026-11-03, rules 4 and 6.
 *
 * One forward edge moves it to that stage. When that stage is the last one, a PRODUCES type goes out and a TRACKS
 * type closes. Two or more forward edges leave the choice to the stage owner. A stage with no forward edge is the
 * last one, so nothing follows it.
 */
export type NextStep<S extends StageLike = StageLike> = { kind: "moves"; stage: S } | { kind: "sendsOut"; stage: S } | { kind: "closes"; stage: S } | { kind: "ownerChooses" } | { kind: "nothing" };

export function nextStep<S extends StageLike>(stages: readonly S[], transitions: readonly { fromStageId: string; toStageId: string }[], currentStageId: string | null, isDeliverable: boolean): NextStep<S> {
  const current = stages.find((stage) => stage.id === currentStageId);
  if (!current || current.isTerminal) return { kind: "nothing" };
  const forward = transitions
    .filter((edge) => edge.fromStageId === current.id)
    .map((edge) => stages.find((stage) => stage.id === edge.toStageId))
    .filter((stage): stage is S => stage !== undefined && stage.position > current.position);
  if (forward.length === 0) return { kind: "nothing" };
  if (forward.length > 1) return { kind: "ownerChooses" };
  const stage = forward[0]!;
  const last = stage.isTerminal || !transitions.some((edge) => edge.fromStageId === stage.id && (stages.find((other) => other.id === edge.toStageId)?.position ?? -1) > stage.position);
  if (!last) return { kind: "moves", stage };
  return isDeliverable ? { kind: "sendsOut", stage } : { kind: "closes", stage };
}

/**
 * What a task's done does to its work product. Rule 4: the work product moves only when no other task of it is open.
 *
 * A task that is done or cancelled does nothing more. While other tasks are open, done waits for them.
 */
export type DoneEffect<S extends StageLike = StageLike> = NextStep<S> | { kind: "waitsForOthers"; count: number };

export function whatDoneDoes<S extends StageLike>(
  detail: { stage: { id: string } | null; type: { isDeliverable: boolean }; stages: readonly S[]; transitions: readonly { fromStageId: string; toStageId: string }[]; tasks: { items: readonly Pick<WorkProductTask, "id" | "status" | "stageId">[] }; sentOutAt: string | null; closedAt: string | null },
  taskId: string,
): DoneEffect<S> {
  const task = detail.tasks.items.find((candidate) => candidate.id === taskId);
  if ((task && !isOpenTask(task)) || detail.sentOutAt !== null || detail.closedAt !== null) return { kind: "nothing" };
  // Part E: a task in backlog for a later stage waits for that stage. Done does not wait for it.
  const waitsForItsStage = (candidate: Pick<WorkProductTask, "status" | "stageId">) => candidate.status === "backlog" && candidate.stageId !== null && candidate.stageId !== (detail.stage?.id ?? null);
  const others = detail.tasks.items.filter((candidate) => candidate.id !== taskId && isOpenTask(candidate) && !waitsForItsStage(candidate)).length;
  if (others > 0) return { kind: "waitsForOthers", count: others };
  return nextStep(detail.stages, detail.transitions, detail.stage?.id ?? null, detail.type.isDeliverable);
}

/**
 * The open work products of the dashboard's In progress list, in the order the owner reads them.
 *
 * A work product that waits on you comes first. Then the one furthest along its stages. Then the newest activity.
 */
export function inProgressOrder(items: readonly WorkProductListItem[]): WorkProductListItem[] {
  const waits = (item: WorkProductListItem) => (item.flags.waitingOnYou ? 0 : 1);
  return items.filter(isOpenWork).sort((a, b) => waits(a) - waits(b) || (b.stage?.position ?? -1) - (a.stage?.position ?? -1) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** One box of a function page strip: a stage, its count, and what in it needs attention. */
export interface StripBox {
  stage: PipelineStage;
  terminal: boolean;
  /** Open work products in the stage. The last box counts the ones that reached it in the last seven days. */
  count: number;
  waiting: boolean;
  blocked: number;
  working: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The strip of one type on the function page: a box per stage, in order. Spec 2026-11-03, section 4.
 *
 * A box counts the open work products in its stage. The last box counts the work products that went out or closed
 * in the seven days before `now`. Only the open boxes carry attention: waiting on you, blocked, being worked.
 */
export function stripBoxes(stages: readonly PipelineStage[], items: readonly WorkProductListItem[], now: number): StripBox[] {
  return [...stages]
    .sort((a, b) => a.position - b.position)
    .map((stage) => {
      if (stage.isTerminal) {
        const finished = items.filter((item) => {
          const at = item.sentOutAt ?? item.closedAt;
          return item.stage?.id === stage.id && at !== null && now - Date.parse(at) <= WEEK_MS;
        });
        return { stage, terminal: true, count: finished.length, waiting: false, blocked: 0, working: 0 };
      }
      const open = items.filter((item) => item.stage?.id === stage.id && isOpenWork(item));
      return {
        stage,
        terminal: false,
        count: open.length,
        waiting: open.some((item) => item.flags.waitingOnYou),
        blocked: open.filter((item) => item.flags.blocked).length,
        working: open.filter((item) => item.workingNow !== null).length,
      };
    });
}
