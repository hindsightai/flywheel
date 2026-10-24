import { z } from "zod";
import { Id } from "../domain/slug";
import { GoalDetail, GoalTreeNode } from "./goals";
import { KeyResultCreate } from "./key-results";

/**
 * P10b: the board the Chief writes — one objective in words, the sub-objectives it breaks into, and the numbers on
 * the leaves. `draft_okr_tree` is the only writer of the board, so every rule the spec states about a tree that
 * holds is stated here once and refused at the edge rather than advised in a skill.
 */

/** An objective carries no digits anywhere in the tree: a target belongs to a key result, where it has a date and a basis. */
const ObjectiveTitle = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^\D*$/, "An objective carries no digits; put the number in a key result");

/** One sentence saying why this sub-objective is on the tree. A node that cannot say why it exists is a node the Boss did not ask for. */
const Why = z.string().trim().min(1).max(300);

/** D2: a goal carries at most three key results, here as everywhere; a tree has many leaves instead. */
const NodeKeyResults = z.array(KeyResultCreate).min(1).max(3);

/** Four sub-objectives is a decomposition; more is a list. The same bound holds at both levels. */
const siblings = <T extends z.ZodType>(node: T) => z.array(node).min(1).max(4);

/**
 * What the Chief did with the Boss's words. She never rewrites them silently: `as_is` is his sentence, and the other
 * three each owe the Boss a note saying what she changed and why, which the board shows as a badge he can argue with.
 */
export const ObjectiveDecision = z.enum(["as_is", "clarified", "scoped", "pushed_back"]);
export type ObjectiveDecision = z.infer<typeof ObjectiveDecision>;

/**
 * The third level. `.strict()` is how the depth rule is enforced: there is no `children` key here, so a fourth level
 * is a 400 naming the key rather than a level quietly dropped on the way to the database.
 */
const OkrTreeLeaf = z
  .object({
    title: ObjectiveTitle,
    why: Why,
    keyResults: NodeKeyResults.optional(),
  })
  .strict();

/** The second level: the sub-objectives of the Boss's objective, each either broken down further or carrying its own numbers. */
const OkrTreeChild = z
  .object({
    title: ObjectiveTitle,
    why: Why,
    keyResults: NodeKeyResults.optional(),
    children: siblings(OkrTreeLeaf).optional(),
  })
  .strict();

/** The evidence the tree rests on, named once at the top: the findings established and the assumptions still open. */
const ResearchRefs = z.object({
  findingIds: z.array(Id).max(50).default([]),
  assumptionIds: z.array(Id).max(50).default([]),
});

const okrTreeDraft = z.object({
  objective: z
    .object({
      title: ObjectiveTitle,
      decision: ObjectiveDecision,
      /** What she changed and why. Empty is only honest when the decision is `as_is`. */
      decisionNote: z.string().trim().max(600).default(""),
    })
    .strict(),
  children: siblings(OkrTreeChild),
  research: ResearchRefs,
});

type OkrTreeDraftValue = z.infer<typeof okrTreeDraft>;

/** Every key result on the tree, at either level, in no particular order: the refines below ask questions of all of them at once. */
function allKeyResults(draft: OkrTreeDraftValue): KeyResultCreate[] {
  return draft.children.flatMap((child) => [...(child.keyResults ?? []), ...(child.children ?? []).flatMap((leaf) => leaf.keyResults ?? [])]);
}

/**
 * Key results only on a node with no children. A parent with numbers measures what its children are for, and then a
 * review cannot tell whether the parent moved because the children did or instead of them.
 */
function keyResultsOnLeavesOnly(draft: OkrTreeDraftValue): boolean {
  return draft.children.every((child) => !(child.children?.length && child.keyResults?.length));
}

/**
 * Every finding or assumption a number rests on is named in `research`. This is the shape's half of the rule: the
 * server additionally checks that each id exists and belongs to the company, which no shape can know.
 */
function basesAreDeclared(draft: OkrTreeDraftValue): boolean {
  return allKeyResults(draft).every((kr) => {
    if (kr.basis.kind === "boss") return true;
    if (kr.basis.id === null) return false;
    const declared = kr.basis.kind === "finding" ? draft.research.findingIds : draft.research.assumptionIds;
    return declared.includes(kr.basis.id);
  });
}

export const OkrTreeDraft = okrTreeDraft
  .refine(keyResultsOnLeavesOnly, { path: ["children"], message: "Key results belong on a sub-objective with no children of its own" })
  .refine(basesAreDeclared, { path: ["research"], message: "Every finding or assumption a key result rests on must be named in research" })
  .meta({ id: "OkrTreeDraft" });
export type OkrTreeDraft = z.infer<typeof OkrTreeDraft>;
export type OkrTreeDraftInput = z.input<typeof OkrTreeDraft>;

/**
 * The board after the write: the root objective as the goal page reads it, and the tree from that root down as the
 * board renders it — the decision in the root's description, each sub-objective's `why` in its own, and the numbers
 * under the leaves. Both, because the writer of a tree is about to show it *and* to act on the root (the team
 * proposal hangs off it), and reading it twice over two routes is how the two drift apart.
 */
export const OkrTreeResult = z.object({ goal: GoalDetail, tree: GoalTreeNode }).meta({ id: "OkrTreeResult" });
export type OkrTreeResult = z.infer<typeof OkrTreeResult>;

/**
 * How the decision the Chief made about the Boss's words is carried, since there is no column for it.
 *
 * The root objective's `description` is exactly `Decision: <decision>` on its first line, then the note (which may
 * be empty) from the second line on. `describeDecision` is the only writer and `decisionOf` the only reader, and
 * both live here rather than in the service because the *board* reads the decision too: the web renders the badge
 * off a goal's description and must not parse that string by hand.
 *
 * A **sub-objective's** description is its `why`, as plain text with no prefix at all: a node's reason for being on
 * the tree is the whole of what it has to say, so `decisionOf` answers null for one.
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
