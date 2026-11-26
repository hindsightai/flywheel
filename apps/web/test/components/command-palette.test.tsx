import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, company, ids, task } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CommandPalette } from "../../src/components/command-palette";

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

  /** Waiting on you is the one list. The palette does not offer a second one. */
  it("lists neither the inbox, the approvals page nor the decisions page", async () => {
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByText("Org chart")).toBeInTheDocument();
    expect(screen.queryByText("Inbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Approvals")).not.toBeInTheDocument();
    expect(screen.queryByText("Decisions")).not.toBeInTheDocument();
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

  /** `settings` is in the organization block and in the settings nav. The palette lists each page once. */
  it("renders with no duplicate-key error", async () => {
    const errors = jest.spyOn(console, "error").mockImplementation(() => {});
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByText("Org chart")).toBeInTheDocument();
    expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
    expect(screen.getAllByText("Settings")).toHaveLength(1);
    errors.mockRestore();
    await userEvent.setup().keyboard("{Escape}");
  });

  it("searches through the search route and finds deliverables, documents and tasks", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo()] } },
      {
        path: api(`/companies/${ids.company}/search?q=Mem0`),
        body: {
          items: [
            { kind: "work_item", id: ids.activity, title: "Mem0 battlecard", identifier: "BATTLECARDS-3", detail: null, owner: null },
            { kind: "document", id: ids.run1, title: "Competitor baseline", identifier: null, detail: "baseline", owner: { kind: "task", id: ids.task1, identifier: "ACME-1" } },
            { kind: "task", id: ids.task1, title: "Research Mem0 pricing", identifier: "ACME-1", detail: null, owner: null },
          ],
        },
      },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.type(await screen.findByPlaceholderText("Jump to…"), "Mem0");
    expect(await screen.findByText("Mem0 battlecard")).toBeInTheDocument();
    expect(screen.getByText("Competitor baseline")).toBeInTheDocument();
    expect(screen.getByText("Research Mem0 pricing")).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes("/tasks?q="))).toBe(false);
    await user.click(screen.getByText("Competitor baseline"));
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-1?document=${ids.run1}`);
  });

  it("opens a deliverable from its search result on its task page", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: api("/companies"), body: { items: [company()] } },
      { path: api(`/companies/${ids.company}/search?q=Mem0`), body: { items: [{ kind: "work_item", id: ids.activity, title: "Mem0 battlecard", identifier: "BATTLECARDS-3", detail: null, owner: null }] } },
    ]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.type(await screen.findByPlaceholderText("Jump to…"), "Mem0");
    await user.click(await screen.findByText("Mem0 battlecard"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/BATTLECARDS-3");
  });

  /** A case identifier no longer exists. Every identifier opens a task. */
  it("opens any identifier on the task page", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<CommandPalette slug="acme" />);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await user.type(await screen.findByPlaceholderText("Jump to…"), "battlecards-7");
    await user.click(await screen.findByText("Open BATTLECARDS-7"));
    expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/BATTLECARDS-7");
  });
});
