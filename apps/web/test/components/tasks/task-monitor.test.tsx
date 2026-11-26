import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TaskMonitorRow } from "../../../src/components/tasks/task-monitor";

const co = company();
const base = api(`/companies/${ids.company}/tasks/${ids.task1}/monitor`);
const open = () => renderWithProviders(<dl><TaskMonitorRow companyId={ids.company} taskId={ids.task1} /></dl>, { company: co });

describe("the task monitor row", () => {
  it("reads the supervisor's sentence with when and after how many acts, and Check now pages it", async () => {
    const calls = mockFetch([
      { path: base, body: { taskId: ids.task1, verdict: "supervisor", detail: "Writer answered last week's brief.", lastCheckedAt: "2026-10-22T12:00:00.000Z", lastCheckedBy: "supervisor", attempt: 2, canPage: true } },
      { method: "POST", path: `${base}/check`, status: 200, body: { taskId: ids.task1, verdict: "paged", detail: null, lastCheckedAt: "2026-10-22T12:05:00.000Z", lastCheckedBy: "rules", attempt: 3, canPage: true } },
    ]);
    open();
    const row = await screen.findByTestId("task-monitor");
    expect(row).toHaveTextContent("Supervisor");
    expect(row).toHaveTextContent("Writer answered last week's brief.");
    expect(row).toHaveTextContent("by the supervisor");
    expect(row).toHaveTextContent("after attempt 2");
    await userEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/monitor/check"))).toBe(true));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The supervisor has been asked to look at this task."));
  });

  it("is clear and quiet when nothing has happened, and the button is off when nobody can be paged", async () => {
    mockFetch([{ path: base, body: { taskId: ids.task1, verdict: "clear", detail: null, lastCheckedAt: null, lastCheckedBy: null, attempt: 0, canPage: false } }]);
    open();
    const row = await screen.findByTestId("task-monitor");
    expect(row).toHaveTextContent("Clear");
    expect(row).toHaveTextContent("Not checked yet");
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
  });
});
