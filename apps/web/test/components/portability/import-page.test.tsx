import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CompanyBundle, ImportPreview, ImportResult } from "@hindsightai/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ImportPage } from "../../../src/components/portability/import-page";

const base = api(`/companies/${ids.company}`);
const bundle = (): CompanyBundle => ({
  schema: "flywheel-company-bundle/2",
  generatedAt: "2026-10-22T09:00:00.000Z",
  source: { companyId: ids.other, companySlug: "northwind", companyName: "Northwind" },
  includes: { company: true, labels: true, agents: true, skills: true, tasks: true, routines: true, pipelines: true, documents: true },
  company: { name: "Northwind", slug: "northwind", description: "", taskKey: "NORTHW", settings: {} },
  labels: [],
  agents: [{ slug: "ada", name: "Ada", role: "ceo", title: "CEO", charter: "", status: "active", reportsToSlug: null, harness: null, heartbeat: {}, skillSlugs: [] }],
  skills: [],
  tasks: [],
  routines: [],
  pipelines: [],
  documents: [],
  envInputs: [{ key: "API_KEY", kind: "secret", requirement: "optional", usedBy: ["the organization's vault"] }],
});
const preview = (): ImportPreview => ({
  jobId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f11",
  company: { action: "reuse", name: "Acme", slug: "acme" },
  labels: [],
  agents: [{ ref: "ada", action: "create", plannedRef: "ada-2", reason: "ada is already here; renamed" }],
  skills: [],
  tasks: { create: 0, skip: 0 },
  routines: [],
  pipelines: [],
  documents: { create: 0, skip: 0 },
  envInputs: [{ key: "API_KEY", status: "missing", usedBy: ["the organization's vault"] }],
  warnings: ["ada reported to nobody."],
});
const result = (): ImportResult => ({ jobId: preview().jobId, company: { id: ids.company, name: "Acme", slug: "acme", action: "reused" }, labels: [], agents: [{ ref: "ada", id: ids.cmo, action: "created", plannedRef: "ada-2", reason: null }], skills: [], tasks: [], routines: [], pipelines: [], documents: { created: 0, skipped: 0 }, warnings: [] });
const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/import-jobs`, body: { items: [] } },
  { method: "POST", path: `${base}/imports/preview`, status: 200, body: preview() },
  { method: "POST", path: `${base}/imports/apply`, status: 201, body: result() },
];

describe("ImportPage", () => {
  /** The apply button does not exist until a preview of the same request has been on screen. */
  it.each(["flywheel-company-bundle/2", "flywheel-company-bundle/1", "hindsight-company-bundle/1"])("previews and imports %s with every collision named", async (schema) => {
    const calls = mockFetch(routes());
    renderWithProviders(<ImportPage />, { company: company() });
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
    const box = screen.getByLabelText("Or paste it");
    await userEvent.click(box);
    const input = schema.endsWith("/1") ? { ...bundle(), schema, projects: [], includes: { ...bundle().includes, projects: true } } : bundle();
    await userEvent.paste(JSON.stringify(input));
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    const plan = await screen.findByTestId("import-preview");
    expect(within(plan).getByText("→ ada-2")).toBeInTheDocument();
    expect(within(plan).getByText("ada is already here; renamed")).toBeInTheDocument();
    expect(within(screen.getByTestId("env-inputs")).getByText("not set")).toBeInTheDocument();
    expect(within(plan).getByText("ada reported to nobody.")).toBeInTheDocument();
    const previewCall = calls.find((call) => call.url.endsWith("/imports/preview"))!;
    expect(previewCall.body).toMatchObject({ target: { mode: "existing_company" }, collisionStrategy: "rename", pauseAutomations: true, source: { type: "inline" } });
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    const done = await screen.findByTestId("import-result");
    expect(within(done).getByText("Imported into Acme")).toBeInTheDocument();
    expect(within(done).getByText("1 Agents")).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/imports/apply"))).toBe(true));
  });

  it("sends a new company target with its slug, and the skip strategy, when asked", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<ImportPage />, { company: company() });
    await userEvent.click(screen.getByLabelText("Or paste it"));
    await userEvent.paste(JSON.stringify(bundle()));
    await userEvent.selectOptions(screen.getByLabelText("Where"), "new_company");
    await userEvent.type(screen.getByLabelText("New organization's slug"), "northwind-copy");
    await userEvent.selectOptions(screen.getByLabelText("When a name is taken"), "skip");
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByTestId("import-preview");
    expect(calls.find((call) => call.url.endsWith("/imports/preview"))!.body).toMatchObject({ target: { mode: "new_company", slug: "northwind-copy" }, collisionStrategy: "skip" });
  });

  it("explains why a legacy bundle with project data cannot be previewed", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<ImportPage />, { company: company() });
    await userEvent.click(screen.getByLabelText("Or paste it"));
    await userEvent.paste(JSON.stringify({ ...bundle(), schema: "flywheel-company-bundle/1", projects: [{ key: "OPS" }] }));
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bundles containing retired projects cannot be imported");
    expect(calls.some((call) => call.url.endsWith("/imports/preview"))).toBe(false);
  });

  it("identifies a malformed field in a recognized bundle", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<ImportPage />, { company: company() });
    await userEvent.click(screen.getByLabelText("Or paste it"));
    await userEvent.paste(JSON.stringify({ ...bundle(), agents: [{ ...bundle().agents[0], name: 42 }] }));
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("agents.0.name");
    expect(calls.some((call) => call.url.endsWith("/imports/preview"))).toBe(false);
  });

  it("refuses text that is not a bundle before asking the server", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<ImportPage />, { company: company() });
    await userEvent.click(screen.getByLabelText("Or paste it"));
    await userEvent.paste('{"schema":"nope"}');
    await userEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(await screen.findByText("That is not an organization bundle this version can read.")).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("/imports/preview"))).toBe(false);
  });
});
