import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CompanyContext } from "@/components/company-context";
import { api, company, detectedHarness, harness, harnessList } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { HarnessBanner } from "./harness-banner";

const org = company();
const show = () =>
  renderWithProviders(
    <CompanyContext.Provider value={org}>
      <HarnessBanner />
    </CompanyContext.Provider>,
  );
const answers = (items: ReturnType<typeof harness>[]) => mockFetch([{ path: `${api("/instance/harnesses")}?companyId=${org.id}`, body: harnessList(items, null) }]);

describe("HarnessBanner", () => {
  it("says nothing when a harness is signed in", async () => {
    const seen = answers([harness({ status: "ready" })]);
    show();
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("flags an install where no harness is signed in, and has no dismiss button", async () => {
    answers([harness({ status: "needs_login" }), harness({ kind: "process", status: "ready" }), detectedHarness({ status: "ready" })]);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("No agent can run yet");
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("opens the sign-in from the banner", async () => {
    answers([harness({ status: "needs_login" })]);
    show();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Set up" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Sign in to a harness");
  });
});
