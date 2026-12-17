import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { CompanyContext } from "@/components/company-context";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SettingsPage } from "../../../src/components/settings/settings-page";

const companyPath = api(`/companies/${ids.company}`);

describe("SettingsPage", () => {
  it("saves name and description as one patch", async () => {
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

  it("shows no memory internals: no bank, stats, disposition, or connection status", () => {
    const calls = mockFetch([]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.queryByTestId("memory-card")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText(/flywheel-acme|Hindsight(?! OS)|bank|Disposition|Skepticism/)).toBeNull();
    expect(calls.some((c) => c.url.endsWith("/memory") || c.url.endsWith("/health"))).toBe(false);
  });

  it("deletes the company and its memory after confirmation, then goes to the start", async () => {
    const user = userEvent.setup();
    document.cookie = "flywheel-last-company=acme; path=/";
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
    expect(document.cookie).not.toContain("flywheel-last-company=acme");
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

    // What the provider hands down after another part of the app refreshes the company: same name and description.
    const after = company({ updatedAt: "2026-10-18T13:00:00.000Z" });
    rerender(
      <CompanyContext.Provider value={after}>
        <SettingsPage />
      </CompanyContext.Provider>,
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Acme");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  /** P9 and Task 8.3: no documents panel, and the browser limits live on their own page. */
  it("shows no documents panel and no browser settings", () => {
    const calls = mockFetch([]);
    renderWithProviders(<SettingsPage />, { company: company() });
    expect(screen.queryByText("No documents yet")).toBeNull();
    expect(screen.queryByLabelText("Maximum browser processes")).toBeNull();
    expect(screen.queryByLabelText("Egress proxy")).toBeNull();
    expect(calls.some((c) => c.url.includes("/documents"))).toBe(false);
  });
});
