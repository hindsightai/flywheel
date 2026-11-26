import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LessonBoard } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SkillLessons } from "../../../src/components/skills/skill-lessons";

/**
 * Plan Task B3: the lessons of a skill. The lesson texts are placeholders. They teach no work, so no agent can copy
 * one into a skill.
 */
const SKILL = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01";
const LESSON = { one: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b01", two: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02" };
const SET = { v1: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c01", v2: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c02" };
const INPUT = { note: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d01", finding: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d02", run: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8d03" };
const RUN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8e01";
const at = "2026-11-20T10:00:00.000Z";
const WP = { one: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01", two: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02" };
const CHECK = { one: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", two: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02" };
const base = api(`/companies/${ids.company}/skills/${SKILL}/lessons`);

const board = (): LessonBoard => ({
  active: {
    setId: SET.v2,
    versionNumber: 2,
    items: [
      {
        id: LESSON.one,
        key: LESSON.one,
        text: "Lesson one",
        authority: "person",
        position: 0,
        timesRepeated: 2,
        timesMissed: 0,
        read: true,
        sources: [
          { id: INPUT.note, kind: "note", authority: "person", text: "The words of the person", createdAt: at, link: { kind: "task", identifier: "ACME-12" } },
          { id: INPUT.finding, kind: "finding", authority: "agent", text: "A finding of a reviewer", createdAt: at, link: null },
          { id: INPUT.run, kind: "reflection", authority: "self", text: "What the agent saw", createdAt: at, link: { kind: "run", agentId: ids.writer, runId: RUN } },
        ],
      },
      { id: LESSON.two, key: LESSON.two, text: "Lesson two", authority: "self", position: 1, timesRepeated: 0, timesMissed: 1, sources: [], read: false },
    ],
  },
  versions: [
    { setId: SET.v2, versionNumber: 2, status: "active", reason: null, byPerson: { id: ids.operator, name: "Local Operator" }, lessonCount: 2, revertedTo: null, replacedBy: null, createdAt: at },
    { setId: SET.v1, versionNumber: 1, status: "inactive", reason: "Three new inputs", byPerson: null, lessonCount: 1, revertedTo: null, replacedBy: null, createdAt: at },
  ],
});

const withRole = (role: "owner" | "viewer"): MockRoute => ({ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role }] } });

const render = (role: "owner" | "viewer" = "owner", body: LessonBoard = board()) => {
  const calls = mockFetch([
    withRole(role),
    { path: base, body },
    { method: "PATCH", path: `${base}/${LESSON.one}`, body: board() },
    { method: "DELETE", path: `${base}/${LESSON.two}`, status: 200, body: board() },
    { method: "POST", path: `${base}/revert`, status: 200, body: board() },
    {
      path: `${base}/${LESSON.one}/work`,
      body: {
        since: at,
        workProducts: [
          { id: WP.two, title: "The second piece", startedAt: "2026-11-22T10:00:00.000Z" },
          { id: WP.one, title: "The first piece", startedAt: "2026-11-21T10:00:00.000Z" },
        ],
        moreWorkProducts: 3,
        checks: [
          { id: CHECK.two, passed: true, note: null, createdAt: "2026-11-22T12:00:00.000Z", workProduct: { id: WP.two, title: "The second piece" }, reviewer: { id: ids.writer, name: "Reviewer One" } },
          { id: CHECK.one, passed: false, note: "It did not do it.", createdAt: "2026-11-21T12:00:00.000Z", workProduct: { id: WP.one, title: "The first piece" }, reviewer: null },
        ],
        moreChecks: 0,
      },
    },
    { path: `${base}/${LESSON.two}/work`, body: { since: at, workProducts: [], moreWorkProducts: 0, checks: [], moreChecks: 0 } },
    { path: `${base}/versions/1`, body: { versionNumber: 1, items: [{ key: LESSON.one, text: "Lesson one", removedBy: null }, { key: LESSON.two, text: "Lesson gone", removedBy: { id: ids.operator, name: "Local Operator" } }] } },
  ]);
  renderWithProviders(<SkillLessons owner="skills" id={SKILL} name="doing-a-thing" />, { company: company() });
  return calls;
};

const rowOf = async (text: string) => (await screen.findByText(text)).closest("li")!;

