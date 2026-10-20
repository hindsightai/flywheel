import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ApprovalDetail } from "@hindsight-os/shared";
import { api, approval, cmo, company, ids, me, task, taskSummary, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ApprovalDetailPage } from "./approval-detail";

const base = api(`/companies/${ids.company}`);
const post = { kind: "post", body: "We shipped it.", imageUrl: null, account: "linkedin:acme", scheduledAt: null } as const;

function detail(overrides: Partial<ApprovalDetail> = {}): ApprovalDetail {
  return {
    ...approval({ title: "Publish the launch post", rationale: "The copy is signed off and the image is final.", subject: post }),
    tasks: [taskSummary(task({ identifier: "OPS-12", title: "Launch" }))],
    comments: [
      { id: ids.comment, companyId: ids.company, approvalId: ids.approval, author: { kind: "agent", id: ids.cmo }, body: "Anything else you need?", createdAt: "2026-10-19T08:00:00.000Z" },
      { id: ids.activity, companyId: ids.company, approvalId: ids.approval, author: { kind: "user", id: ids.operator }, body: "Checking the image now.", createdAt: "2026-10-19T09:00:00.000Z" },
    ],
    ...overrides,
  };
}

const routes = (row: ApprovalDetail = detail()): MockRoute[] => [
  { path: `${base}/approvals/${ids.approval}`, body: row },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

const open = () => renderWithProviders(<ApprovalDetailPage approvalId={ids.approval} />, { company: company() });

describe("ApprovalDetailPage", () => {
  it("shows the subject, the rationale, the tasks it holds up as links, and the conversation oldest first", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByText("We shipped it.")).toBeInTheDocument();
    expect(screen.getByText("The copy is signed off and the image is final.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /OPS-12/ })).toHaveAttribute("href", "/c/acme/tasks/OPS-12");
    const comments = screen.getAllByRole("listitem");
    expect(comments[0]).toHaveTextContent("Anything else you need?");
    expect(comments[1]).toHaveTextContent("Checking the image now.");
    // The one place identifiers appear is the collapsed disclosure, never the primary content.
    expect(screen.getByRole("button", { name: "Identifiers and references" })).toHaveAttribute("aria-expanded", "false");
  });

  it("carries exactly one gradient button, and it is Approve", async () => {
    mockFetch(routes());
    const { container } = open();
    await screen.findByText("We shipped it.");
    // `Avatar` paints itself with the same gradient token, so the rule is about buttons: one primary action per view.
    const gradients = container.querySelectorAll("button.bg-primary-gradient");
    expect(gradients).toHaveLength(1);
    expect(gradients[0]).toHaveTextContent("Approve");
  });

  it("decides and comments from the one approval it shows", async () => {
    const calls = mockFetch([
      ...routes(),
      { method: "POST", path: `${base}/approvals/${ids.approval}/approve`, body: () => approval({ status: "approved" }) },
      { method: "POST", path: `${base}/approvals/${ids.approval}/comments`, body: (body: unknown) => ({ id: ids.activity2, companyId: ids.company, approvalId: ids.approval, author: { kind: "user", id: ids.operator }, body: (body as { body: string }).body, createdAt: "2026-10-19T10:00:00.000Z" }) },
    ]);
    open();
    await userEvent.type(await screen.findByLabelText("Comment"), "Which account does it go out from?");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls.find((c) => c.url === `${base}/approvals/${ids.approval}/comments`)?.body).toEqual({ body: "Which account does it go out from?" }));
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls.some((c) => c.url === `${base}/approvals/${ids.approval}/approve`)).toBe(true));
  });

  it("shows a decided approval's status and note with the buttons gone, and never a Resubmit", async () => {
    mockFetch(routes(detail({ status: "approved", decisionNote: "Send it.", decidedBy: { kind: "user", id: ids.operator }, decidedAt: "2026-10-19T10:00:00.000Z" })));
    open();
    expect(await screen.findByText("Approved")).toBeInTheDocument();
    expect(screen.getByText("Send it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for a revision" })).toBeNull();
    expect(screen.queryByRole("button", { name: /resubmit/i })).toBeNull();
  });
});
