import { render, screen } from "@testing-library/react";
import { RunStatusGlyph, TaskStatusGlyph, type RunGlyphStatus, type TaskGlyphStatus } from "./status-glyph";

const TASK: TaskGlyphStatus[] = ["triage", "backlog", "scheduled", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"];
const RUN: RunGlyphStatus[] = ["queued", "running", "completed", "failed", "cancelled", "scheduled_retry"];

describe("status glyphs", () => {
  it("draws one named picture per task status, coloured by its token", () => {
    render(
      <>
        {TASK.map((status) => (
          <TaskStatusGlyph key={status} status={status} label={`task ${status}`} />
        ))}
      </>,
    );
    for (const status of TASK) {
      const glyph = screen.getByRole("img", { name: `task ${status}` });
      expect(glyph).toHaveAttribute("data-status", status);
      expect(glyph.getAttribute("class")).toContain(`text-status-${status.replace("_", "-")}`);
    }
  });

  it("draws one named picture per run status and pulses only while running", () => {
    render(
      <>
        {RUN.map((status) => (
          <RunStatusGlyph key={status} status={status} label={`run ${status}`} />
        ))}
      </>,
    );
    const running = screen.getByRole("img", { name: "run running" });
    expect(running.querySelector(".animate-pulse")).not.toBeNull();
    const retry = screen.getByRole("img", { name: "run scheduled_retry" });
    expect(retry.querySelector(".animate-pulse")).toBeNull();
    expect(retry.getAttribute("class")).toContain("text-status-run-retry");
  });
});
