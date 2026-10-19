import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import { api, company } from "@/test/fixtures";
import { apiError, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CreateCompanyForm } from "./create-company-form";

describe("CreateCompanyForm", () => {
  it("derives the slug from the name and the task key from the slug", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video 2");
    expect(screen.getByLabelText("Slug")).toHaveValue("acme-video-2");
    expect(screen.getByLabelText("Task key")).toHaveValue("ACMEVI");
  });

  it("lets the operator override the slug and the key", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video");
    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "ops-team");
    expect(screen.getByLabelText("Task key")).toHaveValue("OPSTEA");
    await user.clear(screen.getByLabelText("Task key"));
    await user.type(screen.getByLabelText("Task key"), "ops");
    await user.type(screen.getByLabelText("Name"), " Co");
    expect(screen.getByLabelText("Slug")).toHaveValue("ops-team");
    expect(screen.getByLabelText("Task key")).toHaveValue("OPS");
  });

  it("creates the company, remembers it, and opens its overview", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "POST", path: api("/companies"), body: company({ slug: "acme-video", name: "Acme Video", taskKey: "ACMEVI" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme Video");
    await user.type(screen.getByLabelText("Mission"), "One great video a week.");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme-video/overview"));
    expect(calls[0]?.body).toEqual({ name: "Acme Video", slug: "acme-video", taskKey: "ACMEVI", description: "", mission: "One great video a week." });
    expect(document.cookie).toContain("hos-last-company=acme-video");
    expect(toast.success).toHaveBeenCalledWith("Acme Video created");
  });

  it("shows the server's field errors inline", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 409, body: apiError("conflict", 'Company slug "acme" is already in use', { field: "slug" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent('Company slug "acme" is already in use');
    expect(alert).toHaveAttribute("id", "company-slug-message");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-describedby", "company-slug-message");
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });

  it("explains that the company was not created when Hindsight is unreachable", async () => {
    const user = userEvent.setup();
    mockFetch([{ method: "POST", path: api("/companies"), status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "ensureBank", bankId: "hos-acme" }) }]);
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Create company" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Hindsight unreachable: connect ECONNREFUSED", { description: "The company was not created." }));
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("asks for at least two characters while the derived slug is too short", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CreateCompanyForm />);
    await user.type(screen.getByLabelText("Name"), "A");
    expect(screen.getByRole("alert")).toHaveTextContent("Use at least two characters");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Create company" })).toBeDisabled();
    await user.type(screen.getByLabelText("Name"), "b");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Slug")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Slug")).toHaveAttribute("aria-describedby", "company-slug-message");
    expect(document.getElementById("company-slug-message")).toHaveTextContent("Used in links and as the bank id hos-ab.");
  });
});
