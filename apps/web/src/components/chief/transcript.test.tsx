import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ThreadItem } from "@hindsight-os/shared";
import { activity, comment, ids } from "@/test/fixtures";
import { prefersStill, scrollToEnd, spokenTurns, Transcript, TYPE_CHARS, TYPE_MS } from "./transcript";

const chiefSaid = (id: string, body: string) => ({ type: "comment", comment: comment({ id, author: null, body }) }) as const;
const bossSaid = (id: string, body: string) => ({ type: "comment", comment: comment({ id, body }) }) as const;
const opening: ThreadItem[] = [{ type: "activity", activity: activity() }, chiefSaid(ids.comment, "Hello, Boss."), bossSaid(ids.activity2, "Hi, Chief.")];
const NEW_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b01";

describe("Transcript", () => {
  it("says the Chief is on her way when nothing has been said yet, inside the log", () => {
    render(<Transcript items={[{ type: "activity", activity: activity() }]} chiefName="Chief" />);
    expect(screen.getByText("Chief will open the conversation in a moment.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByTestId("log")).toHaveClass("log");
  });

  it("renders lines: the Chief's on the left under her name, the Boss's on the right under You, authorless comments as hers", () => {
    render(<Transcript items={opening} chiefName="Chief" />);
    const lines = screen.getAllByRole("article");
    expect(lines.map((line) => line.getAttribute("aria-label"))).toEqual(["Chief", "You"]);
    expect(lines.map((line) => line.getAttribute("data-side"))).toEqual(["left", "right"]);
    expect(lines[0]).toHaveClass("line");
    expect(lines[0]).not.toHaveClass("boss");
    expect(lines[1]).toHaveClass("line", "boss");
    expect(lines[0]?.querySelector(".who")).toHaveTextContent("Chief");
    expect(lines[0]?.querySelector(".say")).toHaveTextContent("Hello, Boss.");
    expect(lines[1]?.querySelector(".who")).toHaveTextContent("You");
  });

  it("renders the live line, when given, after the settled ones in the same log", () => {
    render(
      <Transcript items={opening} chiefName="Chief">
        <p data-testid="live">now</p>
      </Transcript>,
    );
    const log = screen.getByTestId("log");
    expect(log).toContainElement(screen.getByTestId("live"));
    expect(screen.getByRole("list").compareDocumentPosition(screen.getByTestId("live")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("speech", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("shows every line whole on the first render: nothing already said is typed out", () => {
      render(<Transcript items={opening} chiefName="Chief" />);
      expect(screen.getAllByRole("article")[0]).toHaveTextContent("Hello, Boss.");
      expect(document.querySelector(".cursor")).toBeNull();
    });

    it("types out a Chief line that arrives after the page is open, two characters every twelve milliseconds, with the caret", () => {
      const { rerender } = render(<Transcript items={opening} chiefName="Chief" />);
      rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} chiefName="Chief" />);
      const line = screen.getAllByRole("article")[2]!;
      expect(line).toHaveAttribute("data-speaking", "true");
      expect(line.querySelector(".say")).toHaveTextContent(/^$/);
      expect(line.querySelector(".cursor")).toBeInTheDocument();
      act(() => jest.advanceTimersByTime(TYPE_MS * 3));
      expect(line.querySelector(".say")?.textContent).toBe("Good question, Boss.".slice(0, TYPE_CHARS * 3));
      act(() => jest.advanceTimersByTime(TYPE_MS * 20));
      expect(line.querySelector(".say")?.textContent).toBe("Good question, Boss.");
      expect(line.querySelector(".cursor")).toBeNull();
      expect(line).not.toHaveAttribute("data-speaking");
    });

    it("a click on the line being spoken shows it whole", () => {
      const { rerender } = render(<Transcript items={opening} chiefName="Chief" />);
      rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} chiefName="Chief" />);
      const line = screen.getAllByRole("article")[2]!;
      act(() => jest.advanceTimersByTime(TYPE_MS));
      expect(line.querySelector(".say")?.textContent).not.toBe("Good question, Boss.");
      fireEvent.click(line);
      expect(line.querySelector(".say")?.textContent).toBe("Good question, Boss.");
      expect(line.querySelector(".cursor")).toBeNull();
    });

    it("does not type the Boss's own line, nor hers when speakNew is off (she was just heard live)", () => {
      const { rerender } = render(<Transcript items={opening} chiefName="Chief" />);
      rerender(<Transcript items={[...opening, bossSaid(NEW_ID, "Two videos a week.")]} chiefName="Chief" />);
      expect(screen.getAllByRole("article")[2]).toHaveTextContent("Two videos a week.");
      expect(document.querySelector(".cursor")).toBeNull();

      rerender(<Transcript items={[...opening, bossSaid(NEW_ID, "Two videos a week."), chiefSaid("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b02", "Noted.")]} chiefName="Chief" speakNew={false} />);
      expect(screen.getAllByRole("article")[3]).toHaveTextContent("Noted.");
      expect(document.querySelector(".cursor")).toBeNull();
    });

    it("under prefers-reduced-motion a new line appears whole", () => {
      const matchMedia = window.matchMedia;
      window.matchMedia = jest.fn((query: string) => ({ ...matchMedia(query), matches: query.includes("reduce") })) as typeof window.matchMedia;
      try {
        expect(prefersStill()).toBe(true);
        const { rerender } = render(<Transcript items={opening} chiefName="Chief" />);
        rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} chiefName="Chief" />);
        expect(screen.getAllByRole("article")[2]?.querySelector(".say")?.textContent).toBe("Good question, Boss.");
        expect(document.querySelector(".cursor")).toBeNull();
      } finally {
        window.matchMedia = matchMedia;
      }
    });
  });
});

describe("spokenTurns", () => {
  it("keeps the comments and drops the rest, in thread order", () => {
    const first = comment({ id: ids.comment, body: "first" });
    const second = comment({ id: ids.activity2, author: { kind: "agent", id: ids.ceo }, body: "second" });
    expect(spokenTurns([{ type: "comment", comment: first }, { type: "activity", activity: activity() }, { type: "comment", comment: second }])).toEqual([first, second]);
  });
});

describe("scrollToEnd", () => {
  it("scrolls the enclosing log to its end, and does nothing outside one", () => {
    const log = document.createElement("div");
    log.setAttribute("data-log", "");
    Object.defineProperty(log, "scrollHeight", { value: 999 });
    const line = document.createElement("p");
    log.append(line);
    scrollToEnd(line);
    expect(log.scrollTop).toBe(999);
    expect(() => scrollToEnd(document.createElement("p"))).not.toThrow();
    expect(() => scrollToEnd(null)).not.toThrow();
  });
});
