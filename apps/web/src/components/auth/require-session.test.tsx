import { screen, waitFor } from "@testing-library/react";
import { useRouter } from "@/i18n/navigation";

/** jest.setup.ts gives every suite one router object and jest.config.cjs clears its mocks between tests. */
const useRouterMock = () => useRouter() as unknown as { push: jest.Mock; replace: jest.Mock };
import { api, session } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { RequireSession } from "./require-session";

describe("RequireSession", () => {
  it("lets everything through in local mode, because there is no door", async () => {
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: false, localMode: true }) }]);
    renderWithProviders(
      <RequireSession>
        <p>the application</p>
      </RequireSession>,
    );
    expect(await screen.findByText("the application")).toBeInTheDocument();
    expect(useRouterMock().replace).not.toHaveBeenCalled();
  });

  it("sends a signed-out caller to sign in, carrying where they were going", async () => {
    globalThis.__hosTestPathname = "/c/acme/tasks";
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: true, localMode: false, user: null }) }]);
    renderWithProviders(
      <RequireSession>
        <p>the application</p>
      </RequireSession>,
    );
    await waitFor(() => expect(useRouterMock().replace).toHaveBeenCalledWith("/auth?next=%2Fc%2Facme%2Ftasks"));
    expect(screen.queryByText("the application")).toBeNull();
    globalThis.__hosTestPathname = undefined;
  });

  /**
   * The state that matters most. Rendering the children — or the sign-in screen — before the answer arrives
   * means a signed-in person sees a login form flash on every page load.
   */
  it("shows neither the application nor a redirect while it does not yet know", () => {
    mockFetch([{ path: api("/auth/session"), body: session() }]);
    renderWithProviders(
      <RequireSession>
        <p>the application</p>
      </RequireSession>,
    );
    expect(screen.queryByText("the application")).toBeNull();
    expect(useRouterMock().replace).not.toHaveBeenCalled();
  });

  it("lets a signed-in caller through", async () => {
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: true, localMode: false }) }]);
    renderWithProviders(
      <RequireSession>
        <p>the application</p>
      </RequireSession>,
    );
    expect(await screen.findByText("the application")).toBeInTheDocument();
    expect(useRouterMock().replace).not.toHaveBeenCalled();
  });
});
