import { screen } from "@testing-library/react";
import { RunningSignal } from "../../src/components/running-signal";
import { renderWithProviders } from "@test/render";

/**
 * The live-run list existed on the Overview and nowhere else, so from any other page the product looked idle
 * while agents worked — the opposite of what it is for. An operator should never have to navigate somewhere to
 * find out whether anything is happening.
 */
describe("the standing signal that something is running", () => {
  const open = (count: number, collapsed = false) => renderWithProviders(<RunningSignal slug="acme" count={count} layout={collapsed ? "icon" : "responsive"} />);

  it("says how many agents are working, and links to where they are listed", () => {
    open(2);
    const link = screen.getByTestId("running-signal");
    expect(link).toHaveTextContent("2 running");
    // "Something is running" immediately raises "what?", and the answer is one click away.
    expect(link).toHaveAttribute("href", "/c/acme");
  });

  it("counts one as one", () => {
    open(1);
    expect(screen.getByTestId("running-signal")).toHaveTextContent("1 running");
  });

  /**
   * Nothing at all when nothing is running, rather than "0 running".
   *
   * A permanent indicator is a thing to learn to ignore, and an ignored indicator means a real one is missed —
   * the same reasoning as not toasting every event.
   */
  it("renders nothing while nothing is running", () => {
    open(0);
    expect(screen.queryByTestId("running-signal")).not.toBeInTheDocument();
  });

  /**
   * The dot has to survive two things that would each erase it.
   *
   * A collapsed sidebar hides every label, so the count has to reach assistive tech and a pointer some other
   * way — and a single animated dot disappears entirely for anybody who asked their system for less motion,
   * which is unacceptable for the one element whose whole job is to be noticed. So the solid dot is the signal
   * and the pulse is decoration layered on it.
   */
  it("still says what it means with the sidebar collapsed", () => {
    open(3, true);
    const link = screen.getByTestId("running-signal");
    expect(link).toHaveAttribute("title", "3 agents are working right now");
    // Not a visible label, but readable: the count is never only a colour.
    expect(link).toHaveTextContent("3 agents are working right now");
  });

  it("keeps a solid dot for anybody who asked for less motion", () => {
    open(1);
    const link = screen.getByTestId("running-signal");
    const dots = link.querySelectorAll("span.rounded-full");
    expect(dots).toHaveLength(2);
    // One pulses and is hidden under reduced motion; the other is unconditional.
    expect([...dots].filter((dot) => dot.className.includes("animate-ping"))).toHaveLength(1);
    expect([...dots].filter((dot) => !dot.className.includes("animate-ping"))).toHaveLength(1);
    expect([...dots].find((dot) => dot.className.includes("animate-ping"))?.className).toContain("motion-reduce:hidden");
  });
});
