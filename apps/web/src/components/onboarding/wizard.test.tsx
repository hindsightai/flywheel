import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, codexHarness, company, harness, harnessList, ids, onboardingResult } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OnboardingWizard } from "./wizard";

const onboarding = api(`/companies/${ids.company}/onboarding`);
const companiesRoute = (items: ReturnType<typeof company>[] = []): MockRoute => ({ path: api("/companies"), body: { items } });

beforeEach(() => window.sessionStorage.clear());

describe("OnboardingWizard", () => {
  it("walks name → connect (Claude Code already selected) → review → the company", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      companiesRoute(),
      { method: "POST", path: api("/companies"), body: company() },
      { path: /instance\/harnesses/, body: harnessList([harness(), codexHarness()], "claude_local") },
      { method: "POST", path: onboarding, body: onboardingResult() },
    ]);
    renderWithProviders(<OnboardingWizard />);
    expect(screen.getByRole("heading", { name: "What is your organization called?" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Organization name"), "Acme Video");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "What should your Chief of Staff run on?" })).toBeInTheDocument();
    const claude = await screen.findByRole("radio", { name: /Claude Code/ });
    expect(claude).toBeChecked();
    expect(within(claude).getByText("Signed in")).toBeInTheDocument();
    expect(within(claude).getByText("a@b.c · max")).toBeInTheDocument();
    expect(within(screen.getByRole("radio", { name: /Codex/ })).getByText("Not signed in")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("heading", { name: "Ready to start?" })).toBeInTheDocument();
    expect(screen.getByText("Acme Video", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("Chief of Staff", { selector: "dt" })).toBeInTheDocument();
    expect(screen.getByText("Chief")).toBeInTheDocument();
    expect(screen.getByText("Claude Code", { selector: "dd" })).toBeInTheDocument();
    expect(screen.queryByText(/Get Acme Video running/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    // P10a: the company's home is the Chief's conversation.
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme"));
    expect(calls.find((c) => c.url.endsWith("/onboarding"))?.body).toEqual({ harness: { kind: "claude_local" } });
  });

  it("creates the company with the derived slug and task key, like the create form", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      companiesRoute(),
      { method: "POST", path: api("/companies"), body: company() },
      { path: /instance\/harnesses/, body: harnessList([harness()], "claude_local") },
    ]);
    renderWithProviders(<OnboardingWizard />);
    await user.type(screen.getByLabelText("Organization name"), "Acme Video");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "What should your Chief of Staff run on?" });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Acme Video", slug: "acme-video", taskKey: "ACMEVI" });
  });

  /** The whole point of this screen: one answer from the operator, and everything else detected or defaulted. */
  it("asks for the organization name and nothing else: no CEO to name, no model to choose", async () => {
    const user = userEvent.setup();
    mockFetch([
      companiesRoute(),
      { method: "POST", path: api("/companies"), body: company() },
      { path: /instance\/harnesses/, body: harnessList([harness(), codexHarness()], "claude_local") },
      { method: "POST", path: onboarding, body: onboardingResult() },
    ]);
    renderWithProviders(<OnboardingWizard />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    await user.type(screen.getByLabelText("Organization name"), "Acme Video");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await screen.findByRole("heading", { name: "What should your Chief of Staff run on?" });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await screen.findByRole("heading", { name: "Ready to start?" });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  });

  it("shows install commands and no way forward when nothing is installed", async () => {
    const user = userEvent.setup();
    mockFetch([
      companiesRoute(),
      { method: "POST", path: api("/companies"), body: company() },
      { path: /instance\/harnesses/, body: harnessList([harness({ status: "missing", path: null, version: null, account: null }), codexHarness({ status: "missing", path: null, version: null })], null) },
    ]);
    renderWithProviders(<OnboardingWizard />);
    await user.type(screen.getByLabelText("Organization name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("No coding agent found. Install one of these, then check again.")).toBeInTheDocument();
    expect(screen.getByText("npm install -g @anthropic-ai/claude-code")).toBeInTheDocument();
    expect(screen.getByText("npm install -g @openai/codex")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  /**
   * The first step asks for a name and nothing else, so it must not go looking at the machine. A prefetch used to
   * run here to "warm" detection, on two assumptions that were both false: that the server cached the answer, and
   * that the connect step would reuse it. It asked under a different key, so nothing read the result — and while
   * detection still sent a turn to the model, that was an entire extra model call per wizard, spent on nothing.
   */
  it("does not go looking at the machine until the step that needs it", async () => {
    const calls = mockFetch([
      companiesRoute(),{ path: /instance\/harnesses/, body: harnessList([harness()], "claude_local") }]);
    renderWithProviders(<OnboardingWizard />);
    expect(await screen.findByRole("heading", { name: "What is your organization called?" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument());
    expect(calls.some((c) => c.url === api("/instance/harnesses"))).toBe(false);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("comes back to the connect step after a reload, for the company it already created", async () => {
    window.sessionStorage.setItem("hos-onboarding", JSON.stringify({ company: company() }));
    const calls = mockFetch([
      companiesRoute(),{ path: /instance\/harnesses/, body: harnessList([harness()], "claude_local") }]);
    renderWithProviders(<OnboardingWizard />);
    expect(await screen.findByRole("heading", { name: "What should your Chief of Staff run on?" })).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  /** P9c: a second company starts here too, so there has to be a way back to the one just left. */
  it("offers a way back to the current company when one exists, and none on a first run", async () => {
    document.cookie = "hos-last-company=acme; path=/";
    mockFetch([companiesRoute([company()])]);
    const first = renderWithProviders(<OnboardingWizard />);
    const back = await screen.findByRole("link", { name: "Back to Acme Video" });
    expect(back).toHaveAttribute("href", "/c/acme");
    first.unmount();

    mockFetch([companiesRoute([])]);
    renderWithProviders(<OnboardingWizard />);
    await screen.findByRole("heading", { name: "What is your organization called?" });
    expect(screen.queryByRole("link", { name: /Back to/ })).toBeNull();
    document.cookie = "hos-last-company=; path=/; max-age=0";
  });
});
