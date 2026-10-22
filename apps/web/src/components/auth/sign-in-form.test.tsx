import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";

/** jest.setup.ts gives every suite one router object and jest.config.cjs clears its mocks between tests. */
const useRouterMock = () => useRouter() as unknown as { push: jest.Mock; replace: jest.Mock };
import { api, me, session } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { SignInForm } from "./sign-in-form";


describe("SignInForm", () => {
  /**
   * A fresh install has nobody to sign in as, and there is no sign-up anywhere in the product — an account is
   * made by invitation. Showing a sign-in form here would be a dead end.
   */
  it("asks the first person to create an account, not to sign in", async () => {
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: false, localMode: true }) }]);
    renderWithProviders(<SignInForm />);
    expect(await screen.findByRole("button", { name: "Create your account" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your name")).toBeInTheDocument();
  });

  it("asks everybody after that to sign in, and does not ask for a name", async () => {
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: true, localMode: false, user: null }) }]);
    renderWithProviders(<SignInForm />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Your name")).toBeNull();
  });

  it("claims the instance and lands where the caller was going", async () => {
    const calls = mockFetch([
      { path: api("/auth/session"), body: session({ claimed: false }) },
      { method: "POST", path: api("/bootstrap/claim"), status: 201, body: { user: me().user } },
    ]);
    renderWithProviders(<SignInForm next="/c/acme/overview" />);
    await userEvent.type(await screen.findByLabelText("Your name"), "Chris");
    await userEvent.type(screen.getByLabelText("Email"), "chris@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-enough-password");
    await userEvent.click(screen.getByRole("button", { name: "Create your account" }));
    await waitFor(() => expect(useRouterMock().push).toHaveBeenCalledWith("/c/acme/overview"));
    expect(calls.some((call) => call.url.endsWith("/bootstrap/claim"))).toBe(true);
  });

  /** An open redirect would turn the sign-in page into a phishing hop. Anything not a local path is ignored. */
  it("refuses to be redirected off the instance", async () => {
    mockFetch([
      { path: api("/auth/session"), body: session({ claimed: true, localMode: false, user: null }) },
      { method: "POST", path: api("/auth/sign-in"), body: { user: me().user } },
    ]);
    renderWithProviders(<SignInForm next="//evil.example.com/steal" />);
    await userEvent.type(await screen.findByLabelText("Email"), "chris@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-enough-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(useRouterMock().push).toHaveBeenCalledWith("/"));
  });

  it("says the credentials did not match, without saying which half", async () => {
    mockFetch([
      { path: api("/auth/session"), body: session({ claimed: true, localMode: false, user: null }) },
      { method: "POST", path: api("/auth/sign-in"), status: 401, body: { error: { code: "unauthorized", message: "nope", requestId: "r" } } },
    ]);
    renderWithProviders(<SignInForm />);
    await userEvent.type(await screen.findByLabelText("Email"), "chris@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong-password-here");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("That email and password do not match an account.")).toBeInTheDocument();
  });

  it("will not submit a password too short to be one", async () => {
    mockFetch([{ path: api("/auth/session"), body: session({ claimed: false }) }]);
    renderWithProviders(<SignInForm />);
    await userEvent.type(await screen.findByLabelText("Your name"), "Chris");
    await userEvent.type(screen.getByLabelText("Email"), "chris@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "short");
    expect(await screen.findByText("Use at least 12 characters.")).toBeInTheDocument();
  });
});
