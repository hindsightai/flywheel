import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  AgentSkillList,
  CatalogInstall,
  CatalogList,
  CatalogPreview,
  Skill,
  SkillAgentsPut,
  SkillAudit,
  SkillCommentCreate,
  SkillCommentList,
  SkillDetail,
  SkillFile,
  SkillList,
  SkillPatch,
  SkillPolicy,
  SkillPolicyEvaluation,
  SkillPolicyPut,
  SkillRename,
  SkillSource,
  SkillSourceBranches,
  SkillSourceCreate,
  SkillSourceList,
  SkillSourcePatch,
  SkillTestInputList,
  SkillTestInputWrite,
  SkillTestRun,
  SkillTestRunCreate,
  SkillTestRunList,
  SkillUpdateUnedited,
  SkillVersionCompare,
  SkillWrite,
  Slug,
} from "@hindsightai/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { SkillService } from "../services/skills";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface SkillRouteDeps {
  skills: SkillService;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["Skills"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");
const invalid = errorResponse("The SKILL.md was refused, naming the field");
const conflict = errorResponse("A skill with that name already exists");

const VersionParam = z.object({ companyId: z.uuid(), id: z.uuid(), n: z.coerce.number().int().min(1) });
const CommentParam = z.object({ companyId: z.uuid(), id: z.uuid(), commentId: z.uuid() });
const InputParam = z.object({ companyId: z.uuid(), id: z.uuid(), inputId: z.uuid() });
const TestRunParam = z.object({ companyId: z.uuid(), id: z.uuid(), testRunId: z.uuid() });
const SourceParam = z.object({ companyId: z.uuid(), sourceId: z.uuid() });
const AgentParam = z.object({ companyId: z.uuid(), id: z.uuid() });
const AgentSkillParam = z.object({ companyId: z.uuid(), id: z.uuid(), skillId: z.uuid() });

const r = {
  list: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills", tags, summary: "The organization's skills, or the skills of one team, each with the agents that have it", request: { params: CompanyIdParam, query: z.object({ teamId: z.uuid().optional() }) }, responses: { 200: json("Skills", SkillList), 404: notFound } }),
  create: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills", tags, summary: "Write a skill: its files, one of which is SKILL.md", request: { params: CompanyIdParam, ...body(SkillWrite) }, responses: { 201: json("Skill", SkillDetail), 400: invalid, 404: notFound, 409: conflict } }),
  audit: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/audit", tags, summary: "Who has what: every skill and the agents it is given to", request: { params: CompanyIdParam }, responses: { 200: json("Audit", SkillAudit), 404: notFound } }),
  discover: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/catalog", tags, summary: "What could be installed, from the shipped catalog and every source, marked installed or behind", request: { params: CompanyIdParam }, responses: { 200: json("Catalog", CatalogList), 404: notFound } }),
  preview: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/catalog/{slug}", tags, summary: "A catalog entry's files, to read before installing", request: { params: z.object({ companyId: z.uuid(), slug: Slug }), query: z.object({ sourceId: z.uuid().optional() }) }, responses: { 200: json("Preview", CatalogPreview), 404: notFound } }),
  install: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/install", tags, summary: "Install from the catalog or a source, and give it to agents, in one act", request: { params: CompanyIdParam, ...body(CatalogInstall) }, responses: { 201: json("Skill", SkillDetail), 404: notFound, 409: errorResponse("The policy refuses it, or it is already written here") } }),
  installCatalog: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/install-catalog", tags, summary: "Install everything the product ships", request: { params: CompanyIdParam }, responses: { 200: json("Skills", SkillList), 404: notFound } }),
  updateUnedited: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/update-unedited", tags, summary: "Update every skill with an update that nobody changed here", request: { params: CompanyIdParam }, responses: { 200: json("Updated and skipped", SkillUpdateUnedited), 404: notFound } }),
  forkPrecheck: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/fork-precheck", tags, summary: "Whether a fork under this name would land", request: { params: CompanyIdParam, query: z.object({ slug: Slug }) }, responses: { 200: json("Verdict", z.object({ ok: z.boolean(), reason: z.string().nullable() })), 404: notFound } }),
  policy: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skill-policy", tags, summary: "Which skills an agent may be given", request: { params: CompanyIdParam }, responses: { 200: json("Policy", SkillPolicy), 404: notFound } }),
  putPolicy: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/skill-policy", tags, summary: "Set the policy", request: { params: CompanyIdParam, ...body(SkillPolicyPut) }, responses: { 200: json("Policy", SkillPolicy), 404: notFound } }),
  deletePolicy: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skill-policy", tags, summary: "Back to allowing everything", request: { params: CompanyIdParam }, responses: { 200: json("Policy", SkillPolicy), 404: notFound } }),

  get: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}", tags, summary: "One skill with its files, agents and versions", request: { params: CompanyScopedIdParam }, responses: { 200: json("Skill", SkillDetail), 404: notFound } }),
  write: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/skills/{id}", tags, summary: "A new version of the files", request: { params: CompanyScopedIdParam, ...body(SkillWrite) }, responses: { 200: json("Skill", SkillDetail), 400: invalid, 404: notFound } }),
  patch: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/skills/{id}", tags, summary: "Turn it off or on", request: { params: CompanyScopedIdParam, ...body(SkillPatch) }, responses: { 200: json("Skill", Skill), 404: notFound } }),
  remove: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skills/{id}", tags, summary: "Delete it; every agent that had it loses it", request: { params: CompanyScopedIdParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  rename: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/rename", tags, summary: "Change the name every agent and prompt knows it by", request: { params: CompanyScopedIdParam, ...body(SkillRename) }, responses: { 200: json("Skill", SkillDetail), 404: notFound, 409: conflict } }),
  fork: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/fork", tags, summary: "A copy, written here, under a new name", request: { params: CompanyScopedIdParam, ...body(SkillRename) }, responses: { 201: json("Skill", SkillDetail), 404: notFound, 409: conflict } }),
  reset: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/versions/{n}/reset", tags, summary: "Go back to a version: its files become a new version, authored by the boss", request: { params: VersionParam }, responses: { 200: json("Skill", SkillDetail), 404: notFound, 409: errorResponse("The version is the current version") } }),
  versionCompare: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/versions/{n}/compare", tags, summary: "The SKILL.md of a version against an earlier version, part by part: same, changed, added or removed", request: { params: VersionParam, query: z.object({ against: z.coerce.number().int().min(1) }) }, responses: { 200: json("Parts", SkillVersionCompare), 404: notFound } }),
  versionFiles: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/versions/{n}/files", tags, summary: "The files as they were at a version", request: { params: VersionParam }, responses: { 200: json("Files", z.object({ items: z.array(SkillFile) })), 404: notFound } }),
  installUpdate: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/install-update", tags, summary: "Bring an installed skill up to what upstream has now", request: { params: CompanyScopedIdParam }, responses: { 200: json("Skill", SkillDetail), 404: notFound, 409: errorResponse("Written here; nothing upstream") } }),
  putAgents: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/skills/{id}/agents", tags, summary: "The whole set of agents that have it", request: { params: CompanyScopedIdParam, ...body(SkillAgentsPut) }, responses: { 200: json("Skill", SkillDetail), 404: notFound, 409: errorResponse("The policy refuses it") } }),
  star: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/skills/{id}/star", tags, summary: "Star it", request: { params: CompanyScopedIdParam }, responses: { 200: json("Skill", Skill), 404: notFound } }),
  unstar: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skills/{id}/star", tags, summary: "Unstar it", request: { params: CompanyScopedIdParam }, responses: { 200: json("Skill", Skill), 404: notFound } }),
  comments: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/comments", tags, summary: "What people have said about it", request: { params: CompanyScopedIdParam }, responses: { 200: json("Comments", SkillCommentList), 404: notFound } }),
  comment: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/comments", tags, summary: "Say something about it", request: { params: CompanyScopedIdParam, ...body(SkillCommentCreate) }, responses: { 201: json("Comments", SkillCommentList), 404: notFound } }),
  deleteComment: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skills/{id}/comments/{commentId}", tags, summary: "Delete a comment", request: { params: CommentParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  evaluate: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/policy", tags, summary: "Whether the policy lets this skill be given to an agent", request: { params: CompanyScopedIdParam }, responses: { 200: json("Verdict", SkillPolicyEvaluation), 404: notFound } }),

  testInputs: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/test-inputs", tags, summary: "Saved inputs for trying the skill", request: { params: CompanyScopedIdParam }, responses: { 200: json("Inputs", SkillTestInputList), 404: notFound } }),
  createTestInput: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/test-inputs", tags, summary: "Save an input", request: { params: CompanyScopedIdParam, ...body(SkillTestInputWrite) }, responses: { 201: json("Inputs", SkillTestInputList), 404: notFound } }),
  patchTestInput: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/skills/{id}/test-inputs/{inputId}", tags, summary: "Change an input", request: { params: InputParam, ...body(SkillTestInputWrite) }, responses: { 200: json("Inputs", SkillTestInputList), 404: notFound } }),
  deleteTestInput: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skills/{id}/test-inputs/{inputId}", tags, summary: "Delete an input", request: { params: InputParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  testRuns: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/test-runs", tags, summary: "Every try, newest first", request: { params: CompanyScopedIdParam }, responses: { 200: json("Runs", SkillTestRunList), 404: notFound } }),
  createTestRun: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/test-runs", tags, summary: "Try the skill: a real task on the agent, through the real executor", request: { params: CompanyScopedIdParam, ...body(SkillTestRunCreate) }, responses: { 201: json("Run", SkillTestRun), 404: notFound } }),
  getTestRun: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skills/{id}/test-runs/{testRunId}", tags, summary: "One try, settled against its run", request: { params: TestRunParam }, responses: { 200: json("Run", SkillTestRun), 404: notFound } }),
  cancelTestRun: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skills/{id}/test-runs/{testRunId}/cancel", tags, summary: "Stop a try", request: { params: TestRunParam }, responses: { 200: json("Run", SkillTestRun), 404: notFound } }),
  deleteTestRun: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skills/{id}/test-runs/{testRunId}", tags, summary: "Delete a try and the task it ran on", request: { params: TestRunParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),

  sources: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skill-sources", tags, summary: "The git repositories skills are pulled from; the credential is named, never shown", request: { params: CompanyIdParam }, responses: { 200: json("Sources", SkillSourceList), 404: notFound } }),
  createSource: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skill-sources", tags, summary: "Add a repository, naming its credential by vault key", request: { params: CompanyIdParam, ...body(SkillSourceCreate) }, responses: { 201: json("Source", SkillSource), 400: errorResponse("Not an https:// or ssh:// remote"), 404: notFound } }),
  patchSource: createRoute({ method: "patch", path: "/api/v1/companies/{companyId}/skill-sources/{sourceId}", tags, summary: "Change a source", request: { params: SourceParam, ...body(SkillSourcePatch) }, responses: { 200: json("Source", SkillSource), 404: notFound } }),
  deleteSource: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/skill-sources/{sourceId}", tags, summary: "Remove a source and its checkout; installed skills stay", request: { params: SourceParam }, responses: { 204: { description: "Gone" }, 404: notFound } }),
  refreshSource: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/skill-sources/{sourceId}/refresh", tags, summary: "Clone or fetch, and record how it went", request: { params: SourceParam }, responses: { 200: json("Source", SkillSource), 404: notFound } }),
  sourceBranches: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/skill-sources/{sourceId}/branches", tags, summary: "The remote's branches, without cloning", request: { params: SourceParam }, responses: { 200: json("Branches", SkillSourceBranches), 404: notFound } }),

  agentSkills: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/agents/{id}/skills", tags, summary: "The skills this agent has, and the skills they need", request: { params: AgentParam }, responses: { 200: json("Skills", AgentSkillList), 404: notFound } }),
  giveAgentSkill: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/agents/{id}/skills/{skillId}", tags, summary: "Give this agent one skill", request: { params: AgentSkillParam }, responses: { 200: json("Skills", AgentSkillList), 404: notFound, 409: errorResponse("The policy refuses it") } }),
  takeAgentSkill: createRoute({ method: "delete", path: "/api/v1/companies/{companyId}/agents/{id}/skills/{skillId}", tags, summary: "Take one skill away from this agent", request: { params: AgentSkillParam }, responses: { 200: json("Skills", AgentSkillList), 404: notFound } }),
};

