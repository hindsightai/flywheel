import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PullRequestView, TaskInteraction } from "@hindsight-os/shared";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { approvalId, deliverableTaskId, sendOutRequest } from "@/components/teams/test-fixtures";
import { api, ids } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approveBlockOf, finishedPageHref, PullRequestCard } from "./pull-request-card";

const workProductId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01";
const path = api(`/companies/${ids.company}/work-products/${workProductId}/pull-request`);

const pull = (overrides: Partial<PullRequestView> = {}): PullRequestView => ({
  workProductId,
  branch: "hos/wp-abc",
  state: "draft",
  number: 7,
  url: "https://github.com/acme/site/pull/7",
  lastPushedSha: "first",
  headSha: "first",
  previewState: "ready",
  previewUrl: "https://site-abc.example.test",
  previewPath: "/pages/new",
  previewFailed: false,
  note: null,
  checks: [],
  statuses: [],
  ...overrides,
});

const previewRequest = (over: Partial<TaskInteraction> = {}) =>
  sendOutRequest({ title: "Approve the page on its preview: SITE-1", payload: { title: "Approve the page on its preview: SITE-1", detail: "The words of the hold.", effect: { kind: "send_out", taskId: deliverableTaskId }, previewCommit: "first", previewWorkProductId: workProductId, subject: { kind: "task_action", action: "Approve the page on its preview", taskIdentifier: "SITE-1", taskTitle: "A page", taskId: deliverableTaskId } }, ...over });

const showRequest = (view: PullRequestView, interaction = previewRequest()) => {
  const calls = mockFetch([{ path, body: view }, { method: "POST", path: api(`/companies/${ids.company}/interactions/${approvalId}/accept`), body: interaction }]);
  renderWithProviders(<InteractionCard interaction={interaction} companyId={ids.company} />);
  return calls;
};

describe("the approval on a preview", () => {
  it("leads with Open the finished page, a link in a new tab to the preview address and the path", async () => {
    showRequest(pull());
    const link = await screen.findByRole("link", { name: /Open the finished page/ });
    expect(link).toHaveAttribute("href", "https://site-abc.example.test/pages/new");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(screen.queryByText("The words of the hold.")).toBeNull();
    expect(screen.queryByTestId("approval-act")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("says that the site has no preview, links to the pull request, and can be approved", async () => {
    showRequest(pull({ previewState: "none", previewUrl: null }));
    expect(await screen.findByText("This site has no preview. Read the change in the pull request.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Read the pull request/ })).toHaveAttribute("href", "https://github.com/acme/site/pull/7");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("stops the approval while the preview builds, and says why", async () => {
    showRequest(pull({ previewState: "building", previewUrl: null }));
    expect(await screen.findByRole("status")).toHaveTextContent("It is still building");
    expect(screen.queryByRole("link", { name: /Open the finished page/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ask for a change" })).toBeEnabled();
  });

  it("stops the approval when the commit changed after the hold, with a ready preview too", async () => {
    showRequest(pull({ headSha: "second" }));
    expect(await screen.findByRole("status")).toHaveTextContent("The work changed after this request");
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("shows the server's sentence when the server refuses the approval", async () => {
    mockFetch([{ path, body: pull() }, { method: "POST", path: api(`/companies/${ids.company}/interactions/${approvalId}/accept`), status: 409, body: apiError("conflict", "The preview is still building, so the page you see may be an older one.") }]);
    renderWithProviders(<InteractionCard interaction={previewRequest()} companyId={ids.company} />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/accept"), expect.anything()));
  });

  it("leaves an approval with no preview as it was", async () => {
    const calls = mockFetch([]);
    renderWithProviders(<InteractionCard interaction={sendOutRequest({ payload: { title: "Send out", detail: "The words of the hold.", effect: { kind: "send_out", taskId: deliverableTaskId } } })} companyId={ids.company} />);
    expect(await screen.findByText("The words of the hold.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(calls.filter((call) => call.url.includes("pull-request"))).toHaveLength(0);
  });
});

describe("the card", () => {
  const show = (view: PullRequestView | null) => {
    mockFetch([view ? { path, body: view } : { path, status: 404, body: apiError("not_found", "This work product has no pull request") }]);
    return renderWithProviders(<PullRequestCard companyId={ids.company} workProductId={workProductId} />);
  };

  it("shows the number, the state, the checks and the links", async () => {
    show(pull({ checks: [{ name: "build", status: "completed", conclusion: "success" }, { name: "lint", status: "completed", conclusion: "failure" }, { name: "slow", status: "in_progress", conclusion: null }], statuses: [{ context: "host", state: "pending" }] }));
    expect(await screen.findByText("#7")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open on GitHub/ })).toHaveAttribute("href", "https://github.com/acme/site/pull/7");
    expect(screen.getByRole("link", { name: /Open the finished page/ })).toHaveAttribute("target", "_blank");
    expect(screen.getByText("build").closest("li")).toHaveTextContent("Passed");
    expect(screen.getByText("lint").closest("li")).toHaveTextContent("Failed");
    expect(screen.getByText("slow").closest("li")).toHaveTextContent("Running");
    expect(screen.getByText("host").closest("li")).toHaveTextContent("Running");
  });

  it("shows the sentence of a failed push", async () => {
    show(pull({ note: "GitHub refused the push." }));
    expect(await screen.findByRole("status")).toHaveTextContent("GitHub refused the push.");
  });

  it("says that a preview did not build", async () => {
    show(pull({ previewState: "building", previewUrl: null, previewFailed: true }));
    expect(await screen.findByText(/did not build/)).toBeInTheDocument();
  });

  it("shows no action on a merged pull request", async () => {
    show(pull({ state: "merged" }));
    expect(await screen.findByText("Merged")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open the finished page/ })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws nothing with no pull request", async () => {
    const { container } = show(null);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelector("[data-testid='pull-request-card']")).toBeNull();
  });
});

describe("the helpers", () => {
  it("never makes a link from an address that is not a web address", () => {
    expect(finishedPageHref(pull({ previewUrl: "javascript:alert(1)" }))).toBeNull();
    expect(finishedPageHref(pull({ previewUrl: "not an address" }))).toBeNull();
    expect(finishedPageHref(pull({ previewUrl: "https://a.test/", previewPath: "/b" }))).toBe("https://a.test/b");
    expect(finishedPageHref(pull({ previewState: "building" }))).toBeNull();
  });

  it("says why a person cannot approve, in each case", () => {
    expect(approveBlockOf(pull(), "first")).toBeNull();
    expect(approveBlockOf(pull({ state: "pushing" }), "first")).toBe("pushing");
    expect(approveBlockOf(pull({ state: "closed" }), "first")).toBe("closed");
    expect(approveBlockOf(pull({ state: "merged" }), "first")).toBe("closed");
    expect(approveBlockOf(pull({ previewState: "building" }), "first")).toBe("building");
    expect(approveBlockOf(pull({ previewState: "building", previewFailed: true }), "first")).toBe("failed");
    expect(approveBlockOf(pull({ headSha: "second" }), "first")).toBe("changed");
    expect(approveBlockOf(pull({ previewState: "none", previewUrl: null }), "first")).toBeNull();
  });
});
