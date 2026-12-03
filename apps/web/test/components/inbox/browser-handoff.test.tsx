import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import type { AccessRequest, MailboxRow } from "@hindsight-os/shared";
import { MailDecision } from "@/components/inbox/mail-decision";
const mockStart = jest.fn();
jest.mock("@/lib/api/access-requests", () => ({
  useSignInForAccessRequest: () => ({ mutate: mockStart }),
  useDeclineAccessRequest: () => ({ mutate: jest.fn() }),
  useUseSavedLogin: () => ({ mutate: jest.fn() }),
}));
jest.mock("@/components/tasks/task-browser-panel", () => ({
  TaskBrowserPanel: ({ browserId, taskId }: { browserId: string; taskId: string }) => (
    <p>
      {taskId}/{browserId}
    </p>
  ),
}));
function row(id: string): MailboxRow {
  const request = { id, account: "YouTube", purpose: "Connect the channel", origins: ["https://youtube.com"] } as AccessRequest;
  return {
    key: "access_request:" + id,
    since: new Date().toISOString(),
    view: "required",
    access: request,
    source: {
      kind: "decision",
      decision: {
        kind: "access_request",
        request,
        since: new Date().toISOString(),
        sentence: "access_request",
        params: {},
        actions: ["sign_in", "decline"],
      },
    },
  };
}
it("resumes only the browser started for this request", async () => {
  const user = userEvent.setup();
  const one = "7be93659-f8ac-4ddb-ba3b-6fd8f0a2fb98",
    two = "893a2008-233a-4338-b67b-80b6429e6d86";
  mockStart.mockImplementation(({ id }, { onSuccess }) => onSuccess({ taskId: one, taskIdentifier: "TASK-1", browserId: id === "one" ? one : two }));
  const first = row("one"),
    second = row("two");
  const { rerender } = renderWithProviders(<MailDecision key={first.key} row={first} />, { company: company() });
  await user.click(screen.getByRole("button", { name: "Open built-in browser" }));
  const dialog = screen.getByRole("dialog", { name: "Live browser" });
  expect(within(dialog).getByText(one + "/" + one)).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  const resume = screen.getByRole("button", { name: "Resume browser" });
  expect(resume).toHaveFocus();
  await user.click(resume);
  expect(within(screen.getByRole("dialog")).getByText(one + "/" + one)).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(<MailDecision key={second.key} row={second} />);
  await user.click(screen.getByRole("button", { name: "Open built-in browser" }));
  expect(screen.getByText(one + "/" + two)).toBeInTheDocument();
  rerender(<MailDecision key={first.key} row={first} />);
  await user.click(screen.getByRole("button", { name: "Resume browser" }));
  expect(screen.getByText(one + "/" + one)).toBeInTheDocument();
  expect(mockStart).toHaveBeenCalledTimes(2);
});

it("shows both the built-in browser and Composio when a request has an explicit sign-in URL", () => {
  sessionStorage.clear();
  const item = row("both");
  item.access!.ways = {
    identity: "youtube", name: "YouTube", logo: null, connected: false,
    ways: [{ kind: "aggregator", provider: "composio", held: true }],
  };
  renderWithProviders(<MailDecision row={item} />, { company: company() });
  expect(screen.getByRole("button", { name: "Open built-in browser" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Connect with Composio" })).toBeInTheDocument();
});

it("offers the saved login alongside a browser and refreshes browser controls for a new attempt", async () => {
  const user = userEvent.setup();
  const browserId = "7be93659-f8ac-4ddb-ba3b-6fd8f0a2fb98";
  const item = row("retry");
  item.access!.target = { resourceId: "@gopher8556", name: "Gopher" };
  item.access!.expectedAttemptId = browserId;
  item.access!.sameLogin = { identityId: browserId, name: "Google" };
  mockStart.mockImplementation((_input, { onSuccess }) => onSuccess({
    taskId: browserId, taskIdentifier: "TASK-1", browserId, connectionId: browserId, identityId: browserId,
  }));
  const { rerender } = renderWithProviders(<MailDecision row={item} />, { company: company() });
  expect(screen.getByRole("button", { name: "Use Google" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Open built-in browser" }));
  expect(mockStart).toHaveBeenLastCalledWith({ id: item.access!.id, expectedAttemptId: browserId }, expect.anything());
  const retry = { ...item, access: { ...item.access!, expectedAttemptId: "893a2008-233a-4338-b67b-80b6429e6d86" } };
  rerender(<MailDecision row={retry} />);
  expect(screen.getByRole("button", { name: "Open built-in browser" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Resume browser" })).toBeNull();
});

it("offers Composio without a browser when it is the only method", () => {
  const item = row("connector-only");
  item.access!.origins = [];
  item.access!.ways = { identity: "youtube", name: "YouTube", logo: null, connected: false,
    ways: [{ kind: "aggregator", provider: "composio", held: true }] };
  renderWithProviders(<MailDecision row={item} />, { company: company() });
  expect(screen.getByRole("button", { name: "Connect with Composio" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open built-in browser" })).toBeNull();
});
