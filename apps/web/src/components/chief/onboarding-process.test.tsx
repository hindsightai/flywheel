import { screen, waitFor, within } from "@testing-library/react";
import type { ChiefState, TaskThread } from "@hindsight-os/shared";
import { activity, api, chiefState, comment, company, harnessList, ids, orgProposalApproval } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OnboardingProcess, PROCESS_STEPS, stepForStage } from "./onboarding-process";

jest.mock("@/lib/run-stream", () => ({ useRunStream: jest.fn(() => ({ events: [], transport: "sse" })) }));

const base = api(`/companies/${ids.company}`);
const chiefSaid = (id: string, body: string) => comment({ id, author: { kind: "agent", id: ids.ceo }, body, createdAt: "2026-10-18T10:00:01.000Z", updatedAt: "2026-10-18T10:00:01.000Z" });
const thread = (): TaskThread => ({ items: [{ type: "activity", activity: activity() }, { type: "comment", comment: chiefSaid("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b01", "Hello. What do you want to do?") }] });

function routes(): MockRoute[] {
  return [
    { path: `${base}/tasks/${ids.task1}/thread`, body: thread() },
    { path: `${base}/agents`, body: { items: [] } },
    { path: api(`/instance/harnesses?companyId=${ids.company}`), body: harnessList() },
  ];
}

const renderProcess = (state: ChiefState) => renderWithProviders(<OnboardingProcess company={company()} state={state} onActed={() => undefined} />, { company: company() });
const stepStates = () => within(screen.getByTestId("process-stepper")).getAllByRole("listitem").map((item) => item.getAttribute("data-state"));
const PLACEHOLDER = /not set|—|placeholder|nobody yet|no key results|no team/i;

describe("stepForStage", () => {
  it("maps every orientation stage onto one of the four steps", () => {
    expect(stepForStage("objective")).toBe("objective");
    expect(stepForStage("details")).toBe("objective");
    expect(stepForStage("okr")).toBe("keyResults");
    expect(stepForStage("team_pending")).toBe("team");
    expect(stepForStage("team")).toBe("team");
    expect(stepForStage("running")).toBe("go");
    expect(stepForStage("complete")).toBe("go");
    expect(PROCESS_STEPS).toEqual(["objective", "keyResults", "team", "go"]);
  });
});

describe("OnboardingProcess", () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null) as unknown as HTMLCanvasElement["getContext"];
  });

  it("at the objective stage: the stepper on step one, the Chief on the stage with her chips, and no board or placeholder under it", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "objective", draftGoal: null }));
    const stepper = screen.getByRole("navigation", { name: "Getting started" });
    expect(stepper).toHaveTextContent("1 of 4");
    expect(within(stepper).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1Objective", "2Key results", "3Team", "4Go"]);
    expect(stepStates()).toEqual(["current", "todo", "todo", "todo"]);
    expect(within(stepper).getByText("Objective").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByTestId("stage")).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Start with" })).toBeInTheDocument();
    expect(screen.queryByTestId("okr-board")).toBeNull();
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(screen.queryByTestId("okr-summary")).toBeNull();
    expect(screen.queryByRole("region", { name: "Your team" })).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("details is still the objective step", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "details", draftGoal: null }));
    expect(stepStates()).toEqual(["current", "todo", "todo", "todo"]);
    expect(screen.queryByTestId("okr-board")).toBeNull();
  });

  it("at okr: step one done, step two current, the draft board under the stage with its controls", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "okr" }));
    expect(screen.getByTestId("process-stepper")).toHaveTextContent("2 of 4");
    expect(stepStates()).toEqual(["done", "current", "todo", "todo"]);
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "false");
    expect(board).not.toHaveAttribute("data-compact");
    expect(within(board).getByRole("button", { name: "That's right, Chief" })).toBeInTheDocument();
    expect(within(board).getByRole("button", { name: "Make it smaller" })).toBeInTheDocument();
    expect(within(board).getByRole("button", { name: "Lower the target for Returning viewers per video" })).toBeInTheDocument();
    expect(screen.getByTestId("stage").compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("team-board")).toBeNull();
  });

  it("at okr with no draft landed yet there is nothing under the stage", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "okr", draftGoal: null }));
    expect(stepStates()).toEqual(["done", "current", "todo", "todo"]);
    expect(screen.queryByTestId("okr-board")).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("at team_pending: the team step is current and the agreed board is read-only and compact — objective and the lines, no owners, no controls", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team_pending" }));
    expect(stepStates()).toEqual(["done", "done", "current", "todo"]);
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "true");
    expect(board).toHaveAttribute("data-compact", "true");
    expect(board).toHaveTextContent("agreed");
    expect(within(board).getByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    expect(within(board).getAllByTestId("okr-key-result")).toHaveLength(2);
    expect(board).toHaveTextContent("0 → 500 by Dec 31, 2026");
    expect(board).not.toHaveTextContent(/owner|owned/);
    expect(within(board).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByTestId("team-board")).toBeNull();
  });

  it("at team: the proposal under the stage with the agreed objective folded into one line above it", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: orgProposalApproval() }));
    expect(screen.getByTestId("process-stepper")).toHaveTextContent("3 of 4");
    expect(stepStates()).toEqual(["done", "done", "current", "todo"]);
    const summary = screen.getByTestId("okr-summary");
    expect(summary).toHaveTextContent("Agreed objective");
    expect(summary).toHaveTextContent("Launch video 1");
    expect(summary).toHaveTextContent("2 key results");
    const board = screen.getByTestId("team-board");
    expect(summary.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(board).getAllByTestId("team-hire")).toHaveLength(4);
    expect(within(board).getAllByTestId("team-hire")[0]).toHaveTextContent("Owns Returning viewers per video");
    expect(within(board).getByRole("button", { name: "Approve the team" })).toBeInTheDocument();
    expect(screen.queryByTestId("okr-board")).toBeNull();
  });

  it("at team with the proposal not yet on the desk there is nothing under the stage", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: null }));
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(screen.queryByTestId("okr-summary")).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("never shows the team strip: there is no team until the process is over", async () => {
    mockFetch([...routes().filter((route) => !route.path.toString().endsWith("/agents")), { path: `${base}/agents`, body: { items: [] } }]);
    renderProcess(chiefState({ stage: "team", proposal: orgProposalApproval() }));
    await waitFor(() => expect(screen.getByTestId("team-board")).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Your team" })).toBeNull();
  });
});
