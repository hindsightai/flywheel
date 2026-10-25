import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { accessRequest, api, ids, toolConnection } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AccessCard } from "./access-card";

const base = api(`/companies/${ids.company}`);

const routes = (view: { browserConnectionId: string | null } = { browserConnectionId: ids.connection }, connections = [toolConnection()]): MockRoute[] => [
  { path: `${base}/access-requests`, body: { items: [accessRequest()], ...view } },
  { path: `${base}/tool-connections`, body: { items: connections } },
  { method: "POST", path: new RegExp(`${base}/access-requests/[^/]+/decide$`), body: accessRequest({ status: "connected", connectionId: ids.connection }) },
];

/** What the server answers when a company's browser is opened: a connection exists, and no browser went anywhere. */
const connectResult = () => ({ identity: "hindsightbrowser", provider: "direct", toolkit: "Hindsight Browser", status: "connected", authorizationUrl: null, accounts: [], messageCode: "connected", messageParams: {} });

const renderCard = (requests = [accessRequest()]) => renderWithProviders(<AccessCard requests={requests} companyId={ids.company} slug="acme" />);

describe("AccessCard", () => {
  it("names the account and why the work needs it, and leads with the browser", async () => {
    mockFetch(routes());
    renderCard();
    const card = screen.getByTestId("access-card");
    expect(card).toHaveTextContent("Accounts the team needs");
    expect(card).toHaveTextContent("1 waiting on you");
    // R45: how it works is said once, and the sign-in is the first action on the row.
    expect(card).toHaveTextContent("You sign in once in a browser here.");
    const row = within(screen.getByRole("list", { name: "Accounts asked for" })).getAllByRole("listitem");
    expect(row).toHaveLength(1);
    expect(row[0]).toHaveTextContent("YouTube Studio");
    expect(row[0]).toHaveTextContent("The analyst reads watch hours from Studio; without it the gate is unmeasured.");
    await waitFor(() => expect(within(row[0]!).getByRole("link", { name: "Sign in once" })).toHaveAttribute("href", `/c/acme/connectors/${ids.connection}`));
    const links = within(row[0]!).getAllByRole("link");
    expect(links[0]).toHaveAccessibleName("Sign in once");
    // Never a credential: the card has no field to type one into.
    expect(within(card).queryByRole("textbox")).toBeNull();
  });

  it("carries the account into the catalogue filter, so browse opens on the matches", async () => {
    mockFetch(routes());
    renderCard();
    // R48: the account text is the `q` the connectors page reads.
    expect(screen.getByRole("link", { name: "Connect an app instead" })).toHaveAttribute("href", "/c/acme/connectors?section=browse&q=YouTube%20Studio");
  });

  it("offers to set up the browser when the company has none, then opens its page", async () => {
    // The company has no browser until the connect call makes one, which is what the second read of the asks sees.
    let browserConnectionId: string | null = null;
    const calls = mockFetch([
      { path: `${base}/access-requests`, body: () => ({ items: [accessRequest()], browserConnectionId }) },
      { path: `${base}/tool-connections`, body: { items: [toolConnection()] } },
      {
        method: "POST",
        path: `${base}/connectors/hindsightbrowser/connect`,
        body: () => {
          browserConnectionId = ids.connection;
          return connectResult();
        },
      },
    ]);
    renderCard();
    // R46: no browser yet, so no sign-in door — the card offers the browser itself.
    await waitFor(() => expect(screen.getByTestId("access-set-up-browser")).toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Sign in once" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Set up the browser" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/connectors/${ids.connection}`));
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: `${base}/connectors/hindsightbrowser/connect`,
      body: { method: "open", values: {} },
    });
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
    mockFetch(routes({ browserConnectionId: null }, []));
    renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    expect(await screen.findByTestId("access-no-connections")).toHaveTextContent("Nothing is connected yet. Connect the account first, then come back and say which one it is.");
    expect(screen.queryByTestId("access-chooser")).toBeNull();
  });

  it("asks the company for its connections only once the operator opens the chooser", async () => {
    const calls = mockFetch(routes());
    renderCard();
    await waitFor(() => expect(screen.getByRole("link", { name: "Sign in once" })).toBeInTheDocument());
    expect(calls.some((call) => call.url === `${base}/tool-connections`)).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Mark connected" }));
    await waitFor(() => expect(calls.some((call) => call.url === `${base}/tool-connections`)).toBe(true));
  });
});
