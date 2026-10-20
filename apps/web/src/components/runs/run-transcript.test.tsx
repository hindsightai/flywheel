import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, ids, run, runEvent } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { groupEvents, RunTranscript } from "./run-transcript";

const base = api(`/companies/${ids.company}`);
const events = () => [
  runEvent({ seq: 1, data: { text: "Reading the brief." } }),
  runEvent({ id: ids.event2, seq: 2, kind: "tool_use", data: { tool: "add_comment", input: { body: "On it." } } }),
  runEvent({ id: ids.wake1, seq: 3, kind: "tool_result", data: { content: { ok: true }, isError: false } }),
  runEvent({ id: ids.key1, seq: 4, kind: "stderr", data: { text: "warning: slow network" } }),
  runEvent({ id: ids.key2, seq: 5, data: { text: "Done." } }),
];
const routes = (): MockRoute[] => [{ path: `${base}/runs/${ids.run1}/events?after=0&limit=1000`, body: { items: events(), nextAfter: 5 } }];

describe("RunTranscript", () => {
  it("groups assistant text as paragraphs, a tool call with its result as one collapsed row, and noise under a system group, with the usage line", async () => {
    const blocks = groupEvents(events());
    expect(blocks.map((b) => b.kind)).toEqual(["text", "tool", "group", "text"]);
    mockFetch(routes());
    renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
    const section = await screen.findByRole("region", { name: "Transcript" });
    expect(await within(section).findByText("Reading the brief.")).toBeInTheDocument();
    expect(within(section).getByText("Done.")).toBeInTheDocument();
    expect(within(section).getByText("Used add_comment")).toBeInTheDocument();
    expect(within(section).getByText("1 system lines")).toBeInTheDocument();
    // The group reads in words; the kind identifier never shows as copy.
    expect(section).toHaveTextContent('Error output: {"text":"warning: slow network"}');
    expect(section).not.toHaveTextContent("stderr:");
    expect(section).toHaveTextContent("10 in · 5 out · 0 cached");
    expect(section).toHaveTextContent("$0.01");
    expect(within(section).getByText("Completed")).toBeInTheDocument();
  });

  it("switches to the raw log, which opens at once", async () => {
    const user = userEvent.setup();
    mockFetch([...routes(), { path: `${base}/runs/${ids.run1}/log?offset=0&limitBytes=65536`, body: { runId: ids.run1, offset: 0, content: "raw tool output", nextOffset: null, totalBytes: 15 } }]);
    renderWithProviders(<RunTranscript run={run()} companyId={ids.company} blockedReason={null} />);
    await screen.findByText("Reading the brief.");
    await user.click(screen.getByRole("button", { name: "Raw" }));
    expect(await screen.findByText("raw tool output")).toBeInTheDocument();
    expect(screen.queryByText("Reading the brief.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Readable" }));
    expect(await screen.findByText("Reading the brief.")).toBeInTheDocument();
  });
});
