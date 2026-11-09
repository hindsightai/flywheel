import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { company } from "@/test/fixtures";
import { anUpdate, instanceRoute } from "@/test/instance-fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { UpdatesPage } from "./updates-page";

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
    mockFetch([instanceRoute({ releaseCheck: { checkedAt: "2026-11-12T10:00:00.000Z", failedAt: "2026-11-13T10:00:00.000Z" } })]);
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
});
