import { screen, within } from "@testing-library/react";
import type { MemoryAudit } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { MemoryChecks } from "../../../src/components/audit/memory-checks";

/**
 * Plan Task G1: the system page shows each memory write that nothing reads as a fault. A fault says in plain words
 * what is wrong and what the person can do. A fault the person cannot fix shows as one the server tracks.
 */
const path = api(`/companies/${ids.company}/memory-audit`);
const SKILL = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01";
const ranAt = "2026-11-20T10:00:00.000Z";
const nextAt = "2026-11-27T10:00:00.000Z";

const audit = (over: Partial<NonNullable<MemoryAudit["latest"]>> = {}): MemoryAudit => ({
  latest: { ranAt, faults: [], ...over },
  nextAt,
});
const render = (body: MemoryAudit) => {
  mockFetch([{ path, body }]);
  renderWithProviders(<MemoryChecks />, { company: company() });
};

describe("MemoryChecks", () => {
  it("says when the first check runs, before it has run", async () => {
    render({ latest: null, nextAt });
    expect(await screen.findByText(/The first check runs on Nov 27, 2026/)).toBeInTheDocument();
  });

  it("says in plain words what the check finds", async () => {
    render(audit());
    expect(await screen.findByText("While Hindsight OS updates lessons on its own, it looks once a week for notes on a skill that no lesson has used for 30 days. Each one shows here.")).toBeInTheDocument();
  });

  it("shows one short line and no empty sections when nothing is wrong", async () => {
    render(audit());
    expect(await screen.findByText("Nothing to fix.")).toBeInTheDocument();
    expect(screen.getByText(/Last check: Nov 20, 2026. Next check: Nov 27, 2026./)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "For you to do" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Tracked by the server" })).toBeNull();
  });

  it("asks the person to answer when new lessons wait on a task, with a link to the task", async () => {
    render(
      audit({
        faults: [
          {
            kind: "unused_inputs",
            owner: "person",
            target: { kind: "skill", id: SKILL, name: "writing-scripts" },
            counts: { note: 2, finding: 1, reflection: 0, evidence: 0 },
            oldestAt: "2026-10-10T10:00:00.000Z",
            cause: "waiting_for_answer",
            task: { identifier: "ACME-12", title: "Write the next script" },
            triedAt: null,
          },
        ],
      }),
    );
    const mine = await screen.findByRole("region", { name: "For you to do" });
    expect(within(mine).getByText("writing-scripts")).toBeInTheDocument();
    expect(within(mine).getByText("No lesson used these after 30 days: 2 notes from a person, 1 finding from a reviewer. The oldest is from Oct 10, 2026.")).toBeInTheDocument();
    expect(within(mine).getByText("New lessons from them wait for your answer on “Write the next script”.")).toBeInTheDocument();
    expect(within(mine).getByRole("link", { name: "Answer on ACME-12" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(within(mine).getByRole("link", { name: "writing-scripts" })).toHaveAttribute("href", `/c/acme/skills/studio/${SKILL}`);
  });

  it("shows a fault the person cannot fix as one the server tracks, and asks for nothing", async () => {
    render(
      audit({
        faults: [
          {
            kind: "unused_inputs",
            owner: "system",
            target: { kind: "skill", id: SKILL, name: "writing-scripts" },
            counts: { note: 1, finding: 0, reflection: 0, evidence: 0 },
            oldestAt: "2026-10-10T10:00:00.000Z",
            cause: "not_used",
            task: null,
            triedAt: null,
          },
        ],
      }),
    );
    const tracked = await screen.findByRole("region", { name: "Tracked by the server" });
    expect(within(tracked).getByText("You do not need to act.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "For you to do" })).toBeNull();
    expect(within(tracked).queryByRole("link", { name: /^Answer/ })).toBeNull();
    expect(screen.queryByText("Nothing to fix.")).toBeNull();
    // No label names a table, a tag or an internal id.
    expect(tracked.textContent).not.toMatch(/lesson_inputs|kind:|team:|[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("says why each skill's fault waits", async () => {
    const fault = (cause: "not_used", triedAt: string | null) => ({
      kind: "unused_inputs" as const,
      owner: "system" as const,
      target: { kind: "skill" as const, id: SKILL, name: "writing-scripts" },
      counts: { note: 1, finding: 0, reflection: 0, evidence: 0 },
      oldestAt: "2026-10-10T10:00:00.000Z",
      cause,
      task: null,
      triedAt,
    });
    render(audit({ faults: [fault("not_used", "2026-11-18T10:00:00.000Z"), fault("not_used", null)] }));
    expect(await screen.findByText("Hindsight OS last tried to update the lessons on Nov 18, 2026. No lesson uses these yet.")).toBeInTheDocument();
    expect(screen.getByText("No lesson update has read these yet.")).toBeInTheDocument();
  });
});
