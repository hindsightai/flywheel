import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CompanyForm } from "../../../src/components/settings/company-form";

describe("CompanyForm", () => {
  it("disables Save again once the saved organization comes back with the new fields", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: api(`/companies/${ids.company}`), body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    const { rerender } = renderWithProviders(<CompanyForm company={company()} />);
    await user.type(screen.getByLabelText("Description"), " Weekly.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Organization saved"));
    const description = `${company().description} Weekly.`;
    expect(calls[0]?.body).toEqual({ description });

    // The provider re-renders the page with the saved organization. The draft matches it, so there is nothing to save.
    rerender(<CompanyForm company={company({ description, updatedAt: "2026-10-18T13:00:00.000Z" })} />);
    expect(screen.getByLabelText("Description")).toHaveValue(description);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  /** P19: the mission is a removed concept. */
  it("has no Mission field", () => {
    mockFetch([]);
    renderWithProviders(<CompanyForm company={company()} />);
    expect(screen.queryByLabelText("Mission")).toBeNull();
  });

  /** A rule with no function, such as the guardrail on a new function, reads this setting of the organization. */
  it("saves the approvals before the offer with the organization patch", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: api(`/companies/${ids.company}`), body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<CompanyForm company={company()} />);
    const field = screen.getByLabelText("Approvals before Hindsight OS offers to stop asking");
    expect(field).toHaveValue(5);
    expect(screen.getByText(/Default: 5\./)).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "8");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls[0]?.body).toEqual({ pacing: { cleanApprovalsBeforeOffer: 8 } }));
  });
});
