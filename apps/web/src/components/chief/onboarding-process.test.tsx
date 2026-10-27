import { screen, waitFor, within } from "@testing-library/react";
import type { ChiefState, TaskThread } from "@hindsight-os/shared";
import { accessRequest, activity, api, assumption, chiefState, comment, company, draftTreeRoutes, finding, harnessList, ids, orgProposalApproval, secondTask, taskDetail, toolConnection } from "@/test/fixtures";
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
    { path: `${base}/tasks/${ids.task2}`, body: taskDetail({ ...secondTask(), title: "Cut four videos and read the retention" }) },
    { path: `${base}/agents`, body: { items: [] } },
    { path: `${base}/access-requests`, body: { items: [accessRequest()], browserConnectionId: ids.connection } },
    { path: `${base}/tool-connections`, body: { items: [toolConnection()] } },
    { path: api(`/instance/harnesses?companyId=${ids.company}`), body: harnessList() },
    ...draftTreeRoutes(),
  ];
}

const renderProcess = (state: ChiefState) => renderWithProviders(<OnboardingProcess company={company()} state={state} onActed={() => undefined} />, { company: company() });
const stepStates = () => within(screen.getByTestId("process-stepper")).getAllByRole("listitem").map((item) => item.getAttribute("data-state"));
const PLACEHOLDER = /not set|—|placeholder|nobody yet|no key results|no team/i;

describe("stepForStage", () => {
  it("maps every orientation stage onto one of the five steps", () => {
    expect(stepForStage("objective")).toBe("objective");
    expect(stepForStage("details")).toBe("objective");
    expect(stepForStage("research")).toBe("research");
    expect(stepForStage("okr")).toBe("keyResults");
    expect(stepForStage("team_pending")).toBe("team");
    expect(stepForStage("team")).toBe("team");
    expect(stepForStage("running")).toBe("go");
    expect(stepForStage("complete")).toBe("go");
    expect(PROCESS_STEPS).toEqual(["objective", "research", "keyResults", "team", "go"]);
  });
});

