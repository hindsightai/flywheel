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
  it("shows the files as text, SKILL.md first", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    expect(((await screen.findByLabelText("SKILL.md")) as HTMLTextAreaElement).value).toContain("# Review protocol");
  });

  /** Save is a new version of the whole file set, with the sentence that goes on it. */
  it("saves an edit as a version with a summary", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    const field = await screen.findByLabelText("SKILL.md");
    await userEvent.type(field, "\nMore.");
    await userEvent.type(screen.getByLabelText("What changed"), "Added a line");
    await userEvent.click(screen.getByRole("button", { name: "Save a version" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))).toBe(true));
    const sent = calls.find((call) => call.method === "PUT" && call.url.endsWith(`/skills/${skillId}`))?.body as { files: { path: string; body: string }[]; summary: string };
    expect(sent.summary).toBe("Added a line");
    expect(sent.files[0]?.body).toContain("More.");
  });

  it("does not offer to save until something has changed", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await screen.findByLabelText("SKILL.md");
    expect(screen.getByRole("button", { name: "Save a version" })).toBeDisabled();
  });

  it("adds a file to the set before saving", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillStudioPage skillId={skillId} />, { company: company() });
    await userEvent.type(await screen.findByLabelText("Path"), "references/checklist.md");
    await userEvent.click(screen.getByRole("button", { name: "Add a file" }));
    expect(screen.getByLabelText("references/checklist.md")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save a version" })).toBeEnabled();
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
