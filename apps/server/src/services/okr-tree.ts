import type { Database, Executor } from "@hindsight-os/db";
import { GoalCreate, ObjectiveDecision, slugify, type Actor, type KeyResultCreate, type OkrTreeDraft, type OkrTreeResult } from "@hindsight-os/shared";
import { NotFoundError, ValidationError } from "../errors";
import { lockCompany } from "../repos/companies";
import { deleteGoals, findGoal, findGoalBySlug, listSubtreeGoals } from "../repos/goals";
import { updateProject } from "../repos/projects";
import type { EvidenceService } from "./evidence";
import type { GoalService } from "./goals";
import type { KeyResultService } from "./key-results";
import type { OrientationService } from "./orientation";

export interface OkrTreeServiceDeps {
  db: Database;
  goals: Pick<GoalService, "createWithin" | "patchWithin" | "get" | "subtree">;
  keyResults: Pick<KeyResultService, "replaceWithin">;
  orientation: Pick<OrientationService, "find" | "onDraft">;
  /**
   * The one check no shape can make: a finding id is this company's finding and an assumption id this company's
   * assumption. The lists are read once and asked of every basis on the tree, rather than a lookup a leaf.
   */
  evidence: Pick<EvidenceService, "listFindings" | "listAssumptions">;
}

/**
 * How the decision the Chief made about the Boss's words is carried, since there is no column for it.
 *
 * The root objective's `description` is exactly `Decision: <decision>` on its first line, then the note (which may
 * be empty) from the second line on. `describeDecision` is the only writer and `decisionOf` the only reader, so the
 * web never parses it by hand and a change of format is a change in one file.
 *
 * A **sub-objective's** description is its `why`, as plain text with no prefix at all: a node's reason for being on
 * the tree is the whole of what it has to say, and wrapping one sentence in a header would only invite a parser.
 */
const DECISION_PREFIX = "Decision: ";

export function describeDecision(decision: ObjectiveDecision, note: string): string {
  const trimmed = note.trim();
  return trimmed ? `${DECISION_PREFIX}${decision}\n${trimmed}` : `${DECISION_PREFIX}${decision}`;
}

/** The decision back out of a root objective's description, or null when the description is not one of ours. */
export function decisionOf(description: string): { decision: ObjectiveDecision; note: string } | null {
  const lines = description.split("\n");
  const first = lines[0] ?? "";
  if (!first.startsWith(DECISION_PREFIX)) return null;
  const parsed = ObjectiveDecision.safeParse(first.slice(DECISION_PREFIX.length).trim());
  if (!parsed.success) return null;
  return { decision: parsed.data, note: lines.slice(1).join("\n").trim() };
}

/** A slug for a goal of the tree that no goal of the company has yet: the title's words, numbered when they are taken. */
export async function freeSlug(tx: Executor, companyId: string, title: string): Promise<string> {
  const base = slugify(title) || "objective";
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? base : `${base.slice(0, 60)}-${n}`;
    if (!(await findGoalBySlug(tx, companyId, candidate))) return candidate;
  }
}

/** A sub-objective as the request carries it, at either level: the leaf shape has no `children` key at all. */
interface DraftNode {
  title: string;
  why: string;
  keyResults?: readonly KeyResultCreate[] | undefined;
  children?: readonly DraftNode[] | undefined;
}

/** One sub-objective of the posted tree, with the path the request used for it, so a refusal can name the field. */
interface PostedNode {
  path: string;
  title: string;
  why: string;
  keyResults: readonly KeyResultCreate[];
  children: readonly PostedNode[];
}

/** The posted children as a tree of `PostedNode`, each carrying a `children.0.children.1`-shaped path. */
function posted(children: readonly DraftNode[], prefix: string): PostedNode[] {
  return children.map((child, index) => {
    const path = `${prefix}.${index}`;
    // The third level is `.strict()` with no `children` key, so this recursion bottoms out at the shape's depth.
    return { path, title: child.title, why: child.why, keyResults: child.keyResults ?? [], children: posted(child.children ?? [], `${path}.children`) };
  });
}

/** Every node of the posted tree, parents before children. */
function flatten(nodes: readonly PostedNode[]): PostedNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

/**
 * P10b Task 6: the objective tree, which is the board — one objective in the Boss's words with what the Chief did
 * with them, the sub-objectives that are the road to it, and the numbers on the leaves.
 *
 * `draft_okr_tree` is its only writer and a redraft **replaces** the board rather than adding to it, so the Boss is
 * never looking at a mix of two drafts. Every write happens in one transaction under the company lock, and the
 * orientation's own transition goes last, so a refused stage leaves no half-written tree behind.
 */
