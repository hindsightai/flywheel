import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ApprovePayload } from "@hindsightai/shared";
import { planNotice } from "../../src/services/request-thread-notices";

function notice(destination: string, account: string) {
  const businessFunctionId = randomUUID(), documentId = randomUUID(), revisionId = randomUUID();
  return planNotice(ApprovePayload.parse({
    title: "Quarterly reporting",
    subject: { kind: "plan", businessFunctionId, documentId, title: "Plan", body: "Prepare monthly statements.", revisionNumber: 1, hires: [{ role: "editor", name: "Editor" }, { role: "reviewer", name: "Reviewer" }] },
    effect: { kind: "accept_plan", businessFunctionId, documentId, revisionId, deliveryScopes: [{
      policyId: randomUUID(), planRevisionId: revisionId, evidenceType: "report", operation: "manual_handoff", actor: "owner",
      method: "manual", destination, account, connectionId: null, identityId: null, blocker: null,
    }] },
  }));
}

describe("delivery commitments in plan approvals", () => {
  it("explains the implicit handoff without guessing a missing integration", () => {
    expect(notice("Owner", "owner")).toContain("Can I add Editor and Reviewer to the team and get started?");
    expect(notice("Owner", "owner")).toContain("You’ll share the work yourself until a destination is set.");
  });
  it("preserves a named destination even when the owner delivers", () => {
    expect(notice("Board", "Finance")).toContain("You’ll deliver the work to Board (Finance).");
  });
});
