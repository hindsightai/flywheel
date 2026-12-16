import { fromMarkdown } from "mdast-util-from-markdown";
import type { RequestReviewEvidence, StageReview } from "@hindsight-os/shared";
import type { productBaselines } from "../repos/owner-decision-baselines";
import { ConflictError } from "../errors";

type OwnerView = NonNullable<RequestReviewEvidence["ownerView"]>;

function missing(name: string): never {
  throw new ConflictError(`The owner review requires ${name} on the current revision.`, { code: "review_material_required" });
}

/** Extract complete, uniquely named sections from the canonical Markdown. Code fences cannot supply a heading. */
export function selectedSections(body: string, names: string[]): NonNullable<OwnerView["sections"]> {
  const headings = fromMarkdown(body).children.filter(node => node.type === "heading");
  return names.map(name => {
    const matches = headings.filter(h => h.children.length === 1 && h.children[0]?.type === "text" && h.children[0].value === name);
    if (matches.length !== 1) return missing(`one heading named “${name}”`);
    const heading = matches[0]!;
    const index = headings.indexOf(heading);
    const end = headings.slice(index + 1).find(h => h.depth <= heading.depth)?.position?.start.offset;
    return { heading: name, markdown: body.slice(heading.position!.start.offset, end).trimEnd() };
  });
}

function reviewFieldValue(fields: Record<string, unknown>, name: string): string | undefined {
  const value = Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (value == null || value === "") return undefined;
  return typeof value === "string" ? value : JSON.stringify(value);
}

type Field = NonNullable<OwnerView["fields"]>[number];
export function matchesReviewField(fields: Record<string, unknown>, item: Field): boolean {
  return (!item.valueType || typeof fields[item.name] === item.valueType) && reviewFieldValue(fields, item.name) === item.value;
}

export function ownerReviewView(review: StageReview | null | undefined, assetId: string | null,
  fields: Record<string, unknown>, body: string): OwnerView {
  if (review?.material === "preview") return { primary: "preview" };
  const view = review?.ownerView;
  if (view?.primary === "selection") {
    return { primary: "selection", sections: selectedSections(body, view.headings),
      fields: view.fields.map(name => ({ name, valueType: typeof fields[name] as Field["valueType"], value: reviewFieldValue(fields, name) ?? missing(`the field “${name}”`) })) };
  }
  if (view?.primary === "asset" && !assetId) return missing("an attached file");
  return { primary: view?.primary ?? (assetId ? "asset" : "document") };
}

/** A write may change unprotected material. Acceptance of an amendment changes only the named values. */
export function assertProtectedSelection(baselines: Awaited<ReturnType<typeof productBaselines>>,
  candidate: { fields?: Record<string, unknown>; body?: string }) {
  for (const baseline of baselines) {
    const field = candidate.fields && baseline.fields.find(item => !matchesReviewField(candidate.fields!, item));
    let section: string | undefined;
    if (candidate.body !== undefined && baseline.sections.length) {
      for (const item of baseline.sections) {
        try {
          if (selectedSections(candidate.body, [item.name])[0]?.markdown === item.value) continue;
        } catch (error) {
          if (!(error instanceof ConflictError)) throw error;
        }
        section = item.name;
        break;
      }
    }
    if (field || section) throw new ConflictError(`The owner approved “${field?.name ?? section}”. Propose an amendment in the existing review before changing it.`,
      { code: "approved_value_changed", baselineId: baseline.id, threadId: baseline.threadId });
  }
}
