import { screen } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { company } from "@test/fixtures";
import { AssignmentDelivery } from "@/components/teams/assignment-delivery";

it("makes only saved outputs and the originating assignment navigable", () => {
  const org = company();
  renderWithProviders(
    <AssignmentDelivery
      slug={org.slug}
      delivery={{
        phase: "reviewing",
        identifier: "OPS-1",
        title: "Site references",
        outputs: [
          { key: "map", title: "North gate", workProductId: "map-id" },
          { key: "gear", title: "Equipment", workProductId: null },
        ],
      }}
    />,
    { company: org },
  );
  expect(screen.getByRole("status")).toHaveTextContent("Checking the results");
  expect(screen.getByRole("link", { name: /North gate/ })).toHaveAttribute("href", expect.stringContaining("/work/map-id"));
  expect(screen.getByRole("link", { name: /OPS-1/ })).toHaveAttribute("href", expect.stringContaining("/tasks/OPS-1"));
  expect(screen.getByText("Equipment").closest("a")).toBeNull();
});
