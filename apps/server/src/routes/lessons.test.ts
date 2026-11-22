import type { LessonBoard } from "@hindsight-os/shared";
import { asAgent, createCompany, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Plan Task B1: the lesson routes of a skill and of an agent. Any person of the organization reads them. An edit, a
 * removal and a revert need `skills:write`, so a viewer gets 403. An agent key changes nothing.
 */
let ctx: TestContext;
let companyId: string;
let skillId: string;
let agentId: string;
let agentToken: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "lessonsroutes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a-thing\ndescription: x\n---\n\n# Body\n" }] });
  skillId = ((await res.json()) as { id: string }).id;
  const agent = (await hireAgent(ctx, companyId, { name: "Writer" })) as { id: string; apiKey: { token: string } };
  agentId = agent.id;
  agentToken = agent.apiKey.token;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => ctx.close());

const base = (owner: "skills" | "agents", id: string, company = companyId) => `/api/v1/companies/${company}/${owner}/${id}/lessons`;
const asViewer = () => vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("viewer");

/** Two versions of the lessons: version 1 with one lesson, version 2 with two. */
async function twoVersions(target: { skillId: string } | { agentId: string }) {
  const first = await ctx.services.lessons.propose(companyId, target, [{ text: "Lesson A", authority: "agent" }], "inputs");
  await ctx.services.lessons.activate(companyId, first.setId);
  const second = await ctx.services.lessons.propose(companyId, target, [{ text: "Lesson A", authority: "agent" }, { text: "Lesson B", authority: "self" }], "more inputs");
  await ctx.services.lessons.activate(companyId, second.setId);
}

async function board(owner: "skills" | "agents", id: string): Promise<LessonBoard> {
  const res = await ctx.request("GET", base(owner, id));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as LessonBoard;
}

for (const owner of ["skills", "agents"] as const) {
  const idOf = () => (owner === "skills" ? skillId : agentId);
  const target = () => (owner === "skills" ? { skillId } : { agentId });

  describe(`the lessons of ${owner}`, () => {
    it("GET gives the active version and every version, newest first", async () => {
      await twoVersions(target());
      const read = await board(owner, idOf());
      expect(read.active?.items.map((lesson) => lesson.text)).toEqual(["Lesson A", "Lesson B"]);
      expect(read.versions.map((version) => [version.versionNumber, version.status, version.lessonCount])).toEqual([
        [2, "active", 2],
        [1, "inactive", 1],
      ]);
    });

    it("PATCH changes one lesson and makes a new version", async () => {
      await twoVersions(target());
      const lesson = (await board(owner, idOf())).active!.items[1]!;
      const res = await ctx.request("PATCH", `${base(owner, idOf())}/${lesson.id}`, { text: "Lesson B, changed" });
      expect(res.status, await res.clone().text()).toBe(200);
      const read = (await res.json()) as LessonBoard;
      expect(read.active).toMatchObject({ versionNumber: 3 });
      expect(read.active!.items.map((item) => item.text)).toEqual(["Lesson A", "Lesson B, changed"]);
      expect(read.versions[0]?.byPerson?.id).toBe(ctx.operator.id);
    });

    it("PATCH refuses an empty text", async () => {
      await twoVersions(target());
      const lesson = (await board(owner, idOf())).active!.items[0]!;
      expect((await ctx.request("PATCH", `${base(owner, idOf())}/${lesson.id}`, { text: "  " })).status).toBe(400);
    });

    it("DELETE removes one lesson and makes a new version", async () => {
      await twoVersions(target());
      const lesson = (await board(owner, idOf())).active!.items[0]!;
      const res = await ctx.request("DELETE", `${base(owner, idOf())}/${lesson.id}`);
      expect(res.status, await res.clone().text()).toBe(200);
      expect(((await res.json()) as LessonBoard).active!.items.map((item) => item.text)).toEqual(["Lesson B"]);
    });

    it("POST revert goes back one version, or to the version named", async () => {
      await twoVersions(target());
      const back = await ctx.request("POST", `${base(owner, idOf())}/revert`);
      expect(back.status, await back.clone().text()).toBe(200);
      const read = (await back.json()) as LessonBoard;
      // The revert is version 3, a copy of version 1, and it names the person who went back.
      expect(read.active).toMatchObject({ versionNumber: 3 });
      expect(read.active!.items.map((item) => item.text)).toEqual(["Lesson A"]);
      expect(read.versions[0]).toMatchObject({ revertedTo: 1, byPerson: { id: ctx.operator.id } });
      const named = await ctx.request("POST", `${base(owner, idOf())}/revert`, { versionNumber: 2 });
      expect(((await named.json()) as LessonBoard).active).toMatchObject({ versionNumber: 4 });
      expect((await ctx.request("POST", `${base(owner, idOf())}/revert`, { versionNumber: 4 })).status).toBe(409);
    });

    it("GET a version gives the lessons a revert brings back", async () => {
      await twoVersions(target());
      const res = await ctx.request("GET", `${base(owner, idOf())}/versions/2`);
      expect(res.status, await res.clone().text()).toBe(200);
      expect(((await res.json()) as { items: { text: string; removedBy: unknown }[] }).items).toEqual([expect.objectContaining({ text: "Lesson A", removedBy: null }), expect.objectContaining({ text: "Lesson B", removedBy: null })]);
      expect((await ctx.request("GET", `${base(owner, idOf())}/versions/9`)).status).toBe(404);
    });

    it("a viewer reads the lessons and changes nothing", async () => {
      await twoVersions(target());
      const lesson = (await board(owner, idOf())).active!.items[0]!;
      asViewer();
      expect((await ctx.request("GET", base(owner, idOf()))).status).toBe(200);
      const edit = await ctx.request("PATCH", `${base(owner, idOf())}/${lesson.id}`, { text: "changed" });
      expect(edit.status).toBe(403);
      expect(((await edit.json()) as { error: { code: string } }).error.code).toBe("missing_capability");
      expect((await ctx.request("DELETE", `${base(owner, idOf())}/${lesson.id}`)).status).toBe(403);
      expect((await ctx.request("POST", `${base(owner, idOf())}/revert`)).status).toBe(403);
      vi.restoreAllMocks();
      expect((await board(owner, idOf())).active).toMatchObject({ versionNumber: 2 });
    });

    it("an agent key changes nothing", async () => {
      await twoVersions(target());
      const lesson = (await board(owner, idOf())).active!.items[0]!;
      const edit = await ctx.request("PATCH", `${base(owner, idOf())}/${lesson.id}`, { text: "changed" }, asAgent(agentToken));
      expect([401, 403]).toContain(edit.status);
      const revert = await ctx.request("POST", `${base(owner, idOf())}/revert`, undefined, asAgent(agentToken));
      expect([401, 403]).toContain(revert.status);
      expect((await board(owner, idOf())).active).toMatchObject({ versionNumber: 2 });
    });

    it("is not found for an unknown target, another organization or an unknown lesson", async () => {
      await twoVersions(target());
      expect((await ctx.request("GET", base(owner, UNKNOWN_ID))).status).toBe(404);
      const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
      expect((await ctx.request("GET", base(owner, idOf(), other))).status).toBe(404);
      expect((await ctx.request("PATCH", `${base(owner, idOf())}/${UNKNOWN_ID}`, { text: "changed" })).status).toBe(404);
    });
  });
}
