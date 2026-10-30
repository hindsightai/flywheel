import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CompanyForm } from "./company-form";

describe("CompanyForm", () => {
  it("disables Save again once the saved company comes back with the new fields", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: api(`/companies/${ids.company}`), body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    const { rerender } = renderWithProviders(<CompanyForm company={company()} />);
    await user.type(screen.getByLabelText("Mission"), " Ship weekly.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Organization saved"));
    expect(calls[0]?.body).toEqual({ mission: "One great video a week. Ship weekly." });

    // The provider re-renders the page with the saved company; the draft now matches it, so there is nothing to save.
    rerender(<CompanyForm company={company({ mission: "One great video a week. Ship weekly.", updatedAt: "2026-10-18T13:00:00.000Z" })} />);
    expect(screen.getByLabelText("Mission")).toHaveValue("One great video a week. Ship weekly.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });
});
