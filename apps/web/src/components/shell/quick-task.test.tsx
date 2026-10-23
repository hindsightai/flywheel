import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, cmo, company, ids, me, project, task, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { QuickTask, splitQuickTask } from "./quick-task";

const base = api(`/companies/${ids.company}`);
const routes = () => [
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: `${base}/projects`, body: { items: [project()] } },
  { path: `${base}/goals`, body: { items: [] } },
  { path: api("/me"), body: me() },
];

describe("splitQuickTask", () => {
  it("takes the first line as the title and the rest as the description", () => {
    expect(splitQuickTask("Cut the trailer")).toEqual({ title: "Cut the trailer", description: "" });
    expect(splitQuickTask("Cut the trailer\nUnder 30 seconds.\nNo music.")).toEqual({ title: "Cut the trailer", description: "Under 30 seconds.\nNo music." });
  });
});

describe("QuickTask", () => {
  beforeEach(() => window.localStorage.clear());

  it("creates a task from one field on Enter, with the project and the assignee, and remembers the assignee", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/tasks`, body: task({ identifier: "ACME-9", title: "Cut the trailer" }) }]);
    const onOpenChange = jest.fn();
    renderWithProviders(<QuickTask open onOpenChange={onOpenChange} companyId={ids.company} />, { company: company() });
    const field = await screen.findByRole("textbox", { name: "What needs doing" });
    await user.click(screen.getByRole("combobox", { name: "Assignee" }));
    await user.click(await screen.findByRole("option", { name: /Wren Ito/ }));
    await user.type(field, "Cut the trailer{Shift>}{Enter}{/Shift}Under 30 seconds.{Enter}");
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Cut the trailer", description: "Under 30 seconds.", assignee: { kind: "agent", id: ids.writer }, projectId: null, goalId: null, priority: 0, parentTaskId: null, dueDate: null }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-9 created"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(window.localStorage.getItem(`hos-quick-task-assignee:${ids.company}`)).toBe(`agent:${ids.writer}`);
  });

  it("hands its words to the full dialog when the operator wants more options", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<QuickTask open onOpenChange={() => {}} companyId={ids.company} />, { company: company() });
    await user.type(await screen.findByRole("textbox", { name: "What needs doing" }), "Book the studio");
    await user.click(screen.getByRole("button", { name: "More options" }));
    const dialog = await screen.findByRole("dialog", { name: "Create task" });
    expect(within(dialog).getByLabelText("Title")).toHaveValue("Book the studio");
  });
});
