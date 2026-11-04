import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkProductDetail } from "@hindsight-os/shared";
import { stageIds } from "@/components/pipelines/test-fixtures";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { teamRoutes } from "@/components/teams/test-fixtures";
import { workProductDetail, workProductIds, workTask } from "./test-fixtures";
import { WorkProductPage } from "./work-product-page";

const detailPath = api(`/companies/${ids.company}/work-products/${workProductIds.first}`);

const render = (detail: WorkProductDetail = workProductDetail()) => {
  const calls = mockFetch([
    { path: api("/me"), body: me() },
    { path: detailPath, body: detail },
    { method: "POST", path: `${detailPath}/move`, status: 200, body: detail },
    ...teamRoutes(),
  ]);
  return { calls, ...renderWithProviders(<WorkProductPage workProductId={workProductIds.first} />, { company: company() }) };
};

describe("WorkProductPage", () => {
  it("names the type and the function, and marks the stages in the stage bar", async () => {
    render();
    expect(await screen.findByText("Short video · Generated Genius AI")).toBeInTheDocument();
    const bar = screen.getByTestId("stage-bar");
    expect([...bar.querySelectorAll("[data-step]")].map((step) => step.getAttribute("data-step"))).toEqual(["done", "current", "later"]);
  });

  it("says who works on it now", async () => {
    render(workProductDetail({ workingNow: { agent: { id: ids.cmo, name: "Maya Chen" }, task: { id: ids.task3, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" } }));
    expect(within(await screen.findByTestId("now-box")).getByText("Maya Chen is working on Write the script.")).toBeInTheDocument();
  });

  it("says it waits on you when no one works on it and a task waits on the person", async () => {
    const base = workProductDetail();
    render({ ...base, flags: { waitingOnYou: true, blocked: false, blockedReason: null }, tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "Approve the script", status: "in_review", stageId: stageIds.working, completedAt: null, waitsOnPerson: true })] } });
    expect(within(await screen.findByTestId("now-box")).getByText("It waits on you: Approve the script.")).toBeInTheDocument();
  });

  it("says who is blocked, why, and links the blocker", async () => {
    const base = workProductDetail();
    const reason = { code: "dependency" as const, params: { agent: "Researcher", blocker: "WORKPR-9" }, since: "2026-10-28T09:00:00.000Z" };
    render({
      ...base,
      flags: { waitingOnYou: false, blocked: true, blockedReason: reason },
      tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "What is agent memory? (Research)", status: "blocked", assignee: { kind: "agent", id: ids.cmo, name: "Researcher" }, stageId: stageIds.working, completedAt: null, blockedReason: reason })] },
    });
    const box = await screen.findByTestId("now-box");
    expect(within(box).getByText("Researcher is blocked on What is agent memory? (Research).")).toBeInTheDocument();
    expect(within(box).getByTestId("now-blocked-reason")).toHaveTextContent("Blocked by WORKPR-9 until it is done.");
    expect(within(box).getByRole("link", { name: "WORKPR-9" })).toHaveAttribute("href", "/c/acme/tasks/WORKPR-9");
    expect(within(box).getByRole("link", { name: "MEDA-403" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-403");
  });

  it("ends a sentence in one mark when the task title brings its own", async () => {
    const base = workProductDetail();
    render({ ...base, tasks: { ...base.tasks, items: [workTask(), workTask({ id: ids.task2, identifier: "MEDA-403", title: "Draft: Memory?", status: "blocked", assignee: null, stageId: stageIds.working, completedAt: null })] } });
    expect(within(await screen.findByTestId("now-box")).getByText("Draft: Memory? is blocked.")).toBeInTheDocument();
  });

  /** The Now box says where the work product goes next, from the type's stage edges. */
  it("says what comes next: the next stage, going out, or the owner's choice", async () => {
    render(workProductDetail({ stage: { id: stageIds.triage, key: "triage", name: "Triage", position: 0, isTerminal: false } }));
    expect(await screen.findByTestId("now-next")).toHaveTextContent("Next: when its open tasks are done, it moves to Working.");
  });

  it("says it goes out next from the stage before the last one, and says nothing next once it is out", async () => {
    const { unmount } = render();
    expect(await screen.findByTestId("now-next")).toHaveTextContent("Next: when its open tasks are done, it goes out.");
    unmount();
    render(workProductDetail({ sentOutAt: "2026-10-29T09:00:00.000Z" }));
    expect(await screen.findByTestId("now-box")).toBeInTheDocument();
    expect(screen.queryByTestId("now-next")).toBeNull();
  });

  it("groups the tasks under their stage, and a row opens the task page", async () => {
    render();
    const groups = await screen.findByTestId("task-groups");
    expect([...groups.querySelectorAll("[data-stage-group]")].map((group) => group.getAttribute("data-stage-group"))).toEqual([stageIds.triage, stageIds.working]);
    expect(within(groups).getByRole("link", { name: /MEDA-401/ })).toHaveAttribute("href", "/c/acme/tasks/MEDA-401");
  });

  it("lists what happened, newest first, with the task it was created from", async () => {
    render();
    const history = await screen.findByTestId("work-history");
    const rows = within(history).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Maya Chen moved it to Working.");
    expect(rows[1]).toHaveTextContent("It was created from task MEDA-400.");
  });

  it("shows the type's fields and the newest facts in the panel", async () => {
    render(workProductDetail({ fields: { car: "Ford Model T" }, facts: [{ id: ids.task2, measureId: ids.task3, measureKey: "views", measureName: "Views", value: 900, readAt: "2026-10-30T09:00:00.000Z", taskId: null }] }));
    const panel = await screen.findByTestId("work-properties");
    expect(within(panel).getByText("Car")).toBeInTheDocument();
    expect(within(panel).getByText("Ford Model T")).toBeInTheDocument();
    expect(within(panel).getByText("900")).toBeInTheDocument();
    expect(within(panel).getByText("MEDA-400")).toHaveAttribute("href", "/c/acme/tasks/MEDA-400");
  });

  it("moves it to a later stage at once", async () => {
    const { calls } = render();
    await userEvent.click(await screen.findByRole("button", { name: /Move to/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Done/ }));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.done });
  });

  it("asks for a note before it sends it back", async () => {
    const { calls } = render();
    await userEvent.click(await screen.findByRole("button", { name: /Move to/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Triage/ }));
    const send = await screen.findByRole("button", { name: "Send back" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByLabelText("What must change"), "The hook is weak.");
    await userEvent.click(send);
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ stageId: stageIds.triage, note: "The hook is weak." });
  });
});
