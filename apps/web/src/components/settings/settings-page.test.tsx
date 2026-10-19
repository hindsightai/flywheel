import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { CompanyContext } from "@/components/company-context";
import { api, company, companyMemory, health, ids, me } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SettingsPage } from "./settings-page";

const companyPath = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [
  { path: api("/health"), body: health() },
  { path: `${companyPath}/memory`, body: companyMemory() },
];

describe("SettingsPage", () => {
  it("saves name, description, and mission as one patch", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: companyPath, body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Company saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Acme" });
    expect(screen.getByLabelText("Slug")).toHaveAttribute("readonly");
  });

  it("saves the disposition from the sliders", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "PATCH", path: companyPath, body: company() }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const skepticism = screen.getByRole("slider", { name: "Skepticism" });
    expect(skepticism).toHaveAttribute("aria-valuenow", "3");
    skepticism.focus();
    await user.keyboard("{ArrowRight}");
    expect(skepticism).toHaveAttribute("aria-valuenow", "4");
    await user.click(screen.getByRole("button", { name: "Save disposition" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Disposition saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } } });
  });

  it("shows live bank stats, the bank id, the connection, and the Hindsight link", async () => {
    mockFetch(routes());
    renderWithProviders(<SettingsPage />, { company: company() });
    const card = await screen.findByTestId("memory-card");
    expect(await within(card).findByTitle("1,200")).toHaveTextContent("1.2k");
    expect(within(card).getByTitle("14")).toHaveTextContent("14");
    expect(within(card).getByText("hos-acme")).toBeInTheDocument();
    expect(within(card).getByText("0 pending · 1 failed")).toBeInTheDocument();
    expect(within(card).getByText("Never")).toBeInTheDocument();
    expect(await within(card).findByText("Hindsight · 5ms")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open in Hindsight" })).toHaveAttribute("href", "http://localhost:3001/banks/hos-acme");
  });

  it("explains when stats need Hindsight", async () => {
    mockFetch([{ path: api("/health"), body: health() }, { path: `${companyPath}/memory`, status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "getBankStats", bankId: "hos-acme" }) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const card = await screen.findByTestId("memory-card");
    expect(await within(card).findByText("Hindsight unreachable")).toBeInTheDocument();
    expect(within(card).getByText("Hindsight unreachable: connect ECONNREFUSED")).toBeInTheDocument();
  });

  it("deletes the company and its bank only when the box is ticked, then goes to the start", async () => {
    const user = userEvent.setup();
    document.cookie = "hos-last-company=acme; path=/";
    const calls = mockFetch([...routes(), { method: "DELETE", path: /\/api\/v1\/companies\/[^/?]+\?deleteBank=(true|false)$/ }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    await user.click(screen.getByRole("button", { name: "Delete company" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Also delete the Hindsight bank hos-acme" }));
    await user.click(within(dialog).getByRole("button", { name: "Delete company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/"));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${companyPath}?deleteBank=true`);
    expect(document.cookie).not.toContain("hos-last-company=acme");
    expect(toast.success).toHaveBeenCalledWith("Acme Video deleted");
  });

  it("keeps the bank by default and forgets a ticked box once the dialog is cancelled", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...routes(), { method: "DELETE", path: /\/api\/v1\/companies\/[^/?]+\?deleteBank=(true|false)$/ }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    await user.click(screen.getByRole("button", { name: "Delete company" }));
    let dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    const box = () => within(dialog).getByRole("checkbox", { name: "Also delete the Hindsight bank hos-acme" });
    expect(box()).not.toBeChecked();
    await user.click(box());
    expect(box()).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Delete company" }));
    dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    expect(box()).not.toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Delete company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/"));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${companyPath}?deleteBank=false`);
  });

  it("offers no bank option when the company has no bank", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    renderWithProviders(<SettingsPage />, { company: company({ hindsightBankId: null }) });
    await user.click(screen.getByRole("button", { name: "Delete company" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(dialog).toHaveTextContent("Everything in the company is removed.");
    expect(dialog).not.toHaveTextContent("Hindsight bank");
  });

  it("keeps the company form's draft when a disposition save refreshes the company", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    const before = company();
    const { rerender } = renderWithProviders(
      <CompanyContext.Provider value={before}>
        <SettingsPage />
      </CompanyContext.Provider>,
    );
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Acme");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();

    // What the provider hands down after usePatchCompany writes the saved disposition into the by-slug query.
    const after = company({ settings: { disposition: { skepticism: 4, literalism: 3, empathy: 3 } }, updatedAt: "2026-10-18T13:00:00.000Z" });
    rerender(
      <CompanyContext.Provider value={after}>
        <SettingsPage />
      </CompanyContext.Provider>,
    );
    expect(screen.getByRole("slider", { name: "Skepticism" })).toHaveAttribute("aria-valuenow", "4");
    expect(screen.getByRole("button", { name: "Save disposition" })).toBeDisabled();
    expect(screen.getByLabelText("Name")).toHaveValue("Acme");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it("mounts the company's documents panel", async () => {
    mockFetch([...routes(), { path: `${companyPath}/documents?ownerKind=company&ownerId=${ids.company}`, body: { items: [] } }, { path: api("/me"), body: me() }, { path: `${companyPath}/agents`, body: { items: [] } }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });
});
