import { screen } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { MailDecision, rowTitle } from "@/components/inbox/mail-decision";
import { inboxActionIds } from "@/lib/inbox-actions";
import type { MailboxRow } from "@hindsightai/shared";

jest.mock("@/components/company-context", () => ({ useCompany: () => ({ id: "org", slug: "org" }) }));

const row = {
  key: "harness:codex_local:company-key:org", sender: "Flywheel", view: "required", since: new Date().toISOString(), access: null,
  source: { kind: "harness", action: "key", provider: "codex_local", taskCount: 7, teams: ["sales", "support"] },
} satisfies MailboxRow;

it("shows one secure replacement action to both affected teams", () => {
  expect(rowTitle(row)).toBe("Replace the Codex API key");
  for (const team of [null, "sales", "support", "design"]) {
    expect(inboxActionIds(team, undefined, [row], []).size).toBe(team === "design" ? 0 : 1);
  }
  renderWithProviders(<MailDecision row={row} />);
  expect(screen.getByText(/7 tasks are waiting/)).toBeVisible();
  expect(screen.getByLabelText(/API key/i)).toHaveAttribute("type", "password");
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("routes subscription users to the service machine instead of requesting a key", () => {
  const login = { ...row, source: { ...row.source, action: "login" as const } };
  expect(rowTitle(login)).toBe("Sign in again to Codex");
  renderWithProviders(<MailDecision row={login} />);
  expect(screen.getByText("codex login --device-auth")).toBeVisible();
  expect(screen.queryByLabelText(/API key/i)).toBeNull();
});
