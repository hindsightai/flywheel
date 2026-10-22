import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DecisionSettingsPanels } from "./decision-settings-panels";

const base = api(`/companies/${ids.company}`);

const example = (overrides: Record<string, unknown> = {}) => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fc1",
  decisionId: null,
  question: "Deploy on a Friday?",
  detail: "",
  chosenLabel: "No",
  reason: "Nobody is around to fix it.",
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/decisions-retention`, body: { keepDecidedDays: 90, autoArchive: false, updatedAt: null } },
  { method: "PATCH" as const, path: `${base}/decisions-retention`, status: 200, body: { keepDecidedDays: 7, autoArchive: false, updatedAt: "2026-10-22T00:00:00.000Z" } },
  { path: `${base}/decisions-model`, body: { current: null } },
  { path: `${base}/decisions-model/availability`, body: { items: [{ harnessKind: "claude_local", label: "Claude Code", configured: true }, { harnessKind: "process", label: "Process", configured: false }] } },
  { method: "PUT" as const, path: `${base}/decisions-model`, status: 200, body: { current: { harnessKind: "claude_local", model: null, note: "", chosenAt: "2026-10-22T00:00:00.000Z" } } },
  { method: "POST" as const, path: `${base}/decisions-model/test`, status: 200, body: { ok: false, harnessKind: null, reason: "no_model_chosen" } },
  { path: `${base}/decision-examples`, body: { items: [example()] } },
  { path: `${base}/decision-examples/preview`, body: { total: 1, lines: ['{"question":"Deploy on a Friday?","detail":"","answer":"No","reason":"Nobody is around to fix it.","decidedAt":"2026-10-22T00:00:00.000Z"}'] } },
];

const render = () => renderWithProviders(<DecisionSettingsPanels companyId={ids.company} />, { company: company() });

describe("the retention panel", () => {
  it("shows the default horizon before anybody has set one", async () => {
    mockFetch(routes());
    render();
    expect(await screen.findByLabelText("Keep answered decisions for")).toHaveValue(90);
  });

  /** One field at a time: a patch of the horizon must not silently turn auto-archiving on or off. */
  it("sends only the field that changed", async () => {
    const calls = mockFetch(routes());
    render();
    const field = await screen.findByLabelText("Keep answered decisions for");
    await userEvent.clear(field);
    await userEvent.type(field, "7");
    await userEvent.click(screen.getAllByRole("button", { name: "Save" })[0] as HTMLElement);
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ keepDecidedDays: 7 });
  });

  it("sends only the switch when the switch is what moved", async () => {
    const calls = mockFetch(routes());
    render();
    await userEvent.click(await screen.findByLabelText("Archive past the horizon on its own"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ autoArchive: true });
  });
});

describe("the summary model panel", () => {
  /** D5: nothing chosen is the default, and it says so rather than looking broken. */
  it("says nothing is chosen, and reports that when tested", async () => {
    mockFetch(routes());
    render();
    expect(await screen.findByTestId("decision-model-current")).toHaveTextContent("Nothing chosen");
    await userEvent.click(screen.getByRole("button", { name: "Test it" }));
    // On the panel, not only in a toast: a toast is gone in four seconds and this is a sentence to act on.
    expect(await screen.findByTestId("decision-model-test")).toHaveTextContent("Nothing is chosen, so there is no summary. Everything else works.");
  });

  /** Only the harnesses this instance has, each saying whether it is ready. No second credential to enter. */
  it("lists the instance's own harnesses and which are ready", async () => {
    mockFetch(routes());
    render();
    expect(await screen.findByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("Not configured")).toBeInTheDocument();
  });

  it("sends an empty model as null rather than an empty string", async () => {
    const calls = mockFetch(routes());
    render();
    await userEvent.click((await screen.findAllByRole("button", { name: "Use this one" }))[0] as HTMLElement);
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ harnessKind: "claude_local", model: null, note: "" });
  });
});

describe("the what-was-learned panel", () => {
  /** It is a query over every example, so it is asked for when somebody opens the panel. */
  it("asks for the examples only once opened", async () => {
    const calls = mockFetch(routes());
    render();
    await screen.findByText("What was learned");
    expect(calls.some((call) => call.url.endsWith("/decision-examples"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "What was learned" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/decision-examples"))).toBe(true));
    expect(await screen.findByText("Deploy on a Friday?")).toBeInTheDocument();
  });

  /** The export is a plain download link, so the browser saves the file rather than a fetch holding it. */
  it("offers the export as a download link and previews the lines", async () => {
    mockFetch(routes());
    render();
    await userEvent.click(screen.getByRole("button", { name: "What was learned" }));
    const link = await screen.findByRole("link", { name: "Download all of them" });
    expect(link).toHaveAttribute("download");
    expect(link).toHaveAttribute("href", `${base}/decision-examples/export.jsonl`);
    expect(screen.getByText(/"question":"Deploy on a Friday\?"/)).toBeInTheDocument();
  });

  it("corrects the sentence on one that was remembered wrong", async () => {
    const calls = mockFetch(routes([{ method: "PATCH" as const, path: new RegExp("/decision-examples/[0-9a-f-]+$"), status: 200, body: example({ reason: "Nobody is around on Saturday." }) }]));
    render();
    await userEvent.click(screen.getByRole("button", { name: "What was learned" }));
    await userEvent.click(await screen.findByRole("button", { name: "Correct it" }));
    const row = screen.getByText("Deploy on a Friday?").closest("li") as HTMLElement;
    const field = within(row).getByLabelText("Why");
    await userEvent.clear(field);
    await userEvent.type(field, "Nobody is around on Saturday.");
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH" && call.url.includes("/decision-examples/"))).toBe(true));
    expect(calls.find((call) => call.method === "PATCH" && call.url.includes("/decision-examples/"))?.body).toEqual({ reason: "Nobody is around on Saturday." });
  });
});
