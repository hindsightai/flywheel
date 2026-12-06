import { screen, within } from "@testing-library/react";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { FunctionOperatingView } from "@/components/business-functions/function-operating-view";
import { pipeline, pipelineId, stage } from "@/components/pipelines/test-fixtures";
import { businessFunction, deliverableType, teamRoutes, workProductType } from "@/components/teams/test-fixtures";

it("shows each installed workflow once, including a work type with separate stages", async () => {
  const secondId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f22";
  const fn = businessFunction({
    pipelineId,
    deliverableTypes: [deliverableType({ pipelineId, resultAfterHours: 168 }), { ...workProductType(), pipelineId: secondId }],
  });
  const second = pipeline({
    id: secondId, name: "Fact checking", stages: [
      stage("working", { description: "Verify the evidence.", ownerAgentName: "Reviewer" }), stage("triage"),
    ],
  });
  mockFetch([
    ...teamRoutes({ functions: [fn] }),
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/pipelines/${pipelineId}`), body: pipeline() },
    { path: api(`/companies/${ids.company}/pipelines/${secondId}`), body: second },
  ]);
  renderWithProviders(<FunctionOperatingView fn={fn} />, { company: company() });
  const section = (await screen.findByRole("heading", { name: "Fact checking" })).closest("section")!;
  const rows = within(section).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("Triage");
  expect(rows[1]).toHaveTextContent("Reviewer");
  expect(rows[1]).toHaveTextContent("Verify the evidence.");
  expect(within(section).getByRole("link", { name: "Stage settings" })).toHaveAttribute("href", `/c/acme/pipelines/${secondId}/settings`);
  expect(await screen.findAllByRole("link", { name: "Stage settings" })).toHaveLength(2);
  expect(screen.getByText("The team can read results for Short video after 7 days.")).toBeVisible();
  expect(screen.getByText("Daily · Central Time")).toBeVisible();
});
