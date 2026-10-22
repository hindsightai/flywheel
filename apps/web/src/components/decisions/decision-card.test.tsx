import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Decision } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DecisionCard } from "./decision-card";

const base = api(`/companies/${ids.company}`);
const decisionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1";

const decision = (overrides: Partial<Decision> = {}): Decision => ({
  id: decisionId,
  title: "Ship on Friday?",
  detail: "The migration is in and reversible. Marketing has the post scheduled for Monday.",
  options: [
    { id: "ship", label: "Ship it" },
    { id: "hold", label: "Hold for the release" },
  ],
  status: "open",
  urgency: "now",
  taskId: null,
  taskIdentifier: null,
  raisedBy: { kind: "agent", id: ids.writer },
  chosenOptionId: null,
  reason: null,
  decidedAt: null,
  archivedAt: null,
  snoozedUntil: null,
  queueKeys: ["release-readiness"],
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { method: "GET" as const, path: `${base}/decisions/${decisionId}/prior-answer`, body: null },
  { method: "POST" as const, path: `${base}/decisions/${decisionId}/decide`, status: 200, body: decision({ status: "decided", chosenOptionId: "ship", decidedAt: "2026-10-22T01:00:00.000Z" }) },
  { method: "POST" as const, path: `${base}/decisions/${decisionId}/dismiss`, status: 200, body: decision({ status: "dismissed" }) },
  { method: "PUT" as const, path: `${base}/decisions/${decisionId}/triage`, status: 200, body: decision() },
];

const render = (overrides: Partial<Decision> = {}) =>
  renderWithProviders(<DecisionCard decision={decision(overrides)} companyId={ids.company} slug="acme" />, { company: company() });

describe("the decision card", () => {
  /** A7's first two: the title *is* the question, and the ask is there in full under it. */
  it("titles itself with the question and shows the ask in full", () => {
    mockFetch(routes());
    render();
    expect(screen.getByRole("heading", { name: "Ship on Friday?" })).toBeInTheDocument();
    expect(screen.getByText(/The migration is in and reversible/)).toBeInTheDocument();
  });

  /** A7's third: a `Details` fold, and nothing inside it in the DOM while it is closed. */
  it("keeps everything but the question and the ask behind a Details fold", async () => {
    mockFetch(routes());
    render({ taskIdentifier: "ACME-12" });
    expect(screen.queryByText("ACME-12")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByText("ACME-12")).toBeInTheDocument();
  });

  /**
   * The prior answer is asked for when the fold opens and not before.
   *
   * A list of forty cards that each asked on mount would be forty requests for something nobody has looked
   * at, so "closed" has to mean "not requested".
   */
  it("asks for the prior answer only once the fold is open", async () => {
    const calls = mockFetch(routes());
    render();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Ship on Friday?" })).toBeInTheDocument());
    expect(calls.some((call) => call.url.includes("prior-answer"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    await waitFor(() => expect(calls.some((call) => call.url.includes("prior-answer"))).toBe(true));
  });

  it("shows the prior answer to the same question when there is one", async () => {
    mockFetch([
      {
        method: "GET" as const,
        path: `${base}/decisions/${decisionId}/prior-answer`,
        body: { id: ids.task1, decisionId: null, question: "Ship on Friday?", detail: "", chosenLabel: "Ship it", reason: "It was ready last time too.", createdAt: "2026-10-01T00:00:00.000Z" },
      },
    ]);
    render();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByTestId("decision-prior")).toHaveTextContent("Ship it");
    expect(screen.getByTestId("decision-prior")).toHaveTextContent("It was ready last time too.");
  });

  /** A7's fourth: a dismiss ×, one click, no dialog. */
  it("dismisses in one click", async () => {
    const calls = mockFetch(routes());
    render();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss this decision" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/dismiss"))).toBe(true));
  });

  /** A7's fifth: the buttons take the decision's own verbs, and the gate is named in monospace. */
  it("takes its two verbs from the options the decision offers, and names its gate", () => {
    mockFetch(routes());
    render();
    expect(screen.getByRole("button", { name: "Ship it" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hold for the release" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes" })).toBeNull();
    const gate = screen.getByTestId("decision-gate");
    expect(gate).toHaveTextContent("release-readiness");
    expect(gate.className).toContain("font-mono");
  });

  it("falls back to a yes and a no when the decision offers no options of its own", () => {
    mockFetch(routes());
    render({ options: [] });
    expect(screen.getByRole("button", { name: "Yes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "No" })).toBeInTheDocument();
  });

  /** The sentence behind the answer is what the next identical question is answered from. */
  it("sends the reason with the answer", async () => {
    const calls = mockFetch(routes());
    render();
    await userEvent.type(screen.getByLabelText("Why"), "Reversible.");
    await userEvent.click(screen.getByRole("button", { name: "Ship it" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/decide"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/decide"))?.body).toEqual({ optionId: "ship", reason: "Reversible." });
  });

  it("offers no answer buttons on one that is already answered, and says what was chosen", () => {
    mockFetch(routes());
    render({ status: "decided", chosenOptionId: "ship", reason: "It was ready.", decidedAt: "2026-10-22T01:00:00.000Z" });
    expect(screen.queryByRole("button", { name: "Ship it" })).toBeNull();
    expect(screen.getByText(/Ship it/)).toBeInTheDocument();
    expect(screen.getByText(/It was ready\./)).toBeInTheDocument();
  });

  it("says when it has been put off, and until when", () => {
    mockFetch(routes());
    render({ snoozedUntil: new Date(Date.now() + 3_600_000).toISOString() });
    expect(screen.getByText(/Put off until/)).toBeInTheDocument();
  });

  it("does not claim a decision is put off when the snooze has already passed", () => {
    mockFetch(routes());
    render({ snoozedUntil: new Date(Date.now() - 3_600_000).toISOString() });
    expect(screen.queryByText(/Put off until/)).toBeNull();
  });
});
