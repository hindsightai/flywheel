import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, company } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CreateCompanyDialog } from "../../src/components/create-company-dialog";

/** P2 decision 4: a name, the slug it derives, and the create. No harness step and no agents. */
describe("CreateCompanyDialog", () => {
  it("derives the slug from the name, posts both, and goes to the company it made", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: api("/companies"), body: { items: [] } },
      { method: "POST", path: api("/companies"), body: company({ slug: "media-network", name: "Media Network" }) },
    ]);
    renderWithProviders(<CreateCompanyDialog open onOpenChange={jest.fn()} />);

    await user.type(screen.getByLabelText("Name"), "Media Network");
    expect(screen.getByLabelText("Slug")).toHaveValue("media-network");
    await user.click(screen.getByRole("button", { name: "Create the organization" }));

    const posted = calls.find((call) => call.method === "POST");
    expect(posted?.body).toEqual({ name: "Media Network", slug: "media-network" });
    expect(useRouter().push).toHaveBeenCalledWith("/c/media-network");
  });

  it("opens import in the organization just created", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), body: company({ slug: "custom", name: "Custom" }) }]);
    renderWithProviders(<CreateCompanyDialog open onOpenChange={jest.fn()} />);
    await user.type(screen.getByLabelText("Name"), "Custom");
    await user.click(screen.getByRole("radio", { name: "Import an organization export" }));
    await user.click(screen.getByRole("button", { name: "Create the organization" }));
    expect(useRouter().push).toHaveBeenCalledWith("/c/custom/settings/import");
  });

  it("keeps a slug the person typed, and refuses one the server cannot take", async () => {
    const user = userEvent.setup();
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<CreateCompanyDialog open onOpenChange={jest.fn()} />);

    await user.type(screen.getByLabelText("Name"), "Media Network");
    const slug = screen.getByLabelText("Slug");
    await user.clear(slug);
    await user.type(slug, "Media Network");
    expect(slug).toHaveValue("Media Network");
    expect(screen.getByText("Use lowercase letters, digits and single hyphens.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create the organization" })).toBeDisabled();
  });

  it("will not create a company with no name", () => {
    mockFetch([{ path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<CreateCompanyDialog open onOpenChange={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Create the organization" })).toBeDisabled();
  });
});
