import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ThreadItem } from "@hindsight-os/shared";
import { activity, comment, company, ids, interaction } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { prefersStill, scrollToEnd, spokenTurns, Transcript, TYPE_CHARS, TYPE_MS } from "./transcript";

const chiefSaid = (id: string, body: string) => ({ type: "comment", comment: comment({ id, author: null, body }) }) as const;
const bossSaid = (id: string, body: string) => ({ type: "comment", comment: comment({ id, body }) }) as const;
const opening: ThreadItem[] = [{ type: "activity", activity: activity() }, chiefSaid(ids.comment, "Hello, Boss."), bossSaid(ids.activity2, "Hi, Chief.")];
const NEW_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b01";

describe("Transcript", () => {
  it("says the Chief is on her way when nothing has been said yet, inside the log", () => {
    renderWithProviders(<Transcript items={[{ type: "activity", activity: activity() }]} companyId={ids.company} chiefName="Chief" />, { company: company() });
    expect(screen.getByText("Chief will open the conversation in a moment.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByTestId("log")).toHaveClass("log");
  });

  /**
   * A question whose options she has already written down is a control, not a paragraph.
   *
   * Interactions used to be filtered out of this log, so the Chief enumerated four choices as indented lines
   * of prose and the Boss retyped his answer into a one line box, twice in ten minutes, while
   * `ask_user_questions` and `InteractionCard` both already existed.
   */
  it("renders a question she asked as a form, in its place in the conversation", () => {
    const asked: ThreadItem[] = [
      chiefSaid(ids.comment, "What should the cards rest on?"),
      { type: "interaction", interaction: interaction({ kind: "questions", title: "What should the cards rest on?", payload: { questions: [{ id: "q1", prompt: "What should the cards rest on?", selectionMode: "single", allowOther: false, options: [{ id: "a", label: "Public material only" }, { id: "b", label: "Your own deals" }] }] } }) },
    ];
    renderWithProviders(<Transcript items={asked} companyId={ids.company} chiefName="Chief" />, { company: company() });
    // Her words, then the question, in order.
    expect(screen.getByTestId("chief-question")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Public material only" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Your own deals" })).toBeInTheDocument();
  });

  it("renders lines: the Chief's on the left under her name, the Boss's on the right under You, authorless comments as hers", () => {
    renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
    const lines = screen.getAllByRole("article");
    expect(lines.map((line) => line.getAttribute("aria-label"))).toEqual(["Chief", "You"]);
    expect(lines.map((line) => line.getAttribute("data-side"))).toEqual(["left", "right"]);
    expect(lines[0]).toHaveClass("line");
    expect(lines[0]).not.toHaveClass("boss");
    expect(lines[1]).toHaveClass("line", "boss");
    expect(lines[0]?.querySelector(".who")).toHaveTextContent("Chief");
    // When it was said, beside who said it: a conversation with no clock gives no way to tell an answer a second
    // old from one that has been waiting on the Boss for twenty minutes.
    expect(lines[0]?.querySelector("time")).toBeInTheDocument();
    expect(lines[1]?.querySelector("time")).toBeInTheDocument();
    expect(lines[0]?.querySelector(".say")).toHaveTextContent("Hello, Boss.");
    expect(lines[1]?.querySelector(".who")).toHaveTextContent("You");
  });

  /**
   * The order is the whole point of the fix. Feedback on the board used to look like it vanished: the desk sat at
   * the end of the log whatever had been said since, so a reply landed above a board taller than the box.
   */
  describe("the desk", () => {
    const board = <p data-testid="board">the board</p>;
    const before = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it("sits under her newest line, and a reply the Boss types lands under the desk", () => {
      renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" desk={board} />, { company: company() });
      const desk = screen.getByTestId("desk");
      const [hers, mine] = screen.getAllByRole("article");
      expect(before(hers!, desk)).toBe(true);
      expect(before(desk, mine!)).toBe(true);
      expect(desk).toContainElement(screen.getByTestId("board"));
    });

    it("moves back under her line when she answers", () => {
      const { rerender } = renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" desk={board} />, { company: company() });
      rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Done, Boss.")]} companyId={ids.company} chiefName="Chief" desk={board} />);
      const lines = screen.getAllByRole("article");
      expect(before(lines[2]!, screen.getByTestId("desk"))).toBe(true);
    });

    it("is in the log before she has said anything, and is absent when there is nothing on it", () => {
      const { rerender } = renderWithProviders(<Transcript items={[bossSaid(ids.comment, "Hi.")]} companyId={ids.company} chiefName="Chief" desk={board} />, { company: company() });
      expect(before(screen.getByRole("article"), screen.getByTestId("desk"))).toBe(true);
      rerender(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />);
      expect(screen.queryByTestId("desk")).toBeNull();
    });
  });

  it("renders the live line, when given, after the settled ones in the same log", () => {
    renderWithProviders(
      <Transcript items={opening} companyId={ids.company} chiefName="Chief">
        <p data-testid="live">now</p>
      </Transcript>,
      { company: company() },
    );
    const log = screen.getByTestId("log");
    expect(log).toContainElement(screen.getByTestId("live"));
    expect(screen.getByRole("list").compareDocumentPosition(screen.getByTestId("live")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe("speech", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("shows every line whole on the first render: nothing already said is typed out", () => {
      renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
      expect(screen.getAllByRole("article")[0]).toHaveTextContent("Hello, Boss.");
      expect(document.querySelector(".cursor")).toBeNull();
    });

    it("types out a Chief line that arrives after the page is open, two characters every twelve milliseconds, with the caret", () => {
      const { rerender } = renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
      rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} companyId={ids.company} chiefName="Chief" />);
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
      const { rerender } = renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
      rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} companyId={ids.company} chiefName="Chief" />);
      const line = screen.getAllByRole("article")[2]!;
      act(() => jest.advanceTimersByTime(TYPE_MS));
      expect(line.querySelector(".say")?.textContent).not.toBe("Good question, Boss.");
      fireEvent.click(line);
      expect(line.querySelector(".say")?.textContent).toBe("Good question, Boss.");
      expect(line.querySelector(".cursor")).toBeNull();
    });

    it("does not type the Boss's own line, nor hers when speakNew is off (she was just heard live)", () => {
      const { rerender } = renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
      rerender(<Transcript items={[...opening, bossSaid(NEW_ID, "Two videos a week.")]} companyId={ids.company} chiefName="Chief" />);
      expect(screen.getAllByRole("article")[2]).toHaveTextContent("Two videos a week.");
      expect(document.querySelector(".cursor")).toBeNull();

      rerender(<Transcript items={[...opening, bossSaid(NEW_ID, "Two videos a week."), chiefSaid("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b02", "Noted.")]} companyId={ids.company} chiefName="Chief" speakNew={false} />);
      expect(screen.getAllByRole("article")[3]).toHaveTextContent("Noted.");
      expect(document.querySelector(".cursor")).toBeNull();
    });

    it("under prefers-reduced-motion a new line appears whole", () => {
      const matchMedia = window.matchMedia;
      window.matchMedia = jest.fn((query: string) => ({ ...matchMedia(query), matches: query.includes("reduce") })) as typeof window.matchMedia;
      try {
        expect(prefersStill()).toBe(true);
        const { rerender } = renderWithProviders(<Transcript items={opening} companyId={ids.company} chiefName="Chief" />, { company: company() });
        rerender(<Transcript items={[...opening, chiefSaid(NEW_ID, "Good question, Boss.")]} companyId={ids.company} chiefName="Chief" />);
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
  /** The app's scrolling column, 400 tall over 2000 of page, with the line at `top` inside it. */
  const aPage = (top: number, { scrollHeight = 2000 } = {}) => {
    const scroller = document.createElement("div");
    Object.defineProperty(scroller, "scrollHeight", { value: scrollHeight });
    Object.defineProperty(scroller, "clientHeight", { value: 400 });
    scroller.style.overflowY = "auto";
    scroller.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    scroller.scrollTo = jest.fn(({ top: to }: ScrollToOptions = {}) => {
      scroller.scrollTop = to ?? 0;
    }) as unknown as typeof scroller.scrollTo;
    const log = document.createElement("div");
    log.setAttribute("data-log", "");
    const line = document.createElement("p");
    line.getBoundingClientRect = () => ({ top }) as DOMRect;
    log.append(line);
    scroller.append(log);
    document.body.append(scroller);
    return { scroller, line };
  };

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("brings the newest words near the top of the page, so what she put under them is read by scrolling", () => {
    const { scroller, line } = aPage(900);
    scrollToEnd(line);
    // 900 less the margin, not 1600: the board is below the words, and the words are what the reader needs first.
    expect(scroller.scrollTop).toBe(876);
  });

  it("scrolls as far as the page goes when the newest words are the last thing on it", () => {
    const { scroller, line } = aPage(1800);
    scrollToEnd(line);
    expect(scroller.scrollTop).toBe(1600);
  });

  it("stays put when the whole conversation fits, and does nothing without a scrolling ancestor", () => {
    const { scroller, line } = aPage(100, { scrollHeight: 120 });
    scrollToEnd(line);
    expect(scroller.scrollTop).toBe(0);
    expect(() => scrollToEnd(document.createElement("p"))).not.toThrow();
    expect(() => scrollToEnd(null)).not.toThrow();
  });
});
