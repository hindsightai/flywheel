import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { AssignmentDelivery, ReviewedDecision } from "@/components/teams/assignment-delivery";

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

it.each([true, false])("only opens a matching reviewed version (match %s)", async match => {
  const org = company();
  const decision = { summary: "Trial two routes and compare arrivals on Friday.", documentId: ids.writer, revisionNumber: 2, revisionId: ids.cmo };
  mockFetch([{ path: api(`/companies/${org.id}/documents/${decision.documentId}/revisions/2`), body: {
    id: match ? decision.revisionId : ids.writer, companyId: org.id, documentId: decision.documentId,
    revisionNumber: 2, author: null, summary: null, body: "Use the west gate.", createdAt: new Date().toISOString(),
  } }]);
  renderWithProviders(<ReviewedDecision companyId={org.id} decision={decision} />, { company: org });
  expect(screen.getByText(decision.summary)).toBeVisible();
  expect(screen.queryByText("Use the west gate.")).toBeNull();
  fireEvent.click(screen.getByText(/Read reviewed version 2/));
  if (match) expect(await screen.findByText("Use the west gate.")).toBeVisible();
  else {
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByText("Use the west gate.")).toBeNull();
  }
});
