import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WorkHistory } from "@/components/teams/work-history";
import { teamIds, typeIds } from "@/components/teams/test-fixtures";
import { workProductIds } from "@/components/work-products/test-fixtures";
import { api, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";

const props = { companyId: ids.company, teamId: teamIds.video, typeId: typeIds.shortVideo, slug: "acme", outcome: "all", onOutcomeChange: jest.fn() } as const;
const path = api(`/companies/${ids.company}/work-products/history`);
const search = (outcome: string) => `${path}?teamId=${props.teamId}&typeId=${props.typeId}&outcome=${outcome}`;
const stopped = { id: workProductIds.first, title: "First draft", outcome: "stopped", finishedAt: "2026-10-28T18:00:00.000Z", stageName: "Review", stopReason: "Missing permission" };
const closed = { id: workProductIds.second, title: "Archived draft", outcome: "closed", finishedAt: "2026-10-27T12:00:00.000Z", stageName: null, stopReason: null };

describe("WorkHistory", () => {
  it("keeps the first page when older work fails and retries using the same cursor", async () => {
    const older = `${search("all")}&cursor=opaque_cursor-12`;
    const olderPage = { path: older, status: 503, body: { items: [closed], nextCursor: null } };
    const calls = mockFetch([
      { path: search("all"), body: { items: [stopped], nextCursor: "opaque_cursor-12" } },
      olderPage,
    ]);
    renderWithProviders(<WorkHistory {...props} />);
    const first = await screen.findByRole("link", { name: stopped.title });
    expect(first).toHaveAttribute("href", `/c/acme/work/${stopped.id}`);
    const list = screen.getByRole("list");
    expect(within(list).getByText("Stopped")).toBeInTheDocument();
    expect(within(list).getByText(/Review/)).toBeInTheDocument();
    expect(within(list).getByText(/Missing permission/)).toBeInTheDocument();
    expect(list.querySelector("time")).toHaveAttribute("datetime", stopped.finishedAt);
    await userEvent.click(screen.getByRole("button", { name: "Load older" }));
    const alert = await screen.findByRole("alert");
    expect(first).toBeVisible();
    olderPage.status = 200;
    await userEvent.click(within(alert).getByRole("button"));
    expect(await screen.findByText(closed.title)).toBeVisible();
    expect(within(list).getByText("Closed")).toBeVisible();
    expect(calls.map((call) => call.url)).toEqual([search("all"), older, older]);
    expect(screen.queryByRole("button", { name: "Load older" })).toBeNull();
  });

  it("lets a reader expand a long stop reason", async () => {
    const stopReason = "The rights holder has not approved the footage. ".repeat(5).trim();
    mockFetch([{ path: search("all"), body: { items: [{ ...stopped, stopReason }], nextCursor: null } }]);
    renderWithProviders(<WorkHistory {...props} />);
    const summary = await screen.findByText("Stop reason");
    const disclosure = summary.closest("details");
    expect(disclosure).not.toHaveAttribute("open");
    await userEvent.click(summary);
    expect(disclosure).toHaveAttribute("open");
    expect(screen.getByText(stopReason)).toBeVisible();
  });

  it("changes scope without showing the previous filter's rows and starts at the first page", async () => {
    const calls = mockFetch([
      { path: search("stopped"), body: { items: [stopped], nextCursor: "older" } },
      { path: search("completed"), body: { items: [], nextCursor: null } },
    ]);
    const { rerender } = renderWithProviders(<WorkHistory {...props} outcome="stopped" />);
    expect(await screen.findByText(stopped.title)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Completed" }));
    expect(props.onOutcomeChange).toHaveBeenCalledWith("completed");
    rerender(<WorkHistory {...props} outcome="completed" />);
    expect(screen.queryByText(stopped.title)).toBeNull();
    expect(await screen.findByText("No completed work yet.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Completed" })).toHaveAttribute("aria-pressed", "true");
    expect(calls.map((call) => call.url)).toEqual([search("stopped"), search("completed")]);
  });
});
