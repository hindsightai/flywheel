import { waitFor } from "@testing-library/react";
import { useRouter } from "@/i18n/navigation";
import { company } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { catalogRoutes, runningFunction, teamId } from "@/components/catalog/test-fixtures";
import { CompanyHome } from "../../../src/components/catalog/company-home";

const render = (extra: Parameters<typeof catalogRoutes>[0] = {}) => {
  mockFetch(catalogRoutes(extra));
  return renderWithProviders(<CompanyHome />, { company: company() });
};

const team = { id: teamId, companyId: company().id, name: "Media Network", slug: "media-network", leadAgentId: null, leadAgentName: null, agentIds: [], createdAt: "2026-10-28T09:00:00.000Z", updatedAt: "2026-10-28T09:00:00.000Z" };

/**
 * The organization root. What it runs decides where a person lands, so nothing stores a setup stage.
 */
describe("CompanyHome", () => {
  it("sends an organization that runs nothing to its own catalog", async () => {
    render();
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/catalog/acme"));
  });

  it("sends an organization that runs something to the team that runs it", async () => {
    render({ functions: [runningFunction()], teams: [team] });
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/c/acme/teams/media-network"));
  });

  it("sends an organization with two teams or more to the organization overview", async () => {
    const second = { ...team, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f98", name: "Support", slug: "support" };
    render({ functions: [runningFunction()], teams: [team, second] });
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/c/acme/overview"));
  });

  /** A function whose team cannot be named leaves nowhere to send the person, so the catalog is the safe screen. */
  it("sends them to the catalog when a function names a team the teams route does not return", async () => {
    render({ functions: [runningFunction()], teams: [] });
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/catalog/acme"));
  });
});
