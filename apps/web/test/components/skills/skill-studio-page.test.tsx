import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SkillStudioPage } from "../../../src/components/skills/skill-studio-page";
import { detail, skillId } from "../../../src/components/skills/test-fixtures";

const base = api(`/companies/${ids.company}`);
const routes = (current = detail(), extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/skills/${skillId}`, body: current },
  { path: `${base}/agents`, body: { items: [writer()] } },
  { path: `${base}/skills/${skillId}/test-inputs`, body: { items: [{ id: ids.task1, name: "Plain", prompt: "Say hello.", expects: [], createdAt: "2026-10-22T00:00:00.000Z" }] } },
  { path: `${base}/skills/${skillId}/test-runs`, body: { items: [] } },
  { path: `${base}/skills/${skillId}/comments`, body: { items: [] } },
  { method: "PUT" as const, path: `${base}/skills/${skillId}`, status: 200, body: current },
  { method: "PUT" as const, path: `${base}/skills/${skillId}/agents`, status: 200, body: current },
  { method: "POST" as const, path: `${base}/skills/${skillId}/test-runs`, status: 201, body: { id: ids.task2, skillId, versionNumber: 1, inputId: ids.task1, inputName: "Plain", agentId: ids.writer, status: "queued", runId: null, output: null, checks: [], error: null, startedAt: null, finishedAt: null, createdAt: "2026-10-22T00:00:00.000Z" } },
  { method: "POST" as const, path: new RegExp("/versions/\\d+/reset$"), status: 200, body: current },
  { method: "POST" as const, path: `${base}/skills/${skillId}/rename`, status: 200, body: current },
  { method: "POST" as const, path: `${base}/skills/${skillId}/fork`, status: 201, body: detail({ id: ids.task3, slug: "my-review" }) },
];

describe("SkillStudioPage", () => {
  /**
   * The page opens to read: SKILL.md as Markdown, no text box until Edit. Jest stands react-markdown in with a
   * stub that prints its source, so the test reads what the Markdown component was given.
   */
  it("opens SKILL.md in a reading view", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    const markdown = await screen.findByTestId("markdown");
    expect(markdown.textContent).toBe("# Review protocol\n\nRead the description first.");
    expect(screen.queryByRole("textbox", { name: "SKILL.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save a version" })).toBeNull();
    expect(screen.getByRole("button", { name: "SKILL.md" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("accepts the reviewed current files without requiring an edit or a special summary", async () => {
    const review = { taskId: ids.task1, base: null, incoming: { version: "3", digest: "incoming", files: [{ path: "SKILL.md", body: "Incoming wording" }] } };
    const skill = detail({ catalogReview: review });
    const calls = mockFetch(routes(skill));
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Accept current files" }));
    await waitFor(() => expect(calls.find(call => call.method === "PUT")?.body).toEqual({ files: skill.files, resolveCatalogReview: { taskId: ids.task1, currentVersion: skill.currentVersion } }));
  });

  it("shows the front matter of SKILL.md as labelled fields", async () => {
    const body = "---\nname: asking-for-and-doing-a-review\ndescription: >\n  How a review\n  is done here.\nversion: 2\ntags: [doctrine, review]\n---\n\n# Review protocol\n";
    mockFetch(routes(detail({ files: [{ path: "SKILL.md", body }] })));
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    const fields = await screen.findByTestId("front-matter");
    const value = (label: string) => within(fields).getByText(label).nextElementSibling?.textContent;
    expect(value("Name")).toBe("asking-for-and-doing-a-review");
    expect(value("Description")).toBe("How a review is done here.");
    expect(value("Version")).toBe("2");
    expect(value("Tags")).toBe("doctrinereview");
    expect(screen.queryByText(/^name:/)).toBeNull();
  });

  it("opens another file from the list", async () => {
    mockFetch(routes(detail({ files: [...detail().files, { path: "references/steps.md", body: "## Steps\n\n- First\n- Second\n" }] })));
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "references/steps.md" }));
    expect(screen.getByTestId("markdown").textContent).toBe("## Steps\n\n- First\n- Second\n");
    expect(screen.queryByTestId("front-matter")).toBeNull();
    expect(screen.getByRole("button", { name: "references/steps.md" })).toHaveAttribute("aria-current", "true");
  });

  /** Save is a new version of the whole file set, with the sentence that goes on it. Then the file reads again. */
  it("edits, saves a version with a summary, and goes back to reading", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const field = screen.getByLabelText("SKILL.md");
    expect((field as HTMLTextAreaElement).value).toContain("# Review protocol");
    await userEvent.type(field, "\nMore.");
    await userEvent.type(screen.getByLabelText("What changed"), "Added a line");
    await userEvent.click(screen.getByRole("button", { name: "Save a version" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))).toBe(true));
    const sent = calls.find((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))?.body as { files: { path: string; body: string }[]; summary: string };
    expect(sent.summary).toBe("Added a line");
    expect(sent.files[0]?.body).toContain("More.");
    await waitFor(() => expect(screen.queryByLabelText("SKILL.md")).toBeNull());
    expect(screen.getByTestId("markdown")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("cancels an edit without saving and goes back to reading", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("SKILL.md"), "\nThrown away.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("SKILL.md")).toBeNull();
    expect(screen.queryByText(/Thrown away/)).toBeNull();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("SKILL.md") as HTMLTextAreaElement).value).not.toContain("Thrown away.");
  });

  it("does not offer to save until something has changed", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Save a version" })).toBeDisabled();
  });

  it("adds a file to the set before saving", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.type(await screen.findByLabelText("Path"), "references/checklist.md");
    await userEvent.click(screen.getByRole("button", { name: "Add a file" }));
    expect(screen.getByLabelText("references/checklist.md")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save a version" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Save a version" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))).toBe(true));
    const sent = calls.find((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))?.body as { files: { path: string; body: string }[] };
    expect(sent.files.map((file) => file.path)).toEqual(["SKILL.md", "references/checklist.md"]);
  });

  /** The whole set of agents, as a task's labels are sent. */
  it("gives the skill to agents as a whole set", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByLabelText("Wren Ito", {}, { timeout: 5_000 }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    // `GET …/agents` is the roster; the write is the PUT on the skill.
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.url.endsWith("/agents"))).toBe(true));
    expect(calls.find((call) => call.method === "PUT" && call.url.endsWith("/agents"))?.body).toEqual({ agentIds: [ids.writer] });
  });

  it("tries the skill on an agent with a saved input", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.click(await screen.findByRole("combobox", { name: "Saved inputs" }));
    await userEvent.click(await screen.findByRole("option", { name: "Plain" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Run with" }));
    await userEvent.click(await screen.findByRole("option", { name: "Wren Ito" }));
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/test-runs") && call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/test-runs") && call.method === "POST")?.body).toEqual({ inputId: ids.task1, agentId: ids.writer });
  });

  it("lists every version and puts an older one back, never the current one", async () => {
    const calls = mockFetch(routes(detail({ currentVersion: 2, versions: [{ versionNumber: 2, declaredVersion: "2", summary: "Edited", author: null, createdAt: "2026-10-22T01:00:00.000Z" }, { versionNumber: 1, declaredVersion: "2", summary: "Installed", author: null, createdAt: "2026-10-22T00:00:00.000Z" }] })));
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    expect(await screen.findByText("Version 2")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Put this back" })).toHaveLength(1);
    const first = screen.getByText("Version 1").closest("li") as HTMLElement;
    await userEvent.click(within(first).getByRole("button", { name: "Put this back" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/versions/1/reset"))).toBe(true));
  });

  /** A rename takes a built-in skill out of the set that every agent reads. A fork is a new skill, so it stays. */
  it("has no rename for a built-in skill, and keeps the fork", async () => {
    mockFetch(routes(detail({ builtIn: true })));
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    expect(await screen.findByRole("button", { name: "Fork" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  });

  it("renames and forks under a new name", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.type(await screen.findByLabelText("New name"), "my-review");
    await userEvent.click(screen.getByRole("button", { name: "Fork" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/fork"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/fork"))?.body).toEqual({ slug: "my-review" });
  });
});
