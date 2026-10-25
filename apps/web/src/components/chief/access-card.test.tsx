import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { accessRequest, api, ids, toolConnection } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AccessCard } from "./access-card";

const base = api(`/companies/${ids.company}`);

/** Where the server says the browser is: a task of the company, already open at the site. */
const signInResult = () => ({ taskId: ids.task1, taskIdentifier: "ACME-7", browserId: ids.connection, connectionId: ids.connection, identityId: ids.connection });

const routes = (connections = [toolConnection()]): MockRoute[] => [
  { path: `${base}/tool-connections`, body: { items: connections } },
  { method: "POST", path: new RegExp(`${base}/access-requests/[^/]+/sign-in$`), body: signInResult() },
  { method: "POST", path: new RegExp(`${base}/access-requests/[^/]+/decide$`), body: accessRequest({ status: "connected", connectionId: ids.connection }) },
];

const renderCard = (requests = [accessRequest()]) => renderWithProviders(<AccessCard requests={requests} companyId={ids.company} slug="acme" />);

describe("AccessCard", () => {
  it("names the account and why the work needs it, and leads with the browser", async () => {
    mockFetch(routes());
    renderCard();
    const card = screen.getByTestId("access-card");
    expect(card).toHaveTextContent("Accounts the team needs");
    expect(card).toHaveTextContent("1 waiting on you");
    // R45: what the button does is said before it is pressed, and the password sentence is the one that matters.
    expect(card).toHaveTextContent("Your password goes to the site and nowhere else.");
    const row = within(screen.getByRole("list", { name: "Accounts asked for" })).getAllByRole("listitem");
    expect(row).toHaveLength(1);
    expect(row[0]).toHaveTextContent("YouTube Studio");
    expect(row[0]).toHaveTextContent("The analyst reads watch hours from Studio; without it the gate is unmeasured.");
    expect(within(row[0]!).getAllByRole("button")[0]).toHaveAccessibleName("Sign in once");
    // Never a credential: the card has no field to type one into, and the ask names its own site.
    expect(within(card).queryByRole("textbox")).toBeNull();
  });

  it("opens a browser at the account's sign-in page and goes to the live view", async () => {
    const calls = mockFetch(routes());
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Sign in once" }));
    // One click does the lot: the server opens the company's browser, makes the saved login, and starts it.
    // The browser it just opened is named: the sign-in task holds every browser ever opened on it.
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/tasks/ACME-7?tab=browser&browser=${ids.connection}`));
    expect(calls.find((call) => call.url.endsWith("/sign-in"))).toMatchObject({
      method: "POST",
      url: `${base}/access-requests/${ids.accessRequest}/sign-in`,
      body: {},
    });
  });

  it("asks which page to sign in on only when the ask names no site", async () => {
    const calls = mockFetch(routes());
    renderCard([accessRequest({ origins: [] })]);
    const url = screen.getByRole("textbox", { name: "Which page do you sign in on?" });
    // Nothing to open until the Boss says where, so the button waits for an address.
    expect(screen.getByRole("button", { name: "Sign in once" })).toBeDisabled();
    await userEvent.type(url, "https://app.stripe.com/login");
    await userEvent.click(screen.getByRole("button", { name: "Sign in once" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/sign-in"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/sign-in"))!.body).toEqual({ url: "https://app.stripe.com/login" });
  });

  it("carries the account into the catalogue filter, so browse opens on the matches", async () => {
    mockFetch(routes());
    renderCard();
    // R48: the account text is the `q` the connectors page reads.
    expect(screen.getByRole("link", { name: "Connect an app instead" })).toHaveAttribute("href", "/c/acme/connectors?section=browse&q=YouTube%20Studio");
  });

  it("marks the ask connected by naming the connection that answered it", async () => {
    const calls = mockFetch(routes());
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    const chooser = await screen.findByTestId("access-chooser");
    await userEvent.click(within(chooser).getByRole("combobox", { name: "Which connection answers it" }));
    await userEvent.click(await screen.findByRole("option", { name: "Notion (team)" }));
    await userEvent.click(within(chooser).getByRole("button", { name: "That's the one" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: `${base}/access-requests/${ids.accessRequest}/decide`,
      body: { status: "connected", connectionId: ids.connection },
    });
    await waitFor(() => expect(screen.queryByTestId("access-chooser")).toBeNull());
  });

  it("will not mark it connected with nothing chosen, and the chooser closes on Never mind", async () => {
    const calls = mockFetch(routes());
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    const chooser = await screen.findByTestId("access-chooser");
    expect(within(chooser).getByRole("button", { name: "That's the one" })).toBeDisabled();
    await userEvent.click(within(chooser).getByRole("button", { name: "Never mind" }));
    await waitFor(() => expect(screen.queryByTestId("access-chooser")).toBeNull());
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("says what to do first when the company has nothing connected yet", async () => {
    mockFetch(routes([]));
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    expect(await screen.findByTestId("access-no-connections")).toHaveTextContent("Nothing is connected yet. Connect the account first, then come back and say which one it is.");
    expect(screen.queryByTestId("access-chooser")).toBeNull();
  });

  it("asks the company for its connections only once the operator opens the chooser", async () => {
    const calls = mockFetch(routes());
    renderCard();
    expect(screen.getByRole("button", { name: "Sign in once" })).toBeInTheDocument();
    expect(calls.some((call) => call.url === `${base}/tool-connections`)).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    await waitFor(() => expect(calls.some((call) => call.url === `${base}/tool-connections`)).toBe(true));
  });
});
