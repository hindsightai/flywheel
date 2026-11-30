import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { skill } from "@/components/skills/test-fixtures";
import { api, company, ids } from "@test/fixtures";
import { anUpdate, instanceRoute } from "@test/instance-fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { UpdatesPage } from "../../../src/components/settings/updates-page";

const base = api(`/companies/${ids.company}`);
const skillsRoute = (items: ReturnType<typeof skill>[]) => ({ path: `${base}/skills`, body: { items } });
const show = () => renderWithProviders(<UpdatesPage />, { company: company() });

describe("UpdatesPage", () => {
  it("names the running version and says it is the newest, with the time of the check", async () => {
    mockFetch([instanceRoute()]);
    show();
    expect(await screen.findByText("You run Hindsight OS 0.2.1.")).toBeInTheDocument();
    expect(screen.getByText("This is the newest version. Checked Nov 12, 2026, 10:00 AM.")).toBeInTheDocument();
    expect(screen.queryByText("hindsight-os update")).toBeNull();
  });

  it("shows a new version, its notes, and the command that installs it", async () => {
    mockFetch([instanceRoute({ update: anUpdate })]);
    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    show();
    expect(await screen.findByRole("heading", { name: "0.3.0 is available" })).toBeInTheDocument();
    expect(screen.getByText("Agents retry a failed run once.")).toBeInTheDocument();
    expect(screen.getByText("The Home page loads faster.")).toBeInTheDocument();
    expect(screen.getByText("hindsight-os update")).toBeInTheDocument();
    expect(screen.getByText("It waits for running work to finish, backs up your data, and starts 0.3.0. If 0.3.0 fails to start, it puts 0.2.1 back.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("hindsight-os update");
  });

  it("says when the last check failed", async () => {
    mockFetch([instanceRoute({ releaseCheck: { checkedAt: "2026-11-12T10:00:00.000Z", failedAt: "2026-11-13T10:00:00.000Z", problem: "failed" } })]);
    show();
    expect(await screen.findByText("The last check for a new version failed on Nov 13, 2026, 10:00 AM. Hindsight OS tries again in 24 hours.")).toBeInTheDocument();
    expect(screen.queryByText(/This is the newest version/)).toBeNull();
  });

  it("says when no check has run yet", async () => {
    mockFetch([instanceRoute({ releaseCheck: null })]);
    show();
    expect(await screen.findByText("Hindsight OS checks for a new version once a day. No check has run yet.")).toBeInTheDocument();
  });

  it("says a server that runs from a checkout has no version to update", async () => {
    mockFetch([instanceRoute({ version: "development", releaseCheck: null })]);
    show();
    expect(await screen.findByText("This server runs from a checkout. It has no release to update.")).toBeInTheDocument();
  });

  it("lists the shipped skills with an update, and says how many nobody changed", async () => {
    mockFetch([
      instanceRoute(),
      skillsRoute([
        skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f01", slug: "asking-for-and-doing-a-review", updateAvailable: true }),
        skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02", slug: "starting-and-ending-a-task", updateAvailable: true, edited: true }),
        skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f03", slug: "house-style" }),
      ]),
    ]);
    show();
    const section = await screen.findByRole("region", { name: "Skills" });
    expect(within(section).getByText("2 skills have an update. 1 of them was never changed here.")).toBeInTheDocument();
    expect(within(section).getByText("asking-for-and-doing-a-review")).toBeInTheDocument();
    expect(within(section).getByText("starting-and-ending-a-task")).toBeInTheDocument();
    expect(within(section).queryByText("house-style")).toBeNull();
    expect(within(section).getByText("Changed here")).toBeInTheDocument();
  });

  it("updates every unedited skill in one act, and says how many it updated", async () => {
    const calls = mockFetch([
      instanceRoute(),
      skillsRoute([skill({ updateAvailable: true }), skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02", slug: "starting-and-ending-a-task", updateAvailable: true, edited: true })]),
      { method: "POST", path: `${base}/skills/update-unedited`, status: 200, body: { updated: [skill()], skipped: [skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02", slug: "starting-and-ending-a-task", updateAvailable: true, edited: true })], failed: [] } },
    ]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Update all unedited" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${base}/skills/update-unedited`)).toBe(true));
    expect(await screen.findByText("Updated 1 skill. 1 changed skill kept its changes.")).toBeInTheDocument();
  });

  it("has no skills section when no skill has an update", async () => {
    const calls = mockFetch([instanceRoute(), skillsRoute([skill()])]);
    show();
    await screen.findByText("You run Hindsight OS 0.2.1.");
    await waitFor(() => expect(calls.some((call) => call.url === `${base}/skills`)).toBe(true));
    expect(screen.queryByRole("region", { name: "Skills" })).toBeNull();
  });

  it("says it is reading while the version loads", () => {
    global.fetch = jest.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    show();
    expect(screen.getByText("Reading the version of this server.")).toBeInTheDocument();
  });

  it("says when it could not read the version", async () => {
    mockFetch([{ path: api("/instance"), status: 500, body: apiError("internal", "boom") }]);
    show();
    expect(await screen.findByText("Could not read the version of this server.")).toBeInTheDocument();
  });

  it("names the token when the registry refused this machine", async () => {
    mockFetch([instanceRoute({ releaseCheck: { checkedAt: null, failedAt: "2026-11-13T10:00:00.000Z", problem: "no-access" } })]);
    show();
    expect(await screen.findByText("The package registry refused this machine. Add a GitHub token with read:packages to ~/.npmrc on the machine that runs Hindsight OS.")).toBeInTheDocument();
  });

  it("says the release channel has no version, and where to find out which channel has one", async () => {
    mockFetch([instanceRoute({ releaseCheck: { checkedAt: null, failedAt: "2026-11-13T10:00:00.000Z", problem: "no-version" } })]);
    show();
    expect(
      await screen.findByText("No version is published on your release channel yet. Run hindsight-os update on the machine that runs Hindsight OS. It says which channel has a version."),
    ).toBeInTheDocument();
  });

  it("says the copy failed when the browser has no clipboard", async () => {
    mockFetch([instanceRoute({ update: anUpdate })]);
    Object.assign(navigator, { clipboard: undefined });
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Copy" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The browser did not allow the copy. Select the command and copy it."));
  });

  it("says how many skill updates failed", async () => {
    const other = skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f02", slug: "starting-and-ending-a-task", updateAvailable: true });
    mockFetch([
      instanceRoute(),
      skillsRoute([skill({ updateAvailable: true }), other]),
      { method: "POST", path: `${base}/skills/update-unedited`, status: 200, body: { updated: [skill()], skipped: [], failed: [{ skill: other, reason: "SKILL.md has no frontmatter" }] } },
    ]);
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Update all unedited" }));
    expect(await screen.findByText("Updated 1 skill. 1 skill could not be updated: starting-and-ending-a-task.")).toBeInTheDocument();
  });

  it("says a single skill with an update was changed here", async () => {
    mockFetch([instanceRoute(), skillsRoute([skill({ updateAvailable: true, edited: true })])]);
    show();
    expect(await screen.findByText("1 skill has an update. It was changed here.")).toBeInTheDocument();
  });
});
