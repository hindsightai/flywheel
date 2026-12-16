import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button } from "@hindsightai/ui";
import { renderWithProviders } from "@test/render";
import { PageHeader } from "../../../src/components/shell/page-header";
import { ShellProvider, useShell } from "../../../src/components/shell/shell-context";

function Collapsed() {
  return <output data-testid="collapsed">{String(useShell().collapsed)}</output>;
}

describe("PageHeader", () => {
  it("names the section in small caps and carries the page's actions", () => {
    renderWithProviders(
      <ShellProvider>
        <PageHeader title="Tasks" description="ignored now" actions={<Button>Create task</Button>} />
      </ShellProvider>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(screen.queryByText("ignored now")).toBeNull();
    expect(screen.getByRole("button", { name: "Create task" })).toBeInTheDocument();
  });

  it("is a breadcrumb on a detail page: the section links back, the entity and its identifier follow", () => {
    renderWithProviders(
      <ShellProvider>
        <PageHeader title="Tasks" titleHref="/c/acme/tasks" crumbs={[{ label: "Write the script" }, { label: "ACME-1", mono: true }]} />
      </ShellProvider>,
    );
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/c/acme/tasks");
    expect(within(crumbs).getByText("Write the script")).toBeInTheDocument();
    expect(within(crumbs).getByText("ACME-1").className).toContain("font-mono");
  });

  it("holds the sidebar toggle and remembers the choice", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ShellProvider>
        <PageHeader title="Tasks" />
        <Collapsed />
      </ShellProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByTestId("collapsed")).toHaveTextContent("true");
    expect(window.localStorage.getItem("flywheel-sidebar")).toBe("collapsed");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });
});
