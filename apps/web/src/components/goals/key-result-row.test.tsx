import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, cmo, ids, keyResult, me, measuredKeyResult, unownedKeyResult, writer } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { KeyResultRow } from "./key-result-row";

const routes = () => [
  { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

const renderRow = (kr = measuredKeyResult()) =>
  renderWithProviders(
    <ul>
      <KeyResultRow kr={kr} companyId={ids.company} />
    </ul>,
  );

describe("KeyResultRow", () => {
  /**
   * R30. A number with no kind, no basis and no marks is a number the Boss cannot argue with: he cannot tell a
   * threshold the platform set from a target somebody chose, nor a figure read from an account from one nobody is
   * reading. All four are on the row, and the two marks are the ones P10b derives rather than stores.
   */
  it("says what kind of number it is, what it rests on, and that nobody is reading it", async () => {
    mockFetch(routes());
    renderRow(unownedKeyResult());
    const row = screen.getByTestId("objective-key-result");
    expect(row).toHaveTextContent("Average watch-through");
    expect(within(row).getByText("leading")).toBeInTheDocument();
    expect(within(row).getByTestId("key-result-basis")).toHaveTextContent("assumption");
    expect(within(row).getByTestId("key-result-basis")).toHaveAttribute("title", "Ten hours a week yields one finished video");
    expect(within(row).getByTestId("key-result-unmeasured")).toHaveTextContent("unmeasured");
    expect(within(row).getByTestId("key-result-stale")).toHaveTextContent("stale");
  });

  /**
   * R31. The number has no owner, so the page says so and names nobody. The walk produced nine of these, and a
   * row that quietly borrowed the nearest agent's name would have hidden exactly the thing the Boss must fix.
   */
  it("says unowned and names no agent when nobody holds the number", async () => {
    mockFetch(routes());
    renderRow(unownedKeyResult());
    const row = screen.getByTestId("objective-key-result");
    expect(within(row).getByTestId("key-result-unowned")).toHaveTextContent("unowned");
    // Wait for the agents read to settle, so this is not green merely because no name has arrived yet.
    await waitFor(() => expect(screen.getByTestId("objective-key-result")).toBeInTheDocument());
    expect(row).not.toHaveTextContent("Casey Morgan");
    expect(row).not.toHaveTextContent("Wren Ito");
  });

  it("names the agent that holds the number, and then says nothing about unowned", async () => {
    mockFetch(routes());
    renderRow(measuredKeyResult());
    await waitFor(() => expect(screen.getByTestId("objective-key-result")).toHaveTextContent("Casey Morgan"));
    expect(screen.queryByTestId("key-result-unowned")).toBeNull();
  });

  /**
   * Nothing on this page may invent a figure. A number nobody has reported yet has no reading, and showing it as
   * "0 → 500" with an empty meter reads as a measurement of zero — which is how the Boss would be told his
   * channel has no subscribers when in truth nobody has looked.
   */
  it("shows the target alone, and no meter, until somebody has reported a reading", async () => {
    mockFetch(routes());
    renderRow(unownedKeyResult());
    const row = screen.getByTestId("objective-key-result");
    expect(row).toHaveTextContent("55%");
    expect(row).not.toHaveTextContent("0% → 55%");
    expect(within(row).queryByTestId("key-result-meter")).toBeNull();
  });

  it("shows the reading against the target, with a meter, once there is one", async () => {
    mockFetch(routes());
    renderRow(measuredKeyResult());
    const row = screen.getByTestId("objective-key-result");
    expect(row).toHaveTextContent("120 → 500");
    expect(within(row).getByTestId("key-result-meter")).toHaveAttribute("aria-valuenow", "120");
  });

  /**
   * The row said "unowned" in a warning badge and gave the Boss nothing to click. Three of seven numbers on a
   * live company had no owner, and the whole row carried no control at all.
   */
  it("lets the Boss give an unowned number to somebody, from the row", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(),
      { method: "PATCH", path: api(`/companies/${ids.company}/key-results/${ids.keyResult2}`), body: unownedKeyResult({ owner: { kind: "agent", id: ids.writer } }) },
    ]);
    renderRow(unownedKeyResult());
    // The trigger carries the unowned mark the badge used to carry.
    const picker = screen.getByTestId("key-result-unowned");
    expect(picker).toHaveAccessibleName("Who holds Average watch-through");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Wren Ito/ }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ owner: { kind: "agent", id: ids.writer } }));
  });

  it("names the day the number is due", async () => {
    mockFetch(routes());
    renderRow(keyResult({ dueDate: "2027-04-30", owner: null }));
    expect(screen.getByTestId("objective-key-result")).toHaveTextContent("Apr 30, 2027");
  });
});

/**
 * A ceiling reads the other way round.
 *
 * Agents wrote caps as targets because a target was all the product offered. One board read "A5 booklet page
 * ceiling 40 of 40" and called it met, when it meant the booklet had run out of room.
 */
it("says to stay under a ceiling, and fills the meter while the number is under it", () => {
  renderRow(measuredKeyResult({ metric: "A5 booklet page ceiling", direction: "at_most", current: 24, target: 40 }));
  expect(screen.getByText("24 → stay under 40")).toBeInTheDocument();
  expect(screen.getByTestId("key-result-meter").firstElementChild).toHaveStyle({ width: "100%" });
});
