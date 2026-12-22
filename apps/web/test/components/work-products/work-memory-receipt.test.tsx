import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { manualPublicationEvidence, type WorkMemorySettings, type WorkProductDetail } from "@hindsightai/shared";
import { api, company, ids, me } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { mockFetch } from "@test/mock-fetch";
import { publishedOutcome, inStage, workProductDetail } from "@/components/work-products/test-fixtures";
import { teamRoutes } from "@/components/teams/test-fixtures";
import { WorkProductPage } from "@/components/work-products/work-product-page";

const stage = inStage("done");
const bank = { stageId: stage.id, evidence: "bank_confirmation", outcome: "paid" } as const;
const publication = { stageId: stage.id, evidence: "approved_summary", outcome: "published" } as const;
const item = workProductDetail({ stage, fields: { "paid-on": "2026-11-05" },
  type: { ...workProductDetail().type, key: "deal", label: "Deal", isDeliverable: false } });
const approved = { revisionId: ids.task2, number: 2, mediaArtifactId: null, assetId: null, sha256: null };
const deliverable: NonNullable<WorkProductDetail["deliverable"]> = { documentId: ids.document, title: "Pump maintenance", body: "Replace the seal", format: "markdown",
  revisions: [{ id: approved.revisionId, number: 2, createdAt: item.createdAt, author: null, taskId: null, note: null, mediaArtifactId: null, sameFileAs: null }] };
const article = workProductDetail({ stage, approved, deliverable, outcome: { ...publishedOutcome(item.createdAt), revisionId: approved.revisionId, completedAt: null, status: "handed_over", open: true, confirmedAt: null, canConfirmPublication: true } });

function render(detail: WorkProductDetail, terminals: WorkMemorySettings["policy"]["terminals"], mode: WorkMemorySettings["policy"]["mode"] = "all", pin?: string) {
  const base = api(`/companies/${ids.company}`);
  const path = base + "/work-products/" + detail.id;
  const settings = base + "/business-functions/" + detail.function.id + "/work-memory/" + detail.type.id;
  const calls = mockFetch([
    { path: api("/me"), body: me() }, { path, body: detail }, ...teamRoutes(),
    { path: settings, body: { policy: { mode, terminals }, suggested: null, terminalStages: [stage],
      missingStageIds: [], coverage: { eligible: 1, pending: 1, lastUpdatedAt: null } } },
    { method: "POST", path: path + "/confirm-publication", status: 200, body: detail },
    { method: "POST", path: path + "/work-memory-receipt", status: 200, body: { revisionId: ids.task3 } },
  ]);
  return { calls, settings, ...renderWithProviders(<WorkProductPage workProductId={detail.id} initialRevisionId={pin} />, { company: company() }) };
}

it("records independent bank evidence only after the settlement date agrees with this deal", async () => {
  const { calls } = render(item, [bank], "exceptions");
  const reference = await screen.findByLabelText("Bank transaction reference");
  const submit = screen.getByRole("button", { name: "Record receipt" });
  await userEvent.type(reference, "BANK-419");
  const date = screen.getByLabelText("Bank settlement date");
  fireEvent.change(date, { target: { value: "2026-11-04" } });
  expect(submit).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("2026-11-05");
  fireEvent.change(date, { target: { value: "2026-11-05" } });
  await userEvent.click(submit);
  expect(await screen.findByText("Receipt recorded.")).toBeInTheDocument();
  expect(calls.filter(c => c.method === "POST")).toEqual([{ method: "POST",
    url: api(`/companies/${ids.company}/work-products/${item.id}/work-memory-receipt`),
    body: { kind: "bank_settlement", bankTransactionId: "BANK-419", settledOn: "2026-11-05" } }]);
});

it("records the observed publication time against the latest approved version", async () => {
  const { calls } = render(article, [publication]);
  const date = await screen.findByLabelText("Publication date and time (local time)");
  expect(screen.getByText(/Pump maintenance.*version 2.*published/)).toBeInTheDocument();
  expect(date.closest("section")).toHaveAttribute("id", "publication");
  expect(screen.getByRole("button", { name: "Confirm publication" })).toBeDisabled();
  fireEvent.change(date, { target: { value: "2024-06-20T11:15" } });
  await userEvent.click(screen.getByRole("button", { name: "Confirm publication" }));
  expect(await screen.findByText("Receipt recorded.")).toBeInTheDocument();
  expect(calls.find(c => c.method === "POST")?.url).toMatch(/confirm-publication$/);
  expect(calls.find(c => c.method === "POST")?.body).toEqual({ revisionId: approved.revisionId,
    publishedAt: new Date("2024-06-20T11:15").toISOString() });
});

it.each([
  [item, [bank], "disabled"],
  [item, [{ ...bank, stageId: ids.task1 }], "all"],

] as const)("hides receipt entry outside the configured stage, policy or evidence method", async (work, terminals, mode) => {
  const { client } = render(work, [...terminals], mode);
  await waitFor(() => expect(client.getQueryState(["company", work.companyId, "work-memory", work.function.id, work.type.id])?.status).toBe("success"));
  expect(screen.queryByRole("button", { name: "Record receipt" })).not.toBeInTheDocument();
});

it("keeps the configured pre-handoff publication receipt available for an authorized revision", async () => {
  const { calls } = render({ ...article, outcome: { ...article.outcome!, status: "unverified", canConfirmPublication: false },
    deliveryDecision: { revisionId: approved.revisionId, number: 2, kind: "review", reviewerName: "Chris", decidedAt: item.createdAt },
    completionEvidence: { policyId: ids.task3, evidenceType: "release", observationId: null, accepted: false,
      definition: { ...manualPublicationEvidence, receipt: { kind: "publication" } } } }, []);
  fireEvent.change(await screen.findByLabelText("Publication date and time (local time)"), { target: { value: "2024-06-20T11:15" } });
  await userEvent.click(screen.getByRole("button", { name: "Record receipt" }));
  expect(await screen.findByText("Receipt recorded.")).toBeInTheDocument();
  expect(calls.find(call => call.method === "POST")?.url).toMatch(/work-memory-receipt$/);
});

it("offers the handoff on the pinned approved version with an editable local time", async () => {
  render(article, [publication], "all", approved.revisionId);
  expect(await screen.findByText("When was “Pump maintenance” (version 2) published?")).toBeVisible();
  const date = await screen.findByLabelText("Publication date and time (local time)");
  await userEvent.click(screen.getByRole("button", { name: "Use current time" }));
  expect((date as HTMLInputElement).value).toMatch(/^\d{4}-\d\d-\d\dT/);
  expect(screen.getByRole("button", { name: "Confirm publication" })).toBeEnabled();
});

it("does not expose a delivery action for an unavailable revision", async () => {
  render(article, [publication], "all", ids.task3);
  expect(await screen.findByText("This version is unavailable.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm publication" })).toBeNull();
  expect(screen.queryByText("Replace the seal")).toBeNull();
});

it("keeps the publication receipt tied to the version that went out", async () => {
  render({...article, outcome: {...publishedOutcome(item.createdAt), revisionId: approved.revisionId, confirmedAt: item.createdAt,
    delivery: { operation: "manual_handoff", actor: "owner", destination: "Owner", account: "owner", verifiedAt: null, blocker: null }}}, [publication], "all", approved.revisionId);
  expect(await screen.findByText(/Pump maintenance · Version 2 ·/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm publication" })).toBeNull();
});
