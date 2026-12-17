import { describe, expect, it } from "vitest";
import { matchesReviewField, ownerReviewView } from "../../src/services/owner-review-view";
import { amendedBaseline } from "../../src/repos/owner-decision-baselines";

describe("the owner's material", () => {
  it("uses the file on the pinned revision for a finished cut", () => {
    expect(ownerReviewView(null, "attached-file", {}, "Production notes")).toEqual({ primary: "asset" });
    expect(() => ownerReviewView({ material: "revision", authorizationLabel: "Approve cut for upload",
      ownerView: { primary: "asset" } }, null, {}, "notes")).toThrow(/attached file/);
  });

  it("shows only the declared quote terms and preserves their reviewed values", () => {
    const review = { material: "revision", authorizationLabel: "Accept quote", ownerView: {
      primary: "selection", fields: ["price"], headings: ["Terms"],
    } } as const;
    const policy = { ...review, ownerView: { ...review.ownerView, fields: ["price"], headings: ["Terms"] } };
    const body = "# Notes\n```\n## Terms\n```\n## Terms\nFriday\n### Delivery\nIncluded\n## Internal\nComparison";
    expect(ownerReviewView(policy, null, { price: 4800 }, body)).toEqual({ primary: "selection",
      fields: [{ name: "price", value: "4800", valueType: "number" }], sections: [{ heading: "Terms", markdown: "## Terms\nFriday\n### Delivery\nIncluded" }] });
    expect(matchesReviewField({ price: "4800" }, { name: "price", value: "4800", valueType: "number" })).toBe(false);
    expect(() => ownerReviewView(policy, null, {}, body)).toThrow(/price/);
    expect(() => ownerReviewView(policy, null, { price: 4800 }, body + "\n## Terms\nDifferent")).toThrow(/one heading/);
  });

  it("an amendment replaces only approved values in the affected scope", () => {
    const prior = { approved: "Friday", workProductId: null, scope: "exact_material" as const,
      fields: [{ name: "delivery", value: "Friday" }, { name: "price", value: "4800" }], sections: [] };
    const proposal = { baselineId: "b", proposed: "Monday", evidence: "Supplier notice", ifDeclined: "Keep Friday",
      fields: [{ name: "delivery", value: "Monday" }] };
    expect(amendedBaseline(prior, proposal).fields).toEqual([proposal.fields[0], prior.fields[1]]);
    expect(prior.fields[0]?.value).toBe("Friday");
    expect(() => amendedBaseline(prior, { ...proposal, fields: [{ name: "account", value: "other" }] })).toThrow(/accepted scope/);
  });
});
