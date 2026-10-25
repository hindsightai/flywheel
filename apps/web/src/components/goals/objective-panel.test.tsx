import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { agent, api, cmo, comment, ids, me, objectiveStructure, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ObjectivePanel } from "./objective-panel";

const chief = () => agent({ id: ids.ceo, slug: "chief", role: "chief_of_staff", name: "Juno Vale", title: "Chief of Staff" });

const routes = (agents = [chief(), cmo(), writer()]): MockRoute[] => [
  { path: api(`/companies/${ids.company}/agents`), body: { items: agents } },
  { path: api("/me"), body: me() },
  { method: "POST", path: api(`/companies/${ids.company}/chief/messages`), body: comment() },
];

const structure = objectiveStructure();

const renderPanel = () => renderWithProviders(<ObjectivePanel companyId={ids.company} slug="acme" openWithBoss={structure.openWithBoss} inFlight={structure.inFlight} />);

describe("ObjectivePanel", () => {
  /**
   * §8.1 part 5, R29. The five items waiting on the Boss were the walk's real finding: they were filed as tasks
   * inside projects and he never saw them. The panel is the one place they are all listed, each with who is
   * waiting, what kind of wait it is, and how long it has been one — enough to pick which to clear first.
   */
  it("lists what is waiting for the Boss, with who is waiting and for how long", async () => {
    mockFetch(routes());
    renderPanel();
    const panel = screen.getByTestId("objective-open-with-you");
    const items = within(panel).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("YouTube Studio access");
    expect(items[0]).toHaveTextContent("Casey Morgan");
    expect(items[0]).toHaveTextContent("Needs decision");
    expect(items[0]).toHaveTextContent("held 3 days");
    expect(within(panel).getByRole("link", { name: /YouTube Studio access/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-3");
  });

  /**
   * An item nobody holds says so, rather than borrowing a name. And "held 0 days" is not a measurement anybody
   * would say out loud, so the first day says today.
   */
  it("names nobody for an unheld item, and says today rather than nought days", async () => {
    mockFetch(routes());
    renderPanel();
    const items = within(screen.getByTestId("objective-open-with-you")).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent("Your route inventory");
    expect(items[1]).toHaveTextContent("Unassigned");
    expect(items[1]).toHaveTextContent("held since today");
    expect(items[1]).not.toHaveTextContent("0 days");
    // A project with no blocker code gets no kind badge invented for it.
    expect(within(items[1] as HTMLElement).queryByTestId("open-with-you-kind")).toBeNull();
  });

  /** What is moving right now, so the Boss can tell a quiet page from a stalled company. A task with no due date says so. */
  it("lists the work in flight, and leaves the due date out when there is not one", async () => {
    mockFetch(routes());
    renderPanel();
    const items = within(screen.getByTestId("objective-in-flight")).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Lock the 20-video slate");
    expect(items[0]).toHaveTextContent("Oct 30, 2026");
    expect(items[1]).toHaveTextContent("Size the search demand");
    expect(items[1]).not.toHaveTextContent("—");
  });

  /**
   * R43's half of this page that exists today: the Boss can answer the Chief from the page he is reading, and the
   * words land on her conversation — the same thread as her home, not a second inbox nobody reads.
   */
  it("sends the Boss's message to the Chief of Staff's own conversation", async () => {
    const calls = mockFetch(routes());
    renderPanel();
    const box = await screen.findByRole("textbox", { name: /Juno Vale/ });
    await userEvent.type(box, "Where do we stand against the objective?");
    await userEvent.click(screen.getByRole("button", { name: "Say it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")).toMatchObject({
      url: api(`/companies/${ids.company}/chief/messages`),
      body: { body: "Where do we stand against the objective?" },
    });
  });

  it("offers no message box in a company that has no Chief of Staff", async () => {
    mockFetch(routes([cmo(), writer()]));
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("objective-in-flight")).toBeInTheDocument());
    expect(screen.queryByTestId("composer")).toBeNull();
  });
});
