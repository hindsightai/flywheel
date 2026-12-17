import { screen } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { BlockedReasonLine } from "../../src/components/blocked-reason";

describe("BlockedReasonLine", () => {
  it("renders the sentence with its params, marked as a status for assistive tech", () => {
    renderWithProviders(<BlockedReasonLine reason={{ code: "waiting_on_children", params: { agent: "Wren", count: 2 }, since: "2026-10-19T10:00:00.000Z" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for 2 subtasks to finish before Wren continues.");
  });
  it("says Waiting for 1 subtask for one", () => {
    renderWithProviders(<BlockedReasonLine reason={{ code: "waiting_on_children", params: { agent: "Wren", count: 1 }, since: "2026-10-19T10:00:00.000Z" }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for 1 subtask to finish before Wren continues.");
  });
  it("renders nothing for a null reason", () => {
    const { container } = renderWithProviders(<BlockedReasonLine reason={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
