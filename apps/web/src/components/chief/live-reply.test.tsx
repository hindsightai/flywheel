import { render, screen } from "@testing-library/react";
import { ids, runEvent } from "@/test/fixtures";
import { LiveReply, spokenSoFar } from "./live-reply";

jest.mock("@/lib/run-stream", () => ({ useRunStream: jest.fn() }));
const useRunStream = jest.requireMock("@/lib/run-stream").useRunStream as jest.Mock;

describe("LiveReply", () => {
  it("subscribes to the Chief's run and shows the typing line before any words arrive", () => {
    useRunStream.mockReturnValue({ events: [], transport: "sse" });
    render(<LiveReply companyId={ids.company} runId={ids.run1} chiefName="Chief" />);
    expect(useRunStream).toHaveBeenCalledWith(ids.company, ids.run1, { active: true });
    expect(screen.getByText("Chief is typing…")).toBeInTheDocument();
    expect(screen.getByTestId("live-reply").querySelector("p + div")).toBeNull();
  });

  it("shows the assistant frames, in order, as her words so far", () => {
    useRunStream.mockReturnValue({
      events: [runEvent({ seq: 1, data: { text: "Good question." } }), runEvent({ id: ids.event2, seq: 2, kind: "tool_use", data: { tool: "draft_okr" } }), runEvent({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4ff2", seq: 3, data: { text: "Here is a first draft." } })],
      transport: "sse",
    });
    render(<LiveReply companyId={ids.company} runId={ids.run1} chiefName="Chief" />);
    const reply = screen.getByTestId("live-reply");
    expect(reply).toHaveTextContent("Good question.");
    expect(reply).toHaveTextContent("Here is a first draft.");
    expect(reply).not.toHaveTextContent("draft_okr");
  });
});

describe("spokenSoFar", () => {
  it("joins the assistant text and skips everything else, including blank frames", () => {
    expect(spokenSoFar([runEvent({ data: { text: "One" } }), runEvent({ kind: "stderr", data: { text: "noise" } }), runEvent({ data: { text: "  " } }), runEvent({ data: { text: "Two" } })])).toBe("One\n\nTwo");
    expect(spokenSoFar([])).toBe("");
  });
});
