import { screen } from "@testing-library/react";
import { company } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { PlaceholderPage } from "./placeholder-page";

describe("PlaceholderPage", () => {
  it.each([
    ["inbox", "Inbox"],
    ["tasks", "Tasks"],
    ["projects", "Projects"],
    ["goals", "Goals"],
  ] as const)("renders %s with the nav label and a pointer to agents", (section, label) => {
    renderWithProviders(<PlaceholderPage section={section} />, { company: company() });
    expect(screen.getByRole("heading", { name: label })).toBeInTheDocument();
    expect(screen.getByText("Arrives in the next phase")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to agents" })).toHaveAttribute("href", "/c/acme/agents");
  });
});
