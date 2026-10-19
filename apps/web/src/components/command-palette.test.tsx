import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, company, ids } from "@/test/fixtures";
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
});
