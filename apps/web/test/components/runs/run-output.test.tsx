import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, ids, liveRun } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { RunOutput } from "../../../src/components/runs/run-output";

const base = api(`/companies/${ids.company}`);
const logPath = new RegExp(`${base}/runs/${ids.run1}/log\\?offset=\\d+&limitBytes=65536`);
const logUrl = (offset: number) => `${base}/runs/${ids.run1}/log?offset=${offset}&limitBytes=65536`;
const TAIL = 65_536;

describe("RunOutput", () => {
  /**
   * Three things an operator said about this row, all of them fair.
   *
   * The description used to sit inside the `<summary>`, which is the fold's control. A summary carries
   * `select-none` so a drag does not toggle the fold, so the description could not be selected or copied — the one
   * piece of text on the row somebody might want to quote. It is now ordinary prose in the panel.
   *
   * And it used to read "You never need to read it; the sentence above says what matters", on a finished run where
   * there is no sentence above: a sentence only appears when something is wrong. It told the reader not to look,
   * and pointed at nothing.
   */
  it("keeps the control and the description apart, so the description can be read and copied", async () => {
    mockFetch([{ path: logPath, body: { runId: ids.run1, offset: 0, content: "hello", nextOffset: null, totalBytes: 5 } }]);
    renderWithProviders(<RunOutput run={liveRun({ logBytes: 5 })} companyId={ids.company} live={false} defaultOpen />);
    const summary = document.querySelector("summary")!;
    // The control says what it opens, and nothing else.
    expect(summary.textContent?.trim()).toBe("Run output");
    const hint = await screen.findByText(/The coding tool's own output/);
    expect(summary.contains(hint)).toBe(false);
    // Nothing in the panel is unselectable; the class that makes a summary safe to drag does not belong on prose.
    expect(hint.closest(".select-none")).toBeNull();
  });

  it("does not tell the reader there is a sentence above, because on a finished run there is not", async () => {
    mockFetch([{ path: logPath, body: { runId: ids.run1, offset: 0, content: "hello", nextOffset: null, totalBytes: 5 } }]);
    renderWithProviders(<RunOutput run={liveRun({ logBytes: 5 })} companyId={ids.company} live={false} defaultOpen />);
    const hint = await screen.findByText(/The coding tool's own output/);
    expect(hint.textContent).not.toMatch(/never need|sentence above/i);
  });

  it("follows the tail as the live run keeps writing past the window", async () => {
    // One stateful chunk: the log grows under the viewer, so every refetch answers with what the tail holds now.
    let chunk = { runId: ids.run1, offset: 0, content: "the first bytes", nextOffset: null as number | null, totalBytes: 15 };
    const calls = mockFetch([{ path: logPath, body: () => chunk }]);
    const { rerender } = renderWithProviders(<RunOutput run={liveRun({ logBytes: 15 })} companyId={ids.company} live defaultOpen />);
    expect(await screen.findByText("the first bytes")).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toContain(logUrl(0));

    // The run has written past 64 KiB; the run query's next poll hands the block the bigger logBytes.
    chunk = { runId: ids.run1, offset: 200_000 - TAIL, content: "the newest bytes", nextOffset: null, totalBytes: 200_000 };
    rerender(<RunOutput run={liveRun({ logBytes: 200_000 })} companyId={ids.company} live defaultOpen />);
    expect(await screen.findByText("the newest bytes")).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toContain(logUrl(200_000 - TAIL));
  });

  it("stops following once the operator has loaded earlier output", async () => {
    const user = userEvent.setup();
    const chunk = { runId: ids.run1, offset: 0, content: "earlier bytes", nextOffset: null, totalBytes: 200_000 };
    const calls = mockFetch([{ path: logPath, body: () => chunk }]);
    const { rerender } = renderWithProviders(<RunOutput run={liveRun({ logBytes: 100_000 })} companyId={ids.company} live defaultOpen />);
    expect(await screen.findByText("earlier bytes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load earlier output" }));
    expect(calls.map((c) => c.url)).toContain(logUrl(0));

    rerender(<RunOutput run={liveRun({ logBytes: 200_000 })} companyId={ids.company} live defaultOpen />);
    expect(await screen.findByText("earlier bytes")).toBeInTheDocument();
    expect(calls.map((c) => c.url)).not.toContain(logUrl(200_000 - TAIL));
  });

  it("asks for the tail once and never again for a finished run", async () => {
    const chunk = { runId: ids.run1, offset: 0, content: "the whole log", nextOffset: null, totalBytes: 13 };
    const calls = mockFetch([{ path: logPath, body: () => chunk }]);
    const { rerender } = renderWithProviders(<RunOutput run={liveRun({ status: "completed", logBytes: 200_000 })} companyId={ids.company} live={false} defaultOpen />);
    expect(await screen.findByText("the whole log")).toBeInTheDocument();
    rerender(<RunOutput run={liveRun({ status: "completed", logBytes: 400_000 })} companyId={ids.company} live={false} defaultOpen />);
    expect(await screen.findByText("the whole log")).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toEqual([logUrl(200_000 - TAIL)]);
  });
});
