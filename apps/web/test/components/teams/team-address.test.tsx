import { screen, waitFor } from "@testing-library/react";
import { useRouter } from "@/i18n/navigation";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { team } from "@/components/teams/test-fixtures";
import { TeamAddress } from "../../../src/components/teams/team-address";

/** Issue 1: a link to an old slug of a team opens the same page at the team's current slug. */
describe("TeamAddress", () => {
  const renderAt = (teamSlug: string, pathname: string) => {
    globalThis.__hosTestPathname = pathname;
    mockFetch([{ path: api(`/companies/${ids.company}/teams`), body: { items: [team({ slug: "video-studio", previousSlugs: ["video-production"] })] } }]);
    return renderWithProviders(
      <TeamAddress teamSlug={teamSlug}>
        <p>The team page</p>
      </TeamAddress>,
      { company: company() },
    );
  };

  it("sends an old address to the same page at the current slug, and draws nothing meanwhile", async () => {
    renderAt("video-production", "/c/acme/teams/video-production/settings/general");
    await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith("/c/acme/teams/video-studio/settings/general"));
    expect(screen.queryByText("The team page")).toBeNull();
  });

  it("draws the page at the current slug", async () => {
    renderAt("video-studio", "/c/acme/teams/video-studio");
    expect(await screen.findByText("The team page")).toBeInTheDocument();
    expect(useRouter().replace).not.toHaveBeenCalled();
  });

  it("draws the page for a slug no team holds, so the page can say so", async () => {
    renderAt("nobody", "/c/acme/teams/nobody");
    expect(await screen.findByText("The team page")).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(useRouter().replace).not.toHaveBeenCalled();
  });
});
