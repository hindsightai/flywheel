import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CreateCompanyForm } from "./create-company-form";

describe("CreateCompanyForm", () => {
  it("asks only for a name; the description waits behind More", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    expect(screen.queryByLabelText("Description")).toBeNull();
    expect(screen.getByRole("button", { name: "Create company" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByLabelText("Description")).toBeInTheDocument();
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
  });

  it("creates the company with the slug and task key derived from the name, remembers it, and opens its overview", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "POST", path: api("/companies"), body: company({ slug: "acme-video-2", name: "Acme Video 2", taskKey: "ACMEVI" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video 2");
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.type(screen.getByLabelText("Description"), "Short videos.");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme-video-2/overview"));
    expect(calls[0]?.body).toEqual({ name: "Acme Video 2", slug: "acme-video-2", taskKey: "ACMEVI", description: "Short videos." });
    expect(document.cookie).toContain("hos-last-company=acme-video-2");
    expect(toast.success).toHaveBeenCalledWith("Acme Video 2 created");
  });

  it("reports a duplicate slug as a taken name under the Name field", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 409, body: apiError("conflict", 'Company slug "acme" is already in use', { field: "slug" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A company with this name already exists; choose a different name.");
    expect(alert).toHaveAttribute("id", "company-name-message");
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-describedby", "company-name-message");
    expect(screen.queryByLabelText("Description")).toBeNull();
  });

  it("shows the server's field errors inline", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 400, body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "description", message: "Too long" }] }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Too long");
    expect(screen.getByLabelText("Description")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });

  it("explains that the company was not created when the memory service is unreachable, without the technical reason", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "ensureBank", bankId: "hos-acme" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The company was not created because the memory service is unreachable."));
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("ECONNREFUSED"));
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("asks for at least two characters while the derived slug is too short", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "A");
    expect(screen.getByRole("alert")).toHaveTextContent("Use at least two letters or digits.");
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Create company" })).toBeDisabled();
    await user.type(screen.getByLabelText("Name"), "b");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("button", { name: "Create company" })).toBeEnabled();
  });
});
