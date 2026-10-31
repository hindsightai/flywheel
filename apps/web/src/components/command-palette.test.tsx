import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, company, ids, task } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CommandPalette } from "./command-palette";

describe("CommandPalette", () => {
  it("opens on Cmd+K and navigates to a section or an agent", async () => {
    mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo()] } },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
    expect(await screen.findByText("Casey Morgan")).toBeInTheDocument();

    await userEvent.setup().click(screen.getByText("Org chart"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/org");
  });

  /** Waiting on a person is the one queue. The palette does not offer a second one. */
  it("lists neither the inbox nor the approvals page", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByText("Org chart")).toBeInTheDocument();
    expect(screen.queryByText("Inbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Approvals")).not.toBeInTheDocument();
    await userEvent.setup().keyboard("{Escape}");
  });

  /** Below `sm` the label and the keyboard hint are off (a phone has no ⌘K anyway), so the button carries its own name. */
  it("keeps its name when the label and the shortcut hint are hidden at phone width", () => {
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    const button = screen.getByRole("button", { name: "Search" });
    expect(button).toHaveAttribute("aria-label", "Search");
    expect(button.querySelector("kbd")).toHaveClass("hidden");
  });

  /** P2 decision 4: Create company opens the dialog. It used to send the person to the sign-in page. */
  it("opens the create company dialog instead of the sign-in page", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.click(await screen.findByText("Create an organization"));
    expect(await screen.findByLabelText("Slug")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalledWith("/auth");
  });

  it("searches tasks by title or identifier through the tasks route", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo()] } },
      { path: api(`/companies/${ids.company}/tasks?q=script`), body: { items: [task()], nextCursor: null } },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.type(await screen.findByPlaceholderText("Jump to…"), "script");
    expect(await screen.findByText("ACME-1")).toBeInTheDocument();
    expect(calls.some((c) => c.url === api(`/companies/${ids.company}/tasks?q=script`))).toBe(true);
    await user.click(screen.getByText("Write the script"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/ACME-1");
  });
});
