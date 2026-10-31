import { businessFunction, functionIds, oneOfEach, team, teamIds } from "@/components/teams/test-fixtures";
import { splitByTeam, waitingOnPerson } from "./team-work";

/** One count of what waits on the person. The rail, the team tile and the board read it. */
describe("waitingOnPerson", () => {
  const { cases, groups } = oneOfEach();
  const queue = { groups };

  it("counts a held deliverable and a question as 2, and leaves out the sent-back deliverable", () => {
    expect(waitingOnPerson(queue, { kind: "organization" }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.video }).count).toBe(2);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.shorts }).count).toBe(2);
  });

  it("names the work items that wait: the held one, and the one whose task asks a question", () => {
    const [held, asked, sentBack] = cases;
    const waiting = waitingOnPerson(queue, { kind: "organization" }).caseIds;
    expect(waiting.has(held!.id)).toBe(true);
    expect(waiting.has(asked!.id)).toBe(true);
    expect(waiting.has(sentBack!.id)).toBe(false);
  });

  it("counts nothing for a team or a function the queue does not name", () => {
    expect(waitingOnPerson(queue, { kind: "team", teamId: teamIds.marketing }).count).toBe(0);
    expect(waitingOnPerson(queue, { kind: "function", functionId: functionIds.invoices }).count).toBe(0);
    expect(waitingOnPerson(undefined, { kind: "organization" }).count).toBe(0);
  });

  it("gives the team tile the same count", () => {
    const [work] = splitByTeam({ teams: [team()], functions: [businessFunction()], cases, queue, now: Date.parse("2026-10-30T09:00:00.000Z") });
    expect(work?.waitingCount).toBe(2);
  });
});