export function createOkrTreeService(deps: OkrTreeServiceDeps) {
  const { db } = deps;

  /**
   * The checks the shape cannot make, all of them, before anything is written: a basis that names a row of another
   * company (or no row at all), and — because a tool can post anything the shape's refine did not catch on the way
   * through — numbers on a sub-objective that has children of its own. One 400 naming every offending field path.
   */
  async function validate(companyId: string, nodes: readonly PostedNode[]): Promise<void> {
    const all = flatten(nodes);
    const needsEvidence = all.some((node) => node.keyResults.some((kr) => kr.basis.kind !== "boss"));
    const [findings, assumptions] = needsEvidence
      ? await Promise.all([deps.evidence.listFindings(companyId), deps.evidence.listAssumptions(companyId)])
      : [[], []];
    const findingIds = new Set(findings.map((finding) => finding.id));
    const assumptionIds = new Set(assumptions.map((assumption) => assumption.id));
    const fields: { path: string; message: string }[] = [];
    for (const node of all) {
      if (node.children.length > 0 && node.keyResults.length > 0) {
        fields.push({ path: `${node.path}.keyResults`, message: "Key results belong on a sub-objective with no children of its own" });
      }
      for (const [index, keyResult] of node.keyResults.entries()) {
        const { kind, id } = keyResult.basis;
        if (kind === "boss") continue;
        const known = kind === "finding" ? findingIds : assumptionIds;
        if (id && known.has(id)) continue;
        fields.push({ path: `${node.path}.keyResults.${index}.basis.id`, message: `This company has no ${kind} with that id` });
      }
    }
    if (fields.length > 0) throw new ValidationError("Request validation failed", { fields });
  }

  /** One sub-objective as a draft goal under its parent, with its `why` as the description; returns the new goal's id. */
  async function createNode(tx: Executor, companyId: string, parentGoalId: string, node: PostedNode): Promise<string> {
    const slug = await freeSlug(tx, companyId, node.title);
    // No owner: the Chief owns the objective, and a sub-objective gets one when the team that delivers it is hired.
    const created = await deps.goals.createWithin(tx, companyId, GoalCreate.parse({ title: node.title, slug, description: node.why, status: "draft", parentGoalId }));
    return created.id;
  }

  return {
    /**
     * The whole write, inside the caller's transaction, answering the root goal's id.
     *
     * The order matters: the lock first, so two drafts racing are serialized; then the root (reused when the
     * orientation already names one that is still a draft, so the Boss keeps looking at the same board); then the
     * previous draft subtree deleted; then the new children with their numbers; then `onDraft`, which is the one
     * step that can refuse — and because it is inside this transaction, its refusal takes the whole write with it.
     */
    async draftWithin(tx: Executor, companyId: string, chiefId: string, draft: OkrTreeDraft): Promise<string> {
      if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Company not found", { companyId });
      const nodes = posted(draft.children, "children");
      await validate(companyId, nodes);

      const orientation = await deps.orientation.find(companyId, tx);
      if (!orientation) throw new NotFoundError("This company has no Chief of Staff orientation", { companyId });
      const description = describeDecision(draft.objective.decision, draft.objective.decisionNote);
      const existing = orientation.draftGoalId ? await findGoal(tx, companyId, orientation.draftGoalId) : null;
      let rootId: string;
      if (existing && existing.status === "draft") {
        rootId = existing.id;
        if (existing.title !== draft.objective.title || existing.description !== description) {
          await deps.goals.patchWithin(tx, companyId, rootId, { title: draft.objective.title, description });
        }
      } else {
        const owner: Actor = { kind: "agent", id: chiefId };
        const slug = await freeSlug(tx, companyId, draft.objective.title);
        const created = await deps.goals.createWithin(tx, companyId, GoalCreate.parse({ title: draft.objective.title, description, slug, status: "draft", owner }));
        rootId = created.id;
      }

      // Replace, don't accumulate: the previous draft board goes, with its key results behind it (the column
      // cascades). A descendant that is `active` is left alone — an agreed tree is not redrafted, and `onDraft`
      // refuses after agreement anyway, so what survives here is work that outlived a draft of its own.
      const previous = (await listSubtreeGoals(tx, companyId, rootId)).filter((goal) => goal.id !== rootId && goal.status === "draft");
      await deleteGoals(tx, companyId, previous.map((goal) => goal.id));
      // The root carries no numbers (they belong on the leaves), so anything a P10a draft left on it goes too.
      await deps.keyResults.replaceWithin(tx, companyId, rootId, []);

      for (const child of nodes) {
        const childId = await createNode(tx, companyId, rootId, child);
        await deps.keyResults.replaceWithin(tx, companyId, childId, child.keyResults);
        for (const leaf of child.children) {
          const leafId = await createNode(tx, companyId, childId, leaf);
          await deps.keyResults.replaceWithin(tx, companyId, leafId, leaf.keyResults);
        }
      }

      // The project her research ran in belongs to the objective it was research for; until the root exists there is
      // nothing to point it at, so the handoff leaves it null and the first tree joins the two.
      if (orientation.objectiveProjectId) await updateProject(tx, companyId, orientation.objectiveProjectId, { goalId: rootId });
      await deps.orientation.onDraft(companyId, rootId, tx);
      return rootId;
    },

    /**
     * The write and then the read the route answers with. The read is deliberately *after* the commit: a goal
     * service read goes to the pool rather than this transaction, so asking inside it would answer the board as it
     * was before the draft.
     */
    async draft(companyId: string, chiefId: string, input: OkrTreeDraft): Promise<OkrTreeResult> {
      const rootId = await db.transaction((tx) => this.draftWithin(tx, companyId, chiefId, input));
      const [goal, tree] = await Promise.all([deps.goals.get(companyId, rootId), deps.goals.subtree(companyId, rootId)]);
      return { goal, tree };
    },
  };
}

export type OkrTreeService = ReturnType<typeof createOkrTreeService>;
