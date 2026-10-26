import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Artifact } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ArtifactsPage } from "./artifacts-page";

const base = api(`/companies/${ids.company}`);

const artifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f81",
  kind: "text",
  title: "The summary",
  asset: null,
  documentId: null,
  body: "Revenue was up.",
  preview: null,
  taskId: ids.task1,
  taskIdentifier: "ACME-1",
  taskTitle: "Quarterly report",
  producedByRunId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f91",
  producedByAgentId: ids.writer,
  producedByAgentName: "Wren Ito",
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const gallery = (items: Artifact[]): MockRoute[] => [
  {
    path: new RegExp("/artifacts"),
    body: {
      items,
      groups: items.length
        ? [{ taskId: ids.task1, taskIdentifier: "ACME-1", taskTitle: "Quarterly report", count: items.length, newestAt: items[0]!.createdAt, items }]
        : [],
      total: items.length,
    },
  },
];

describe("ArtifactsPage", () => {
  it("shows what was produced, with the task it came from", async () => {
    mockFetch(gallery([artifact()]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    expect(await screen.findByText("The summary")).toBeInTheDocument();
    expect(screen.getAllByText("Quarterly report").length).toBeGreaterThan(0);
    for (const link of screen.getAllByRole("link", { name: "ACME-1" })) expect(link).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  /** The reason the gallery exists: the output, one click from the run that made it. */
  it("offers the run on every artifact that has one", async () => {
    mockFetch(gallery([artifact(), artifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f82", title: "Hand-made", producedByRunId: null })]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    await screen.findByText("The summary");
    expect(screen.getAllByRole("link", { name: "View run" })).toHaveLength(1);
  });

  it("shows text inline and a file as a download, never as a preview", async () => {
    mockFetch(
      gallery([
        artifact(),
        artifact({
          id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f83",
          kind: "image",
          title: "A screenshot",
          body: null,
          asset: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f84", filename: "shot.png", contentType: "image/png", byteSize: 2048, createdBy: null, createdAt: "2026-10-22T00:00:00.000Z", url: "/api/v1/assets/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f84/content" },
        }),
      ]),
    );
    renderWithProviders(<ArtifactsPage />, { company: company() });
    expect(await screen.findByText("Revenue was up.")).toBeInTheDocument();
    const download = screen.getByRole("link", { name: "shot.png" });
    expect(download).toHaveAttribute("download");
    // Bytes are never rendered inline: no <img> on the page, whatever the kind.
    expect(document.querySelector("img")).toBeNull();
  });

  it("asks the server for the kinds that are chosen, taking either of two", async () => {
    mockFetch(gallery([artifact()]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Images" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("kind=image"), expect.anything()));
    await userEvent.click(screen.getByRole("button", { name: "Videos" }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("kind=image&kind=video"), expect.anything()));
  });

  /**
   * Flat first, because most tasks here deliver one thing and the card already names its task.
   *
   * Grouping used to give each task a full-width section holding one card, so twelve deliverables became
   * twelve strips of empty space. Sections were the fault, not grouping: a stack is one card whatever the
   * task produced, and it opens on what is inside.
   */
  it("groups into one stack per task, which opens on what is in it, without asking the server again", async () => {
    const second = artifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f83", title: "The appendix" });
    mockFetch(gallery([artifact(), second]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    await screen.findByText("The summary");
    const before = (global.fetch as jest.Mock).mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "Group by task" }));
    // One card for the work, carrying its count, not one row per artifact.
    const stacks = screen.getAllByTestId("artifact-stack-card");
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toHaveTextContent("Quarterly report");
    expect(screen.queryByText("The summary")).toBeNull();

    await userEvent.click(stacks[0]!);
    expect(screen.getByTestId("artifact-stack")).toBeInTheDocument();
    expect(screen.getByText("The summary")).toBeInTheDocument();
    expect(screen.getByText("The appendix")).toBeInTheDocument();

    // Back to the shelf, and the server was never asked again.
    await userEvent.click(screen.getByRole("button", { name: "← All work" }));
    expect(screen.getAllByTestId("artifact-stack-card")).toHaveLength(1);
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(before);
  });

  it("says nothing has been produced rather than showing an empty grid", async () => {
    mockFetch(gallery([]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    expect(await screen.findByText("Nothing produced yet")).toBeInTheDocument();
  });

  it("removes one", async () => {
    const calls = mockFetch([{ method: "DELETE", path: new RegExp("/artifacts/"), status: 204 }, ...gallery([artifact()])]);
    renderWithProviders(<ArtifactsPage />, { company: company() });
    const card = (await screen.findByText("The summary")).closest("li") as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Remove The summary" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });

  /**
   * The page named for what the company makes was the one page that would not show it: twelve real deliverables on
   * a live company, and the only link on a card opened the transcript of the run that wrote it.
   */
  it("opens a document on its task, with that document selected", async () => {
    mockFetch(gallery([artifact({ kind: "document", title: "Interior Page Budget", documentId: ids.document, taskIdentifier: "ACME-7", body: null })]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    const link = await screen.findByRole("link", { name: "Interior Page Budget" });
    expect(link).toHaveAttribute("href", `/c/acme/tasks/ACME-7?tab=documents&document=${ids.document}`);
  });

  /**
   * What the Boss said about this page: "The artifacts view is a mess, I have no idea what I'm looking at and I
   * have no way to get to the actual artifact."
   *
   * Both halves were true and neither was quite what it looked like. Every artifact these companies make is a
   * document, and a document card drew a grey glyph and a title, so every card looked the same. The title did
   * link to the document, and was styled as plain dark text while "View run" beneath it was blue, so the only
   * thing that looked clickable opened a transcript.
   */
  it("shows a document's opening lines, so one card can be told from another", async () => {
    mockFetch(gallery([artifact({ kind: "document", title: "Citation register", documentId: ids.document, body: null, preview: "Claim 1. Bull kelp is safe to eat raw.\nSource: WDFW, read 26 October 2026." })]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    expect(await screen.findByTestId("artifact-preview")).toHaveTextContent("Bull kelp is safe to eat raw");
  });

  it("makes the artifact the link that looks like one, and the run the quiet one", async () => {
    mockFetch(gallery([artifact({ kind: "document", title: "Citation register", documentId: ids.document, taskIdentifier: "ACME-7", body: null, preview: "Claim 1." })]));
    renderWithProviders(<ArtifactsPage />, { company: company() });
    const toArtifact = await screen.findByRole("link", { name: "Citation register" });
    const toRun = screen.getByRole("link", { name: "View run" });
    expect(toArtifact.className).toContain("text-primary");
    expect(toArtifact.className).toContain("underline");
    // The transcript is still reachable; it just stops being the one thing on the card that looks clickable.
    expect(toRun.className).toContain("text-muted-foreground");
    expect(toRun.className).not.toContain("text-primary");
  });
});
