import { render, screen } from "@testing-library/react";
import { SectionLabel } from "../../src/components/section-label";
import { Sparkbar } from "../../src/components/sparkbar";
import { SubNav } from "../../src/components/sub-nav";
import { Toolbar } from "../../src/components/toolbar";
import { TooltipProvider } from "../../src/components/tooltip";

describe("SectionLabel", () => {
  it("is a small-caps heading with a count and an action", () => {
    render(
      <SectionLabel count={4} action={<a href="/all">View all</a>}>
        Recent activity
      </SectionLabel>,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Recent activity" });
    expect(heading.className).toContain("uppercase");
    expect(heading.parentElement).toHaveTextContent("Recent activity4");
    expect(screen.getByRole("link", { name: "View all" })).toBeInTheDocument();
  });
});

describe("Toolbar", () => {
  it("holds a search box, a segment and buttons under one toolbar role", () => {
    render(
      <TooltipProvider>
        <Toolbar>
          <Toolbar.Search aria-label="Search tasks" placeholder="Search" />
          <Toolbar.Segment aria-label="View">
            <Toolbar.Button aria-label="List" active />
            <Toolbar.Button aria-label="Board" />
          </Toolbar.Segment>
          <Toolbar.Spacer />
          <Toolbar.Button aria-label="Filter" hint="Filter the list" />
        </Toolbar>
      </TooltipProvider>,
    );
    expect(screen.getByRole("toolbar")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search tasks" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "View" })).toContainElement(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  });
});

describe("SubNav", () => {
  it("renders grouped links and marks the current one", () => {
    render(
      <SubNav
        header={<a href="/back">Back</a>}
        groups={[
          { key: "agent", label: "Agent", items: [{ key: "overview", href: "/a/overview", label: "Overview", active: true }, { key: "charter", href: "/a/charter", label: "Charter" }] },
          { key: "history", label: "History", items: [{ key: "runs", href: "/a/runs", label: "Runs", trailing: <span>3</span> }] },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Charter" })).not.toHaveAttribute("aria-current");
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Runs/ })).toHaveTextContent("3");
    expect(screen.getByRole("link", { name: "Back" })).toBeInTheDocument();
  });
});

describe("Sparkbar", () => {
  const series = [
    { key: "ok", label: "Succeeded", className: "text-status-run-completed", color: "var(--status-run-completed)" },
    { key: "bad", label: "Failed", className: "text-status-run-failed", color: "var(--status-run-failed)" },
  ];
  it("draws one stacked bar per bucket and names the ends of the axis", () => {
    render(
      <Sparkbar
        title="Run activity"
        subtitle="Last 3 days"
        series={series}
        empty="No runs"
        buckets={[
          { label: "10/21", values: { ok: 2, bad: 1 } },
          { label: "10/22", values: { ok: 0, bad: 0 } },
          { label: "10/23", values: { ok: 4, bad: 0 } },
        ]}
      />,
    );
    const chart = screen.getByRole("img", { name: "Run activity" });
    expect(chart.querySelectorAll("rect")).toHaveLength(3);
    expect(chart.querySelectorAll("title")[0]).toHaveTextContent("10/21: Succeeded 2, Failed 1");
    expect(screen.getAllByText("10/21")).not.toHaveLength(0);
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
  });
  it("says so when there is nothing to draw", () => {
    render(<Sparkbar title="Run activity" series={series} empty="No runs in the last 14 days" buckets={[{ label: "10/23", values: {} }]} />);
    expect(screen.getByText("No runs in the last 14 days")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