describe("SkillLessons", () => {
  it("shows each lesson with its authority and the count of its sources", async () => {
    render();
    const one = await rowOf("Lesson one");
    expect(within(one).getByText("From a person")).toBeInTheDocument();
    expect(within(one).getByText("3 sources")).toBeInTheDocument();
    expect(within(one).getByRole("button", { name: "Show the sources, the work and the reviews of the lesson: Lesson one" })).toHaveTextContent("Sources, work and reviews");
    expect(within(one).getByText("Said again 2 times")).toBeInTheDocument();
    const two = await rowOf("Lesson two");
    expect(within(two).getByText("From the agent's own run")).toBeInTheDocument();
    expect(within(two).getByText("No sources")).toBeInTheDocument();
    expect(within(two).getByText("Missed in 1 review")).toBeInTheDocument();
    expect(screen.getByText("Version 2")).toBeInTheDocument();
  });

  it("opens the sources: the person's words, the finding and the evidence, each with its link", async () => {
    render();
    const one = await rowOf("Lesson one");
    const toggle = within(one).getByRole("button", { name: "Show the sources, the work and the reviews of the lesson: Lesson one" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(one).queryByTestId("lesson-source")).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const sources = within(one).getAllByTestId("lesson-source");
    expect(sources).toHaveLength(3);
    expect(within(sources[0]!).getByText("A person said")).toBeInTheDocument();
    expect(within(sources[0]!).getByText("“The words of the person”")).toBeInTheDocument();
    expect(within(sources[0]!).getByRole("link", { name: "Open ACME-12" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(within(sources[1]!).getByText("A reviewer found")).toBeInTheDocument();
    expect(within(sources[1]!).queryByRole("link")).toBeNull();
    expect(within(sources[2]!).getByRole("link", { name: "Open the run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${RUN}`);
  });

  /** Plan Task G3: the demo of spec §10. A lesson shows the work it changed and the review checks it passed or missed. */
  it("shows the work made while the lesson was in use and what each review said, each with a link to the work", async () => {
    render();
    const one = await rowOf("Lesson one");
    await userEvent.click(within(one).getByRole("button", { name: "Show the sources, the work and the reviews of the lesson: Lesson one" }));
    const made = await within(one).findByTestId("lesson-work");
    expect(within(made).getByText("Work made while this lesson was in use")).toBeInTheDocument();
    expect(within(made).getByRole("link", { name: "The second piece" })).toHaveAttribute("href", `/c/acme/work/${WP.two}`);
    expect(within(made).getByRole("link", { name: "The first piece" })).toHaveAttribute("href", `/c/acme/work/${WP.one}`);
    expect(within(made).getByText("3 more are not shown.")).toBeInTheDocument();
    const checks = within(one).getAllByTestId("lesson-check");
    expect(checks).toHaveLength(2);
    expect(within(checks[0]!).getByText("Followed")).toBeInTheDocument();
    expect(within(checks[0]!).getByRole("link", { name: "The second piece" })).toHaveAttribute("href", `/c/acme/work/${WP.two}`);
    expect(within(checks[0]!).getByText(/Reviewer One/)).toBeInTheDocument();
    expect(within(checks[1]!).getByText("Missed")).toBeInTheDocument();
    expect(within(checks[1]!).getByText("It did not do it.")).toBeInTheDocument();
    // No label names an internal id or the word "set".
    expect(one.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|lesson set|authority/i);
  });

  it("opens a lesson with no sources, and says when no work and no review used it yet", async () => {
    render();
    const two = await rowOf("Lesson two");
    await userEvent.click(within(two).getByRole("button", { name: "Show the sources, the work and the reviews of the lesson: Lesson two" }));
    expect(await within(two).findByText("No work with this skill has started while this lesson was in use.")).toBeInTheDocument();
    expect(within(two).getByText("No source of this lesson is on record.")).toBeInTheDocument();
    expect(within(two).getByText("No review has checked this lesson yet.")).toBeInTheDocument();
  });

  it("edits a lesson and sends the new text", async () => {
    const calls = render();
    const one = await rowOf("Lesson one");
    await userEvent.click(await within(one).findByRole("button", { name: "Edit the lesson: Lesson one" }));
    const field = within(one).getByLabelText("Lesson");
    await userEvent.clear(field);
    await userEvent.type(field, "Lesson one, changed");
    await userEvent.click(within(one).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ text: "Lesson one, changed" }));
  });

  it("removes a lesson, and goes back to an earlier version", async () => {
    const calls = render();
    const two = await rowOf("Lesson two");
    await userEvent.click(await within(two).findByRole("button", { name: "Remove the lesson: Lesson two" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith(`/lessons/${LESSON.two}`))).toBe(true));

    await userEvent.click(screen.getByRole("button", { name: "2 versions" }));
    const v1 = screen.getByTestId("lesson-version-1");
    expect(within(v1).getByText("Three new inputs")).toBeInTheDocument();
    expect(within(screen.getByTestId("lesson-version-2")).getByText("Local Operator changed it")).toBeInTheDocument();
    // The version in use has no button to go back to it.
    expect(within(screen.getByTestId("lesson-version-2")).queryByRole("button")).toBeNull();
    await userEvent.click(within(v1).getByRole("button", { name: "Go back to version 1" }));
    // The person sees what comes back before the revert happens.
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText("Lesson one")).toBeInTheDocument();
    expect(within(dialog).getByText("Lesson gone")).toBeInTheDocument();
    expect(within(dialog).getByText("Local Operator removed it")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Use version 1" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ versionNumber: 1 }));
  });

  it("says which version replaced a version, and which version a revert copied", async () => {
    render("owner", {
      ...board(),
      versions: [
        { setId: SET.v2, versionNumber: 3, status: "active", reason: null, byPerson: { id: ids.operator, name: "Local Operator" }, lessonCount: 1, revertedTo: 1, replacedBy: null, createdAt: at },
        { setId: SET.v1, versionNumber: 2, status: "reverted", reason: "Three new inputs", byPerson: null, lessonCount: 1, revertedTo: null, replacedBy: 3, createdAt: at },
      ],
    });
    await userEvent.click(await screen.findByRole("button", { name: "2 versions" }));
    expect(within(screen.getByTestId("lesson-version-2")).getByText("Replaced by version 3")).toBeInTheDocument();
    expect(within(screen.getByTestId("lesson-version-3")).getByText("Local Operator went back to version 1")).toBeInTheDocument();
  });

  it("gives a person with no skills:write no Edit, no Remove and no Go back", async () => {
    const calls = render("viewer");
    const one = await rowOf("Lesson one");
    // The role comes from /me. Wait for it, so the test does not pass before the role is known.
    await waitFor(() => expect(calls.some((call) => call.url === api("/me"))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The sources still open for a reader.
    await userEvent.click(within(one).getByRole("button", { name: "Show the sources, the work and the reviews of the lesson: Lesson one" }));
    expect(within(one).getAllByTestId("lesson-source")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^Edit the lesson/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove the lesson/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "2 versions" }));
    expect(screen.queryByRole("button", { name: /^Go back to version/ })).toBeNull();
  });

  /** Review of Part F: a run reads the lessons until its cap is full. Each lesson says if a run reads it. */
  it("says which lessons a run reads, and which do not fit", async () => {
    render();
    expect(await screen.findByText("Each agent with this skill reads these lessons under the skill on every run, in order, until the space for lessons is full.")).toBeInTheDocument();
    const one = await rowOf("Lesson one");
    expect(within(one).queryByText(/do not read this lesson/)).toBeNull();
    const two = await rowOf("Lesson two");
    expect(within(two).getByText("Agents do not read this lesson. The lessons before it fill the space for lessons.")).toBeInTheDocument();
  });

  it("says that an agent reads its own lessons the most repeated first, and which do not fit", async () => {
    const agentBase = api(`/companies/${ids.company}/agents/${ids.writer}/lessons`);
    mockFetch([withRole("owner"), { path: agentBase, body: board() }]);
    renderWithProviders(<SkillLessons owner="agents" id={ids.writer} name="Writer" />, { company: company() });
    expect(await screen.findByText("Writer reads these lessons on every run, the most repeated first, until 2,000 characters are full. The lessons of each skill of Writer reach it with the skill.")).toBeInTheDocument();
    expect(within(await rowOf("Lesson two")).getByText("Writer does not read this lesson. The most repeated lessons fill the 2,000 characters first.")).toBeInTheDocument();
  });

  it("says what a lesson is when there is none", async () => {
    render("owner", { active: null, versions: [] });
    expect(await screen.findByText("No lessons yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /versions?$/ })).toBeNull();
  });
});
