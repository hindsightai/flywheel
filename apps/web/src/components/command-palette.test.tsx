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
