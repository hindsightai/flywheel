import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Case, CaseAsk } from "@hindsight-os/shared";
import { company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { WorkItem } from "./work-item";

/**
 * A job no agent can take, and the person will not do.
 *
 * The decline goes to the answer route as `declined: true`. The note the person typed on the job goes with it,
 * so the words are not lost when they choose to skip.
 */
const base = `/api/v1/companies/${ids.company}`;
const caseId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb101";
const at = "2026-10-29T09:00:00.000Z";

/** A `do` that names no page, so the screen is the plain job and no browser. */
const ask: Extract<CaseAsk, { verb: "do" }> = { verb: "do", instruction: "Verify a phone number in the channel settings.", confirmLabel: "I verified it" };

const work: Case = {
  id: caseId,
  identifier: "ACME-C1",
  title: "Verify your phone number",
  description: "",
  fields: {},
  status: "open",
  priority: 3,
  pipelineId: null,
  pipelineKey: null,
  stageId: null,
  stageName: null,
  claimedByAgentId: null,
  claimedByAgentName: null,
  claimedAt: null,
  parentCaseId: null,
  businessFunctionId: null,
  deliverableTypeId: null,
  asks: ask,
  waitingOn: null,
  waitingSince: null,
  enteredStageAt: null,
  resolvedAt: null,
  resolution: null,
  labels: [],
  blockers: [],
  tasks: [],
  nextStages: [],
  childCount: 0,
  createdBy: null,
  createdAt: at,
  updatedAt: at,
};

/** The work item after the answer: closed, with the skip on record. */
const skipped: Case = { ...work, status: "resolved", resolvedAt: at, resolution: "Skipped." };

const render = () => {
  const calls = mockFetch([{ method: "POST", path: `${base}/cases/${caseId}/answer`, status: 200, body: skipped }]);
  return { calls, ...renderWithProviders(<WorkItem work={work} ask={ask} />, { company: company() }) };
};

const sentAnswer = (calls: { method: string; url: string; body: unknown }[]) => calls.find((call) => call.method === "POST" && call.url.endsWith("/answer"))?.body;

describe("WorkItem, a job the person will not do", () => {
  it("sends a decline with no note", async () => {
    const { calls } = render();
    expect(screen.getByTestId("ask-kind")).toHaveTextContent("Do");
    await userEvent.click(screen.getByRole("button", { name: "Carry on without it" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip it" }));
    await waitFor(() => expect(sentAnswer(calls)).toEqual({ declined: true }));
  });

  it("carries the note typed on the job into the decline", async () => {
    const { calls } = render();
    await userEvent.type(screen.getByLabelText("Anything the team should know (optional)"), "We have no phone.");
    await userEvent.click(screen.getByRole("button", { name: "Carry on without it" }));
    expect(screen.getByLabelText("Why, in one line (optional)")).toHaveValue("We have no phone.");
    await userEvent.click(screen.getByRole("button", { name: "Skip it" }));
    await waitFor(() => expect(sentAnswer(calls)).toEqual({ declined: true, note: "We have no phone." }));
  });
});
