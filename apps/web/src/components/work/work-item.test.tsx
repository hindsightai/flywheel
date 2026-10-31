import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Case, CaseAsk } from "@hindsight-os/shared";
import { company, ids } from "@/test/fixtures";
import { useRouter } from "@/i18n/navigation";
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

/** A question answered in the person's own words, with one way to be helped under it. */
const decideAsk: Extract<CaseAsk, { verb: "decide" }> = {
  verb: "decide",
  options: [{ key: "research-it", label: "Research it for me", detail: "The Researcher reads comparable channels and comes back with three directions." }],
};

/** Two events, served newest first. The screen reads them oldest first, as a trail. */
const events = [
  { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb202", kind: "claimed", data: {}, actor: null, createdAt: "2026-10-29T09:12:00.000Z" },
  { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eb201", kind: "created", data: {}, actor: null, createdAt: "2026-10-28T09:10:00.000Z" },
];

const render = (subject: Case = work, asked: CaseAsk = ask) => {
  const calls = mockFetch([
    { method: "POST", path: `${base}/cases/${caseId}/answer`, status: 200, body: skipped },
    { path: `${base}/cases/${caseId}/events`, body: { items: events } },
  ]);
  return { calls, ...renderWithProviders(<WorkItem work={subject} ask={asked} />, { company: company() }) };
};

const sentAnswer = (calls: { method: string; url: string; body: unknown }[]) => calls.find((call) => call.method === "POST" && call.url.endsWith("/answer"))?.body;

describe("WorkItem, a question the person answers", () => {
  /** D7: the box asks for what the person wants, and the send waits until they type it. */
  it("asks what the person wants, and sends nothing until they say", async () => {
    render({ ...work, title: "What is the channel about, and in what format?", asks: decideAsk }, decideAsk);
    expect(screen.getByPlaceholderText("What do you want? One line is enough.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Your answer"), "Business stories");
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  /** D9: the right column of `day-zero.html#ask`. The trail, oldest first, and what the answer starts. */
  it("says how the question got here and what the answer starts", async () => {
    render({ ...work, title: "What is the channel about, and in what format?", asks: decideAsk }, decideAsk);
    const trail = await screen.findByRole("list", { name: "How this got here" });
    expect(within(trail).getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringContaining("Filed"), expect.stringContaining("Taken")]);
    const starts = screen.getByRole("list", { name: "What your answer starts" });
    expect(within(starts).getByText("The Researcher reads comparable channels and comes back with three directions.")).toBeInTheDocument();
  });

  it("leaves out what the answer starts when no option says", () => {
    const bare: Extract<CaseAsk, { verb: "decide" }> = { verb: "decide", options: [{ key: "devrel", label: "Give the slot to DevRel", detail: "" }] };
    render({ ...work, asks: bare }, bare);
    expect(screen.queryByRole("list", { name: "What your answer starts" })).toBeNull();
  });
});

describe("WorkItem, a job the person did", () => {
  /** D8: the screen went to the queue with no word, so the person could not tell the answer had landed. */
  it("says the answer landed, then goes back to the queue", async () => {
    render();
    await userEvent.click(screen.getByRole("button", { name: "I verified it" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Answered. The team has it."));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/waiting");
    // The toast goes first. After the push the screen is gone, and a toast raised then has no screen to land on.
    const success = toast.success as jest.Mock;
    const push = useRouter().push as jest.Mock;
    expect(success.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]!);
  });
});

describe("WorkItem, a job the person will not do", () => {
  it("sends a decline with no note", async () => {
    const { calls } = render();
    expect(screen.getByTestId("ask-kind")).toHaveTextContent("Do");
    await userEvent.click(screen.getByRole("button", { name: "Carry on without it" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip it" }));
    await waitFor(() => expect(sentAnswer(calls)).toEqual({ declined: true }));
    // A skip is not an answer, and the toast says which one happened.
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Skipped. The team carries on without it."));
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
