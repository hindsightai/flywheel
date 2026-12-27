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

it.each([
  ["thread-id", "inbox?view=all&item=thread-id"],
  [null, "tasks/OPS-2"],
])("points to the original conversation after exhaustion for %s", (followUpThread, destination) => {
  const org = company();
  renderWithProviders(
    <AssignmentDelivery
      slug={org.slug}
      delivery={{ phase: "responding", identifier: "OPS-2", title: "Field notes", outputs: [], followUpThread }}
    />,
    { company: org },
  );
  expect(screen.getByRole("status")).toHaveTextContent("No reply yet.");
  expect(screen.getByRole("link", { name: /follow up/i })).toHaveAttribute("href", `/c/${org.slug}/${destination}`);
  expect(screen.queryByText("Considering your message")).toBeNull();
});

it("shows the missing decision without asking the person to send the message again", () => {
  const org = company();
  renderWithProviders(
    <AssignmentDelivery slug={org.slug} delivery={{
      phase: "missingDisposition", identifier: "OPS-3", title: "Field notes", outputs: []
    }} />, { company: org }
  );
  expect(screen.getByRole("status")).toHaveTextContent("didn’t record a decision");
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link")).toHaveAttribute("href", expect.stringContaining("/tasks/OPS-3"));
});
