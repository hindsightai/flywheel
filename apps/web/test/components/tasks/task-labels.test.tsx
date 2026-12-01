import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Label } from "@hindsight-os/shared";
import { api, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TaskLabels } from "../../../src/components/tasks/task-labels";

const base = api(`/companies/${ids.company}`);
const urgent: Label = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f31", name: "Urgent", color: "danger" };
const later: Label = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f32", name: "Later", color: "neutral" };

const routes = (chosen: Label[] = []) => [
  { path: `${base}/labels`, body: { items: [urgent, later] } },
  { method: "PUT" as const, path: new RegExp("/labels$"), body: { items: chosen } },
];

describe("TaskLabels", () => {
  it("shows what is on the task, and offers everything the company has", async () => {
    mockFetch(routes());
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[urgent]} />);
    expect(screen.getByText("Urgent")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button"));
    expect(await screen.findByLabelText("Urgent")).toBeChecked();
    expect(screen.getByLabelText("Later")).not.toBeChecked();
  });

  /** P24: with no label on the task, the button says what it does. */
  it("offers to add a label when the task has none", () => {
    mockFetch(routes());
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[]} />);
    expect(screen.getByRole("button", { name: "Add a label" })).toBeInTheDocument();
  });

  /**
   * The API takes a set. A control that fired an add and a remove per click would make two requests
   * disagree about what the final set is.
   */
  it("sends the whole set when one is ticked, not just the change", async () => {
    const calls = mockFetch(routes([urgent, later]));
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[urgent]} />);
    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByLabelText("Later"));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect((calls.find((call) => call.method === "PUT")?.body as { labelIds: string[] }).labelIds).toEqual([urgent.id, later.id]);
  });

  it("sends the set without the one that was unticked", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[urgent]} />);
    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByLabelText("Urgent"));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect((calls.find((call) => call.method === "PUT")?.body as { labelIds: string[] }).labelIds).toEqual([]);
  });

  /** Nobody creates a label in order to not use it. */
  it("applies a label it has just created, in one act", async () => {
    const fresh: Label = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f33", name: "New", color: "info" };
    const calls = mockFetch([
      { method: "POST" as const, path: `${base}/labels`, status: 201, body: fresh },
      ...routes([urgent, fresh]),
    ]);
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[urgent]} />);
    await userEvent.click(screen.getByRole("button"));
    await userEvent.type(await screen.findByLabelText("New label name"), "New");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect((calls.find((call) => call.method === "PUT")?.body as { labelIds: string[] }).labelIds).toEqual([urgent.id, fresh.id]);
  });

  /** A stored hex value would ignore the dark theme; the picker offers the system's own names. */
  it("offers only the design system's colours", async () => {
    mockFetch(routes());
    renderWithProviders(<TaskLabels companyId={ids.company} taskId={ids.task1} labels={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Add a label" }));
    await userEvent.click(await screen.findByRole("combobox", { name: "Colour" }));
    for (const name of ["Grey", "Blue", "Green", "Amber", "Red", "Violet"]) expect(await screen.findByRole("option", { name })).toBeInTheDocument();
  });
});

describe("TaskAttachments", () => {
  it("says nothing is attached rather than showing an empty list", async () => {
    const { TaskAttachments } = await import("../../../src/components/tasks/task-attachments");
    mockFetch([{ path: `${base}/tasks/${ids.task1}/attachments`, body: { items: [] } }]);
    renderWithProviders(<TaskAttachments companyId={ids.company} taskId={ids.task1} />);
    expect(await screen.findByText("Nothing attached.")).toBeInTheDocument();
  });

  /**
   * Every file is a download: the server sends `Content-Disposition: attachment` and a sandbox policy, and a
   * preview that worked for a PNG and silently rendered an uploaded page would be the hole those close.
   * Task 2.1: a picture also draws in an `<img>`, which decodes the bytes and runs nothing. No frame renders a file.
   */
  it("links each file as a download, draws a picture in an img, and renders no file as a page", async () => {
    const { TaskAttachments } = await import("../../../src/components/tasks/task-attachments");
    mockFetch([
      {
        path: `${base}/tasks/${ids.task1}/attachments`,
        body: {
          items: [
            {
              id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f41",
              taskId: ids.task1,
              commentId: null,
              asset: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f42", filename: "shot.png", contentType: "image/png", byteSize: 2048, createdBy: null, createdAt: "2026-10-22T00:00:00.000Z", url: "/api/v1/assets/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f42/content" },
            },
          ],
        },
      },
    ]);
    renderWithProviders(<TaskAttachments companyId={ids.company} taskId={ids.task1} />);
    const link = await screen.findByRole("link", { name: "shot.png" });
    expect(link).toHaveAttribute("download");
    expect(link).toHaveAttribute("href", "/api/v1/assets/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f42/content");
    expect(screen.getByRole("img", { name: "shot.png" })).toHaveAttribute("src", "/api/v1/assets/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f42/content");
    expect(document.querySelector("iframe, object, embed")).toBeNull();
    expect(within(link.closest("li") as HTMLElement).getByText("2 KB")).toBeInTheDocument();
  });
});
