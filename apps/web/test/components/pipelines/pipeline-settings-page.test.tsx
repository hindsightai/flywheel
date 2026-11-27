import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { PipelineSettingsPage } from "../../../src/components/pipelines/pipeline-settings-page";
import { pipeline, pipelineId, stageIds } from "../../../src/components/pipelines/test-fixtures";
import { skill } from "../../../src/components/skills/test-fixtures";

const base = api(`/companies/${ids.company}`);
const on = skill({ id: ids.task1, slug: "writing-a-draft", name: "Writing a draft" });
const off = skill({ id: ids.task2, slug: "reading-a-draft", name: "Reading a draft", enabled: false });
const builtIn = skill({ id: ids.task3, slug: "memory-protocol", name: "memory-protocol", builtIn: true });
// This one stands for a team's own copy of the slug. The page of the test has no team, so the copy has none here.
const copyOfBuiltIn = skill({ id: ids.document, slug: "memory-protocol", name: "The team's memory", teamId: null });
const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/pipelines/${pipelineId}`, body: pipeline() },
  { path: `${base}/pipelines/${pipelineId}/health`, body: { stages: [] } },
  { path: `${base}/business-functions`, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [] } },
  { path: `${base}/skills`, body: { items: [on, off, builtIn, copyOfBuiltIn] } },
];
const openSkillPicker = async () => {
  const row = await screen.findByTestId(`stage-${stageIds.triage}`);
  await userEvent.click(within(row).getByRole("combobox", { name: "Skill" }));
};

describe("the skill of a stage on the stage settings", () => {
  it("offers the skills that are on, and leaves out a skill that is off", async () => {
    mockFetch(routes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    await openSkillPicker();
    expect(await screen.findByRole("option", { name: "Writing a draft" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "None" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Reading a draft" })).toBeNull();
  });

  /** Every agent reads a built-in skill in every run, so a stage does not take one. The server refuses it too. */
  it("leaves out a built-in skill, and each skill with the slug of one", async () => {
    mockFetch(routes());
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    await openSkillPicker();
    expect(await screen.findByRole("option", { name: "Writing a draft" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "memory-protocol" })).toBeNull();
    expect(screen.queryByRole("option", { name: "The team's memory" })).toBeNull();
  });

  it("sends the skill that the person picks, and shows the refusal of the server", async () => {
    const refusal = "A stage can use only a skill of its team or of the organization";
    const calls = mockFetch(routes([{ method: "PATCH" as const, path: `${base}/pipelines/${pipelineId}/stages/${stageIds.triage}`, status: 400, body: apiError("validation_failed", refusal, { field: "skillId" }) }]));
    renderWithProviders(<PipelineSettingsPage pipelineId={pipelineId} />, { company: company() });
    await openSkillPicker();
    await userEvent.click(await screen.findByRole("option", { name: "Writing a draft" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ skillId: ids.task1 }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal, undefined));
  });
});