export function skillRoutes(deps: SkillRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const { skills } = deps;
  /** The reader, for the `starred` flag. An agent key reads with no star of its own. */
  const reader = async (c: Parameters<PrincipalResolver>[0]): Promise<string | null> => {
    const p = await deps.principal(c);
    return p.kind === "user" ? p.user.id : null;
  };

  app.openapi(r.list, async (c) => c.json({ items: await skills.list(c.req.valid("param").companyId, await reader(c), { teamId: c.req.valid("query").teamId }) }, 200));
  app.openapi(r.create, async (c) => c.json(await skills.create(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(r.audit, async (c) => c.json({ items: await skills.audit(c.req.valid("param").companyId) }, 200));
  app.openapi(r.discover, async (c) => c.json({ items: await skills.discover(c.req.valid("param").companyId) }, 200));
  app.openapi(r.preview, async (c) => {
    const { companyId, slug } = c.req.valid("param");
    return c.json(await skills.preview(companyId, slug, c.req.valid("query").sourceId ?? null), 200);
  });
  app.openapi(r.install, async (c) => {
    const { slug, sourceId, agentIds } = c.req.valid("json");
    return c.json(await skills.install(c.req.valid("param").companyId, slug, sourceId, agentIds, await deps.currentActor(c)), 201);
  });
  app.openapi(r.installCatalog, async (c) => c.json({ items: await skills.installCatalog(c.req.valid("param").companyId, await deps.currentActor(c)) }, 200));
  app.openapi(r.updateUnedited, async (c) => c.json(await skills.updateUnedited(c.req.valid("param").companyId, await deps.currentActor(c)), 200));
  app.openapi(r.forkPrecheck, async (c) => c.json(await skills.forkPrecheck(c.req.valid("param").companyId, c.req.valid("query").slug), 200));
  app.openapi(r.policy, async (c) => c.json(await skills.policy(c.req.valid("param").companyId), 200));
  app.openapi(r.putPolicy, async (c) => c.json(await skills.putPolicy(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(r.deletePolicy, async (c) => c.json(await skills.deletePolicy(c.req.valid("param").companyId), 200));

  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.get(companyId, id, await reader(c)), 200);
  });
  app.openapi(r.write, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.write(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.patch(companyId, id, c.req.valid("json"), await reader(c)), 200);
  });
  app.openapi(r.remove, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await skills.remove(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(r.rename, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.rename(companyId, id, c.req.valid("json").slug, await deps.currentActor(c)), 200);
  });
  app.openapi(r.fork, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.fork(companyId, id, c.req.valid("json").slug, await deps.currentActor(c)), 201);
  });
  app.openapi(r.versionCompare, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json(await skills.compare(companyId, id, n, c.req.valid("query").against), 200);
  });
  app.openapi(r.reset, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json(await skills.reset(companyId, id, n, await deps.currentActor(c)), 200);
  });
  app.openapi(r.versionFiles, async (c) => {
    const { companyId, id, n } = c.req.valid("param");
    return c.json({ items: await skills.filesAt(companyId, id, n) }, 200);
  });
  app.openapi(r.installUpdate, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.installUpdate(companyId, id, await deps.currentActor(c)), 200);
  });
  app.openapi(r.putAgents, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.putAgents(companyId, id, c.req.valid("json").agentIds, await reader(c)), 200);
  });
  app.openapi(r.star, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.star(companyId, id, (await requireUser(deps.principal, c)).id, true), 200);
  });
  app.openapi(r.unstar, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.star(companyId, id, (await requireUser(deps.principal, c)).id, false), 200);
  });
  app.openapi(r.comments, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await skills.comments(companyId, id) }, 200);
  });
  app.openapi(r.comment, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await skills.comment(companyId, id, c.req.valid("json").body, await deps.currentActor(c)) }, 201);
  });
  app.openapi(r.deleteComment, async (c) => {
    const { companyId, id, commentId } = c.req.valid("param");
    await skills.deleteComment(companyId, id, commentId);
    return c.body(null, 204);
  });
  app.openapi(r.evaluate, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.evaluatePolicy(companyId, id), 200);
  });

  app.openapi(r.testInputs, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await skills.testInputs(companyId, id) }, 200);
  });
  app.openapi(r.createTestInput, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await skills.createTestInput(companyId, id, c.req.valid("json")) }, 201);
  });
  app.openapi(r.patchTestInput, async (c) => {
    const { companyId, id, inputId } = c.req.valid("param");
    return c.json({ items: await skills.patchTestInput(companyId, id, inputId, c.req.valid("json")) }, 200);
  });
  app.openapi(r.deleteTestInput, async (c) => {
    const { companyId, id, inputId } = c.req.valid("param");
    await skills.deleteTestInput(companyId, id, inputId);
    return c.body(null, 204);
  });
  app.openapi(r.testRuns, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await skills.testRuns(companyId, id) }, 200);
  });
  app.openapi(r.createTestRun, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const { inputId, agentId } = c.req.valid("json");
    return c.json(await skills.createTestRun(companyId, id, inputId, agentId, await deps.currentActor(c)), 201);
  });
  app.openapi(r.getTestRun, async (c) => {
    const { companyId, id, testRunId } = c.req.valid("param");
    return c.json(await skills.getTestRun(companyId, id, testRunId), 200);
  });
  app.openapi(r.cancelTestRun, async (c) => {
    const { companyId, id, testRunId } = c.req.valid("param");
    return c.json(await skills.cancelTestRun(companyId, id, testRunId, await deps.currentActor(c)), 200);
  });
  app.openapi(r.deleteTestRun, async (c) => {
    const { companyId, id, testRunId } = c.req.valid("param");
    await skills.deleteTestRun(companyId, id, testRunId, await deps.currentActor(c));
    return c.body(null, 204);
  });

  app.openapi(r.sources, async (c) => c.json({ items: await skills.sources(c.req.valid("param").companyId) }, 200));
  app.openapi(r.createSource, async (c) => c.json(await skills.createSource(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(r.patchSource, async (c) => {
    const { companyId, sourceId } = c.req.valid("param");
    return c.json(await skills.patchSource(companyId, sourceId, c.req.valid("json")), 200);
  });
  app.openapi(r.deleteSource, async (c) => {
    const { companyId, sourceId } = c.req.valid("param");
    await skills.removeSource(companyId, sourceId);
    return c.body(null, 204);
  });
  app.openapi(r.refreshSource, async (c) => {
    const { companyId, sourceId } = c.req.valid("param");
    return c.json(await skills.refreshSource(companyId, sourceId), 200);
  });
  app.openapi(r.sourceBranches, async (c) => {
    const { companyId, sourceId } = c.req.valid("param");
    return c.json({ items: await skills.sourceBranches(companyId, sourceId) }, 200);
  });
  app.openapi(r.agentSkills, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await skills.forAgentList(companyId, id, await reader(c)), 200);
  });
  app.openapi(r.giveAgentSkill, async (c) => {
    const { companyId, id, skillId } = c.req.valid("param");
    return c.json(await skills.giveToAgent(companyId, id, skillId, await reader(c)), 200);
  });
  app.openapi(r.takeAgentSkill, async (c) => {
    const { companyId, id, skillId } = c.req.valid("param");
    return c.json(await skills.takeFromAgent(companyId, id, skillId, await reader(c)), 200);
  });
  return app;
}
