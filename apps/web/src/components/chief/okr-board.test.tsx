import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { KeyResult } from "@hindsight-os/shared";
import { agent, api, chiefState, comment, goalDetail, ids, keyResult } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { formatKeyResultValue, hasDigit, OkrBoard, stepFor, steppedTarget } from "./okr-board";

const base = api(`/companies/${ids.company}`);

function routes(): MockRoute[] {
  return [
    { method: "PATCH", path: new RegExp(`${base}/key-results/.*`), body: (sent: unknown) => keyResult(sent as Partial<KeyResult>) },
    { method: "POST", path: `${base}/chief/messages`, body: (sent: unknown) => comment({ body: (sent as { body: string }).body }) },
    { method: "POST", path: `${base}/chief/agree`, body: { stage: "team_pending" } },
    { path: `${base}/agents`, body: { items: [agent({ id: ids.cmo, name: "Mara Quinn" })] } },
  ];
}

/** The drafted goal with a digit-free objective, as the Chief's rule wants it; the fixture's own "Launch video 1" is a flagged title. */
const draft = () => ({ ...chiefState().draftGoal!, title: "Become the channel runners come back to" });

describe("OkrBoard", () => {
  it("names the objective as a draft, lists each key result with its numbers, date and the team as owner, and does not flag a digit-free title", () => {
    mockFetch(routes());
    renderWithProviders(<OkrBoard goal={draft()} agreed={false} companyId={ids.company} />);
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveTextContent("Objective and key results");
    expect(board).toHaveTextContent("draft");
    expect(board).toHaveAttribute("data-agreed", "false");
    expect(screen.getByRole("heading", { name: "Become the channel runners come back to" })).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Key results" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Returning viewers per video");
    expect(rows[0]).toHaveTextContent("0 → 500 by Dec 31, 2026");
    expect(rows[0]).toHaveTextContent("owner: the team you approve");
    expect(rows[1]).toHaveTextContent("0% → 55% by Dec 31, 2026");
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
  });

  it("flags a digit in the objective while the draft is open, and not once agreed", () => {
    mockFetch(routes());
    const goal = goalDetail({ title: "Reach 1,000 subscribers", keyResults: [keyResult()] });
    const { unmount } = renderWithProviders(<OkrBoard goal={goal} agreed={false} companyId={ids.company} />);
    expect(screen.getByTestId("okr-digit-flag")).toHaveTextContent("That reads like a key result. A number belongs below, where someone can own it.");
    unmount();
    renderWithProviders(<OkrBoard goal={goal} agreed companyId={ids.company} />);
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
  });

  it("the stepper patches the right key result by a power-of-ten step down and up, and by five for a percentage", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<OkrBoard goal={draft()} agreed={false} companyId={ids.company} />);
    await userEvent.click(screen.getByRole("button", { name: "Lower the target for Returning viewers per video" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    expect(calls[0]).toMatchObject({ method: "PATCH", url: `${base}/key-results/${ids.keyResult1}`, body: { target: 490 } });

    await userEvent.click(screen.getByRole("button", { name: "Raise the target for Average watch-through" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2));
    expect(calls[1]).toMatchObject({ url: `${base}/key-results/${ids.keyResult2}`, body: { target: 60 } });
  });

  it("Make it smaller sends the exact words to the Chief and does not agree", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<OkrBoard goal={draft()} agreed={false} companyId={ids.company} />);
    await userEvent.click(screen.getByRole("button", { name: "Make it smaller" }));
    await waitFor(() => expect(calls.some((call) => call.url === `${base}/chief/messages`)).toBe(true));
    expect(calls.find((call) => call.url === `${base}/chief/messages`)?.body).toEqual({ body: "Make every target smaller, Chief." });
    expect(calls.some((call) => call.url === `${base}/chief/agree`)).toBe(false);
  });

  it("That's right, Chief agrees the OKR and tells the desk", async () => {
    const calls = mockFetch(routes());
    const onActed = jest.fn();
    renderWithProviders(<OkrBoard goal={draft()} agreed={false} companyId={ids.company} onActed={onActed} />);
    await userEvent.click(screen.getByRole("button", { name: "That's right, Chief" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${base}/chief/agree`)).toBe(true));
    await waitFor(() => expect(onActed).toHaveBeenCalledTimes(1));
    expect(calls.some((call) => call.url === `${base}/chief/messages`)).toBe(false);
  });

  it("once agreed: no stepper, no buttons, no flag, and the owners by name from the company's agents", async () => {
    mockFetch(routes());
    const goal = goalDetail({ title: "Launch 3 videos", keyResults: [keyResult({ owner: { kind: "agent", id: ids.cmo } }), keyResult({ id: ids.keyResult2, metric: "Average watch-through", unit: "%", target: 55 })] });
    renderWithProviders(<OkrBoard goal={goal} agreed companyId={ids.company} />);
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "true");
    expect(board).toHaveTextContent("agreed");
    expect(within(board).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
    const rows = within(screen.getByRole("list", { name: "Key results" })).getAllByRole("listitem");
    await waitFor(() => expect(rows[0]).toHaveTextContent("owner: Mara Quinn"));
    expect(rows[1]).toHaveTextContent("owned");
  });
});

describe("stepper arithmetic", () => {
  it("steps by the power of ten one order below the target, never below one; five for a percentage", () => {
    expect(stepFor(500, "count")).toBe(10);
    expect(stepFor(2000, "count")).toBe(100);
    expect(stepFor(12, "/wk")).toBe(1);
    expect(stepFor(7, "count")).toBe(1);
    expect(stepFor(55, "%")).toBe(5);
  });

  it("keeps the target positive and caps a percentage at 100", () => {
    expect(steppedTarget(500, "count", -1)).toBe(490);
    expect(steppedTarget(500, "count", 1)).toBe(510);
    expect(steppedTarget(1, "count", -1)).toBe(1);
    expect(steppedTarget(98, "%", 1)).toBe(100);
    expect(steppedTarget(100, "%", 1)).toBe(100);
  });

  it("formats a value in its unit", () => {
    expect(formatKeyResultValue(1500, "count")).toBe("1,500");
    expect(formatKeyResultValue(55, "%")).toBe("55%");
    expect(formatKeyResultValue(3, "/wk")).toBe("3/wk");
    expect(formatKeyResultValue(12, "/mo")).toBe("12/mo");
    expect(formatKeyResultValue(1000, "usd")).toBe("$1,000.00");
  });

  it("sees a digit anywhere in a title", () => {
    expect(hasDigit("Become the channel runners come back to")).toBe(false);
    expect(hasDigit("Reach 1,000 subscribers")).toBe(true);
  });
});
