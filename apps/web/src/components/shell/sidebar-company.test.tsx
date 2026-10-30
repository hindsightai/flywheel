import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SidebarCompany } from "./sidebar-company";

describe("SidebarCompany", () => {
  /** P2 decision 4: Create company opens the dialog. It used to send the person to the sign-in page. */
  it("opens the create company dialog instead of the sign-in page", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: api("/companies"), body: { items: [company()] } }]);
    renderWithProviders(<SidebarCompany slug="acme" collapsed={false} />);

    await user.click(await screen.findByRole("button", { name: "Switch organization" }));
    await user.click(await screen.findByText("Create an organization"));
    expect(await screen.findByLabelText("Slug")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalledWith("/auth");
  });
});
