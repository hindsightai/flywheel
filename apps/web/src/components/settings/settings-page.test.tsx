import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { CompanyContext } from "@/components/company-context";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SettingsPage } from "./settings-page";

const companyPath = api(`/companies/${ids.company}`);

describe("SettingsPage", () => {
  it("saves name, description, and mission as one patch", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: companyPath, body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Organization saved"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Acme" });
    expect(screen.queryByLabelText("Slug")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Advanced" }));
    expect(screen.getByLabelText("Slug")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Task key")).toHaveAttribute("readonly");
  });

  it("offers the mission as an optional field with a plain hint", () => {
    mockFetch([]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.getByLabelText("Mission")).toHaveValue("One great video a week.");
    expect(screen.getByLabelText("Mission")).toHaveAccessibleDescription("Optional. What the organization is working toward.");
  });

  it("shows no memory internals: no bank, stats, disposition, or connection status", () => {
    const calls = mockFetch([]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.queryByTestId("memory-card")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText(/hos-acme|Hindsight|bank|Disposition|Skepticism/)).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/memory") || c.url.endsWith("/health"))).toBe(false);
  });

  it("deletes the company and its memory after confirmation, then goes to the start", async () => {
    const user = userEvent.setup();
    document.cookie = "hos-last-company=acme; path=/";
    const calls = mockFetch([{ method: "DELETE", path: /\/api\/v1\/companies\/[^/?]+\?deleteBank=(true|false)$/ }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    await user.click(screen.getByRole("button", { name: "Delete organization" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(dialog).toHaveTextContent("Everything in the organization is removed, including what its agents have learned.");
    expect(dialog).not.toHaveTextContent(/Hindsight|bank/);
    await user.click(within(dialog).getByRole("button", { name: "Delete organization" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/"));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${companyPath}?deleteBank=true`);
    expect(document.cookie).not.toContain("hos-last-company=acme");
    expect(toast.success).toHaveBeenCalledWith("Acme Video deleted");
  });

  it("deletes nothing when the dialog is cancelled", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "DELETE", path: /\/api\/v1\/companies\/[^/?]+\?deleteBank=(true|false)$/ }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    await user.click(screen.getByRole("button", { name: "Delete organization" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Acme Video?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("keeps the company form's draft when the provider refreshes the company with the same fields", async () => {
    const user = userEvent.setup();
    mockFetch([]);
    const before = company();
    const { rerender } = renderWithProviders(
      <CompanyContext.Provider value={before}>
        <SettingsPage />
      </CompanyContext.Provider>,
    );
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Acme");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();

    // What the provider hands down after another part of the app refreshes the company: same name, description, and mission.
    const after = company({ updatedAt: "2026-10-18T13:00:00.000Z" });
    rerender(
      <CompanyContext.Provider value={after}>
        <SettingsPage />
      </CompanyContext.Provider>,
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Acme");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it("shows the company's browser cap and price and saves a change as a patch of settings.browsers with the rest carried along", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: companyPath, body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const field = screen.getByLabelText("Open browsers at most");
    expect(field).toHaveValue(2);
    expect(field).toHaveAccessibleDescription("How many self-hosted browsers this organization may have open at once. The cloud sets this per plan.");
    const price = screen.getByLabelText("Price per browser minute (cents)");
    expect(price).toHaveValue(0);
    expect(price).toHaveAccessibleDescription("Booked to the ledger for every minute a self-hosted browser is open. Zero books nothing.");
    expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "5");
    await user.clear(price);
    await user.type(price, "12");
    await user.click(screen.getByRole("button", { name: "Save limits" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Browser settings saved"));
    // The egress kind rides along untouched: the patch carries what the page read, so it cannot flip it.
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 5, pricePerMinuteCents: 12, egress: { kind: "none" } } } });
  });

  it("sets the egress proxy through its own route, never shows the address back, and clears it", async () => {
    const user = userEvent.setup();
    const egressPath = `${companyPath}/browser-egress`;
    const calls = mockFetch([{ method: "PUT", path: egressPath, body: (body: unknown) => company({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: (body as { proxyUrl: string | null }).proxyUrl === null ? "none" : "proxy" } } } }) }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    const field = screen.getByLabelText("Egress proxy");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    expect(screen.getByTestId("settings-browsers-egress-state")).toHaveTextContent("Not set");
    expect(screen.queryByRole("button", { name: "Clear proxy" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save proxy" })).toBeDisabled();
    await user.type(field, "http://egress-user:egress-pass@gateway.example.net:3128");
    await user.click(screen.getByRole("button", { name: "Save proxy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Egress proxy saved"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ proxyUrl: "http://egress-user:egress-pass@gateway.example.net:3128" });
    // The address appears nowhere on the page once sent: the company answers only that one is set.
    expect(document.body.textContent).not.toContain("egress-pass");
    expect(document.body.textContent).not.toContain("gateway.example.net");

    // The company as it comes back with one set (the test's company context is static, so it is rendered afresh):
    // "Set", an empty field again, and a Clear that sends null.
    cleanup();
    renderWithProviders(<SettingsPage />, { company: company({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "proxy" } } } }) });
    expect(screen.getByTestId("settings-browsers-egress-state")).toHaveTextContent("Set");
    expect(screen.getByLabelText("Egress proxy")).toHaveValue("");
    expect(document.body.textContent).not.toContain("gateway.example.net");
    await user.click(screen.getByRole("button", { name: "Clear proxy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Egress proxy cleared"));
    expect(calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ proxyUrl: null });
  });

  it("mounts the company's documents panel", async () => {
    mockFetch([{ path: `${companyPath}/documents?ownerKind=company&ownerId=${ids.company}`, body: { items: [] } }, { path: api("/me"), body: me() }, { path: `${companyPath}/agents`, body: { items: [] } }]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });
});
