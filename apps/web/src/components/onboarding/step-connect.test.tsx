import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ClaudeLoginStatus } from "@hindsight-os/shared";
import { api, codexHarness, company, detectedHarness, harness, harnessList, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { StepConnect } from "./step-connect";

const needsLogin = harness({ status: "needs_login", account: null });
const sessionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff0";
const session = (status: ClaudeLoginStatus, url: string | null = null) => ({ id: sessionId, status, url, error: null });

const connect = () => <StepConnect companyId={ids.company} selection={null} onSelect={() => {}} onBack={() => {}} onContinue={() => {}} />;

describe("StepConnect", () => {
  it("runs the Claude Code sign-in: Sign in → open the page → paste the code → Signed in", async () => {
    const user = userEvent.setup();
    let polls = 0;
    mockFetch([
      { path: /instance\/harnesses\?/, body: harnessList([needsLogin], null) },
      { method: "POST", path: api("/instance/harnesses/claude_local/login"), body: session("starting") },
      { path: new RegExp(`login/${sessionId}$`), body: () => (polls++ < 1 ? session("waiting_for_code", "https://claude.ai/oauth/authorize?x") : session("completed")) },
      { method: "POST", path: /login\/.*\/code$/, body: session("completing") },
    ]);
    renderWithProviders(connect(), { company: company() });
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    const link = await screen.findByRole("link", { name: "Open the sign-in page" });
    expect(link).toHaveAttribute("href", "https://claude.ai/oauth/authorize?x");
    await user.type(screen.getByLabelText("Code"), "abcdefgh1234");
    await user.click(screen.getByRole("button", { name: "Finish sign-in" }));
    await waitFor(() => expect(screen.getByText("Signed in")).toBeInTheDocument(), { timeout: 3000 });
  });

  it("stores a pasted API key as a company secret and re-checks the harness", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: /instance\/harnesses\?/, body: harnessList([needsLogin], null) },
      { method: "PUT", path: api(`/companies/${ids.company}/secrets/ANTHROPIC_API_KEY`), status: 204 },
    ]);
    renderWithProviders(connect(), { company: company() });
    await user.click(await screen.findByRole("button", { name: "Use an API key instead" }));
    await user.type(screen.getByLabelText("API key"), "sk-ant-123");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/secrets/ANTHROPIC_API_KEY"))).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ value: "sk-ant-123" });
    await waitFor(() => expect(calls.filter((c) => c.url.includes("/instance/harnesses?")).length).toBeGreaterThanOrEqual(2));
  });

  /** What this machine actually reports when `claude auth status` is slow: installed, sign-in unanswered. Say so, and let the walk go on. */
  it("does not strand the operator when the sign-in check did not answer", async () => {
    const detail = "Installed, but the sign-in check did not answer within 15 s.";
    mockFetch([{ path: /instance\/harnesses\?/, body: harnessList([harness({ status: "unknown", account: null, detail, detailCode: "probe_timeout" })], null) }]);
    renderWithProviders(connect(), { company: company() });
    const tile = await screen.findByRole("radio", { name: /Claude Code/ });
    expect(tile).toBeChecked();
    expect(within(tile).getByText("Sign-in unknown")).toBeInTheDocument();
    expect(within(tile).getByText(detail)).toBeInTheDocument();
    // There is no agent yet, so the next step named here is the one this screen has: carry on.
    expect(within(tile).getByText("You can carry on; if it turns out not to be signed in, the Chief says so the first time you talk to her.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    // The repair paths are still offered, and nothing claims a sign-in is missing.
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  /** Only the coding agents an adapter can run are a choice here; the ones already signed in come first and the first is selected. */
  it("offers the coding agents best-first and never the plain command harnesses", async () => {
    const items = [harness({ status: "needs_login", account: null }), codexHarness({ status: "ready", account: "ChatGPT" }), detectedHarness(), detectedHarness({ kind: "cursor", label: "Cursor", binary: "cursor-agent", status: "ready", adapter: false, fields: [] })];
    mockFetch([{ path: /instance\/harnesses\?/, body: harnessList(items, "codex_local") }]);
    renderWithProviders(connect(), { company: company() });
    const radios = await screen.findAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("data-kind"))).toEqual(["codex_local", "claude_local"]);
    expect(radios[0]).toBeChecked();
    expect(screen.queryByRole("radio", { name: /Command/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Cursor/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });
});
