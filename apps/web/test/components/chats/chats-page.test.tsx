import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "@/i18n/navigation";
import { api, cmo, company, ids, retiredAgent, task, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ChatsPage } from "../../../src/components/chats/chats-page";

/** jest.setup.ts gives every suite one router object and jest.config.cjs clears its mocks between tests. */
const useRouterMock = () => useRouter() as unknown as { push: jest.Mock };

const base = api(`/companies/${ids.company}`);
const chat = task({ id: ids.task1, identifier: "ACME-7", title: "Chat with Wren Ito" });

const routes = (overrides: MockRoute[] = []): MockRoute[] => [
  ...overrides,
  { path: `${base}/chats`, body: { items: [] } },
  // A retired agent is in the roster and must not be offered: you cannot talk to somebody who has left.
  { path: `${base}/agents`, body: { items: [cmo(), writer(), retiredAgent()] } },
];

describe("ChatsPage", () => {
  it("offers every live agent and not the retired one, with the CEO as its own button", async () => {
    mockFetch(routes());
    renderWithProviders(<ChatsPage />, { company: company() });
    expect(await screen.findByRole("button", { name: "Talk to the CEO" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Talk" })).toHaveLength(2);
    expect(screen.queryByText("Old Hand")).toBeNull();
  });

  /** A conversation is a task, so opening one goes to that task: there is no second thread view. */
  it("navigates to the task the conversation is", async () => {
    mockFetch(routes([{ method: "POST", path: new RegExp("/chats/"), body: chat }]));
    renderWithProviders(<ChatsPage />, { company: company() });
    await userEvent.click((await screen.findAllByRole("button", { name: "Talk" }))[0]!);
    await waitFor(() => expect(useRouterMock().push).toHaveBeenCalledWith("/c/acme/tasks/ACME-7"));
  });

  it("opens the board conversation through its own endpoint", async () => {
    const calls = mockFetch(routes([{ method: "POST", path: `${base}/board-chat`, body: chat }]));
    renderWithProviders(<ChatsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Talk to the CEO" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/board-chat"))).toBe(true));
  });

  /** A 404 here means the instance has the surface off, which is a sentence rather than an error page. */
  it("says chats are not turned on rather than showing an error", async () => {
    mockFetch([
      { path: `${base}/chats`, status: 404, body: { error: { code: "not_found", message: "off", requestId: "r" } } },
      { path: `${base}/agents`, body: { items: [] } },
    ]);
    renderWithProviders(<ChatsPage />, { company: company() });
    expect(await screen.findByText("Chats are not turned on")).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).toBeNull();
  });

  it("lists the conversations somebody already has", async () => {
    mockFetch(routes([{ path: `${base}/chats`, body: { items: [chat] } }]));
    renderWithProviders(<ChatsPage />, { company: company() });
    expect(await screen.findByRole("link", { name: /Chat with Wren Ito/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-7");
  });
});
