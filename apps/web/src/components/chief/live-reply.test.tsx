import { render, screen } from "@testing-library/react";
import { ids, runEvent } from "@/test/fixtures";
import { LiveReply, spokenSoFar } from "./live-reply";

jest.mock("@/lib/run-stream", () => ({ useRunStream: jest.fn() }));
const useRunStream = jest.requireMock("@/lib/run-stream").useRunStream as jest.Mock;

describe("LiveReply", () => {
  it("subscribes to the Chief's run and is her line with the caret; the eyebrow says she is speaking until a word arrives", () => {
    useRunStream.mockReturnValue({ events: [], transport: "sse" });
    render(<LiveReply companyId={ids.company} runId={ids.run1} chiefName="Chief" />);
    expect(useRunStream).toHaveBeenCalledWith(ids.company, ids.run1, { active: true });
    const line = screen.getByTestId("live-reply");
    expect(line).toHaveClass("line", "speaking");
    expect(line).toHaveAttribute("aria-label", "Chief");
    expect(line.querySelector(".who")).toHaveTextContent("Chief");
    expect(screen.getByText("Chief is speaking…")).toHaveClass("eyebrow");
    expect(line.querySelector(".say")).toBeNull();
    expect(line.querySelector(".cursor")).toBeInTheDocument();
  });

  it("shows the assistant frames, in order, as her words so far, with the caret and without the eyebrow", () => {
    useRunStream.mockReturnValue({
      events: [runEvent({ seq: 1, data: { text: "Good question." } }), runEvent({ id: ids.event2, seq: 2, kind: "tool_use", data: { tool: "draft_okr_tree" } }), runEvent({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff2", seq: 3, data: { text: "Here is a first draft." } })],
      transport: "sse",
    });
    render(<LiveReply companyId={ids.company} runId={ids.run1} chiefName="Chief" />);
    const line = screen.getByTestId("live-reply");
    expect(line.querySelector(".say")).toHaveTextContent("Good question.");
    expect(line.querySelector(".say")).toHaveTextContent("Here is a first draft.");
    expect(line).not.toHaveTextContent("draft_okr_tree");
    expect(screen.queryByText("Chief is speaking…")).toBeNull();
    expect(line.querySelector(".say .cursor")).toBeInTheDocument();
  });
});

describe("spokenSoFar", () => {
  it("joins the assistant text and skips everything else, including blank frames", () => {
    expect(spokenSoFar([runEvent({ data: { text: "One" } }), runEvent({ kind: "stderr", data: { text: "noise" } }), runEvent({ data: { text: "  " } }), runEvent({ data: { text: "Two" } })])).toBe("One\n\nTwo");
    expect(spokenSoFar([])).toBe("");
  });
});
