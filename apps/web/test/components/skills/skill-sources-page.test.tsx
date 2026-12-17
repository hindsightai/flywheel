import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SkillSourcesPage } from "../../../src/components/skills/skill-sources-page";
import { source, sourceId } from "../../../src/components/skills/test-fixtures";

const base = api(`/companies/${ids.company}`);
const routes = (items = [source()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/skill-sources`, body: { items } },
  { method: "POST" as const, path: `${base}/skill-sources`, status: 201, body: source() },
  { method: "POST" as const, path: `${base}/skill-sources/${sourceId}/refresh`, status: 200, body: source({ lastRefreshedAt: "2026-10-22T01:00:00.000Z", lastCommit: "abc", skillCount: 3 }) },
  { method: "DELETE" as const, path: `${base}/skill-sources/${sourceId}`, status: 204 },
];

describe("SkillSourcesPage", () => {
  it("shows the repository, the branch and the credential's name, and never a value", async () => {
    mockFetch(routes());
    renderWithProviders(<SkillSourcesPage />, { company: company() });
    expect(await screen.findByText("https://github.com/acme/skills.git")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("GIT_TOKEN")).toBeInTheDocument();
    expect(screen.getByTestId("source-status")).toHaveTextContent("Never refreshed");
  });

  it("says when it was last refreshed, how many skills it found, and what went wrong", async () => {
    mockFetch(routes([source({ lastRefreshedAt: "2026-10-22T01:00:00.000Z", skillCount: 3, lastError: "could not read from remote" })]));
    renderWithProviders(<SkillSourcesPage />, { company: company() });
    const status = await screen.findByTestId("source-status");
    expect(status).toHaveTextContent("3 skills");
    expect(status).toHaveTextContent("Last refresh failed: could not read from remote");
  });

  /** The form asks for the name of a secret, upper-cased as a vault key is; the value is entered on the vault page. */
  it("adds a repository naming its credential by vault key, or with none", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<SkillSourcesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Add a repository" }));
    await userEvent.type(screen.getByLabelText("Name"), "Team skills");
    await userEvent.type(screen.getByLabelText("Repository"), "https://github.com/acme/skills.git");
    await userEvent.type(screen.getByLabelText("Credential, by vault key"), "git_token");
    await userEvent.click(screen.getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ name: "Team skills", remoteUrl: "https://github.com/acme/skills.git", branch: "main", subpath: "", credentialKey: "GIT_TOKEN" });
  });

  it("sends no credential when the field is left empty", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<SkillSourcesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Add a repository" }));
    await userEvent.type(screen.getByLabelText("Name"), "Public");
    await userEvent.type(screen.getByLabelText("Repository"), "https://github.com/acme/public.git");
    await userEvent.click(screen.getByRole("button", { name: "Add it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect((calls.find((call) => call.method === "POST")?.body as { credentialKey: unknown }).credentialKey).toBeNull();
  });

  it("refreshes and removes from the row", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<SkillSourcesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/refresh"))).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });
});