describe("OnboardingProcess", () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null) as unknown as HTMLCanvasElement["getContext"];
  });

  it("at the objective stage: the stepper on step one, the Chief on the stage with her chips, and no card or placeholder under it", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "objective", draftGoal: null, accessRequests: [] }));
    const stepper = screen.getByRole("navigation", { name: "Getting started" });
    expect(stepper).toHaveTextContent("1 of 5");
    expect(within(stepper).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["1Objective", "2Research", "3Key results", "4Team", "5Go"]);
    expect(stepStates()).toEqual(["current", "todo", "todo", "todo", "todo"]);
    expect(within(stepper).getByText("Objective").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByTestId("stage")).toBeInTheDocument();
    expect(await screen.findByRole("group", { name: "Start with" })).toBeInTheDocument();
    expect(screen.queryByTestId("okr-board")).toBeNull();
    expect(screen.queryByTestId("findings-card")).toBeNull();
    expect(screen.queryByTestId("access-card")).toBeNull();
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(screen.queryByTestId("okr-summary")).toBeNull();
    expect(screen.queryByRole("region", { name: "Your team" })).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("details is still the objective step", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "details", draftGoal: null, accessRequests: [] }));
    expect(stepStates()).toEqual(["current", "todo", "todo", "todo", "todo"]);
    expect(screen.queryByTestId("okr-board")).toBeNull();
  });

  it("at research: its own step, and what she has found so far in the conversation with no board yet", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "research", draftGoal: null, accessRequests: [], findings: [finding()], assumptions: [assumption()] }));
    expect(screen.getByTestId("process-stepper")).toHaveTextContent("2 of 5");
    expect(stepStates()).toEqual(["done", "current", "todo", "todo", "todo"]);
    const card = await screen.findByTestId("findings-card");
    expect(card).toHaveTextContent("What I found");
    expect(card).toHaveTextContent("The Partner Programme asks for 1,000 subscribers and 4,000 public watch hours in twelve months.");
    expect(card).toHaveTextContent("Still to prove");
    expect(within(screen.getByTestId("desk")).getByTestId("findings-card")).toBe(card);
    expect(screen.queryByTestId("okr-board")).toBeNull();
  });

  it("at research with nothing found yet there is nothing under the stage", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "research", draftGoal: null, accessRequests: [] }));
    expect(screen.queryByTestId("findings-card")).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  /**
   * Her newest line is about the thing she wants decided, and the desk sits directly under it. The desk used to
   * put its own board last: she wrote "I put four hires on your desk" and three unrelated cards stood between
   * that sentence and the team, so her words read as out of order with everything below them.
   */
  it("the thing to decide comes first on the desk, then the accounts, then what she found", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "okr", accessRequests: [accessRequest()], findings: [finding()], assumptions: [assumption()] }));
    const board = await screen.findByTestId("okr-board");
    const desk = screen.getByTestId("desk");
    const access = screen.getByTestId("access-card");
    const findings = screen.getByTestId("findings-card");
    expect([...desk.children].indexOf(board)).toBe(0);
    expect(board.compareDocumentPosition(access) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(access.compareDocumentPosition(findings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(access).toHaveTextContent("YouTube Studio");
  });

  it("puts the team first at the team step, so her sentence about the hires sits against the hires", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: orgProposalApproval(), accessRequests: [accessRequest()], findings: [finding()], assumptions: [assumption()] }));
    const team = await screen.findByTestId("team-board");
    const findings = screen.getByTestId("findings-card");
    expect(team.compareDocumentPosition(findings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(team.compareDocumentPosition(screen.getByTestId("access-card")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** A step with no decision of its own keeps the accounts first: they are the only thing only the Boss can do. */
  it("at research the accounts still come first", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "research", accessRequests: [accessRequest()], findings: [finding()], assumptions: [assumption()] }));
    const access = await screen.findByTestId("access-card");
    expect([...screen.getByTestId("desk").children].indexOf(access)).toBe(0);
  });

  it("at okr: step three current, the tree in the conversation with its decision badge and its controls", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "okr", accessRequests: [] }));
    expect(screen.getByTestId("process-stepper")).toHaveTextContent("3 of 5");
    expect(stepStates()).toEqual(["done", "done", "current", "todo", "todo"]);
    const board = await screen.findByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "false");
    expect(board).not.toHaveAttribute("data-compact");
    expect(within(board).getByTestId("okr-decision")).toHaveTextContent("clarified");
    expect(within(board).getByRole("button", { name: "That's right, Chief" })).toBeInTheDocument();
    expect(await within(board).findByRole("button", { name: "Lower the target for Returning viewers per video" })).toBeInTheDocument();
    expect(within(board).getAllByTestId("okr-sub-objective")[0]).toHaveTextContent("Earn a place in the Partner Programme");
    expect(screen.getByTestId("stage").compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("team-board")).toBeNull();
  });

  it("at okr with no draft landed yet there is nothing under the stage", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "okr", draftGoal: null, accessRequests: [] }));
    expect(stepStates()).toEqual(["done", "done", "current", "todo", "todo"]);
    expect(screen.queryByTestId("okr-board")).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("at team_pending: the team step is current and the agreed tree is read-only and compact — the road and the numbers, no owners, no controls", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team_pending", accessRequests: [] }));
    expect(stepStates()).toEqual(["done", "done", "done", "current", "todo"]);
    const board = await screen.findByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "true");
    expect(board).toHaveAttribute("data-compact", "true");
    expect(board).toHaveTextContent("agreed");
    expect(within(board).getByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    await waitFor(() => expect(within(board).getAllByTestId("okr-key-result")).toHaveLength(3));
    expect(board).toHaveTextContent("0 → 500 by Dec 31, 2026");
    expect(board).not.toHaveTextContent(/owner|owned/);
    expect(within(board).queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByTestId("team-board")).toBeNull();
  });

  it("at team: the proposal in the conversation with the agreed objective folded into one line above it", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: orgProposalApproval(), accessRequests: [] }));
    expect(screen.getByTestId("process-stepper")).toHaveTextContent("4 of 5");
    expect(stepStates()).toEqual(["done", "done", "done", "current", "todo"]);
    const summary = await screen.findByTestId("okr-summary");
    expect(summary).toHaveTextContent("Agreed objective");
    expect(summary).toHaveTextContent("Launch video 1");
    const board = await screen.findByTestId("team-board");
    expect(summary.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(board).getAllByTestId("team-hire")).toHaveLength(4);
    // The numbers are on the tree's leaves now, so the hire that owns one is named from there.
    await waitFor(() => expect(within(board).getAllByTestId("team-hire")[0]).toHaveTextContent("Owns Returning viewers per video"));
    expect(within(board).getByRole("button", { name: "Approve the team" })).toBeInTheDocument();
    expect(screen.queryByTestId("okr-board")).toBeNull();
  });

  it("at team with the proposal not yet on the desk there is nothing under the stage", () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: null, accessRequests: [] }));
    expect(screen.queryByTestId("team-board")).toBeNull();
    expect(screen.queryByTestId("okr-summary")).toBeNull();
    expect(screen.getByTestId("onboarding-process")).not.toHaveTextContent(PLACEHOLDER);
  });

  it("never shows the team strip: there is no team until the process is over", async () => {
    mockFetch(routes());
    renderProcess(chiefState({ stage: "team", proposal: orgProposalApproval(), accessRequests: [] }));
    await waitFor(() => expect(screen.getByTestId("team-board")).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Your team" })).toBeNull();
  });
});
