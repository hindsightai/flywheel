import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, newId, repositories, tasks, toolApplications, toolConnections } from "@hindsight-os/db";
import { prepareClone, type RepositoryRef } from "../../src/services/code-workspaces";
import { aWorkProduct, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType } from "./fixtures";
import type { TestContext } from "./harness";

const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid" };

/** The test's own git. The machine's config cannot reach it. */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...identity }, stdio: ["ignore", "pipe", "pipe"] });
}

/** A commit in a clone, as an agent's shell makes it. */
export function commitIn(repo: string, file: string, text = "agent\n"): string {
  writeFileSync(join(repo, file), text);
  git(repo, "add", file);
  git(repo, "commit", "-q", "-m", `agent adds ${file}`);
  return git(repo, "rev-parse", "HEAD").trim();
}

/**
 * A repository row, a GitHub App that reaches it, and a real bare repository on this disk as its remote.
 *
 * `remove` deletes the temporary directory. The row goes with the test's reset.
 */
export async function aCodeRepository(ctx: TestContext, companyId: string, agentId: string) {
  const root = mkdtempSync(join(tmpdir(), "hos-code-"));
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  const seed = join(root, "seed");
  git(root, "clone", "-q", remote, seed);
  git(seed, "checkout", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "site\n");
  git(seed, "add", "README.md");
  git(seed, "commit", "-q", "-m", "first");
  git(seed, "push", "-q", "origin", "main");

  const application = { id: newId(), companyId, key: `github-${newId().slice(-8)}`, name: "GitHub", description: "", type: "mcp_http" as const, status: "active" as const };
  await ctx.db.insert(toolApplications).values(application);
  const connectionId = newId();
  await ctx.db.insert(toolConnections).values({ id: connectionId, companyId, applicationId: application.id, name: `GitHub ${newId().slice(-8)}`, description: "", transport: "rest_api", status: "active", enabled: true });
  const secretKey = `GITHUB_APP_KEY_${newId().slice(-8).toUpperCase()}`;
  await ctx.services.secrets.put(companyId, secretKey, "fake-private-key");
  const endpointId = newId();
  await ctx.db.insert(chatEndpoints).values({ id: endpointId, companyId, provider: "github", publicId: newId(), connectionId, agentId, status: "active", capabilities: { threads: true, directMessages: false, messageEdits: false, reactions: false, files: false }, providerAccountId: "99001", providerAppId: "4242", appPrivateKeySecretKey: secretKey });
  const repository = { id: newId(), companyId, provider: "github", owner: "acme", name: `site-${newId().slice(-8)}`, defaultBranch: "main", installationId: "99001", endpointId };
  await ctx.db.insert(repositories).values(repository);
  ctx.repositoryRemotes.set(`${repository.owner}/${repository.name}`, remote);
  const ref: RepositoryRef = { owner: repository.owner, name: repository.name, defaultBranch: "main", url: remote };
  return { ...repository, remote, ref, seed, remove: () => rmSync(root, { recursive: true, force: true }) };
}

export type CodeRepository = Awaited<ReturnType<typeof aCodeRepository>>;

/** A GitHub person linked to the operator on the App's channel. Only such a person's words reach the engineer. */
export async function linkGithubPerson(ctx: TestContext, companyId: string, repository: Pick<CodeRepository, "installationId" | "endpointId">, githubId: string, login: string): Promise<void> {
  const principalId = newId();
  const now = new Date();
  await ctx.db.insert(chatExternalPrincipals).values({ id: principalId, companyId, provider: "github", providerAccountId: repository.installationId, externalId: githubId, kind: "user", handle: login, isBot: false, lastSeenAt: now });
  await ctx.db.insert(chatIdentityLinks).values({ id: newId(), companyId, endpointId: repository.endpointId, principalId, userId: ctx.operator.id, status: "linked", confirmedAt: now, updatedAt: now });
}

/** The repository on a task, for a test with no delivery. With a delivery, the server does this when a stage opens a task. */
export async function nameRepository(ctx: TestContext, taskId: string, repositoryId: string | null): Promise<void> {
  await ctx.db.update(tasks).set({ repositoryId }).where(eq(tasks.id, taskId));
}

/**
 * Gives an agent `codeAccess` on its current harness. The hire route refuses this on the fake harness, so a test writes
 * the column. The fake harness stands in for a coding harness and never joins the list of kinds.
 */
export async function giveCodeAccess(ctx: TestContext, agentId: string): Promise<void> {
  await ctx.db.update(agents).set({ harness: { kind: "fake", config: { codeAccess: true } } }).where(eq(agents.id, agentId));
}

/** The clone of a work product, as the executor prepares it. */
export const aClone = (ctx: { instanceDir: string }, companyId: string, workProductId: string, repository: CodeRepository) =>
  prepareClone({ instanceDir: ctx.instanceDir, companyId, workProductId, agentName: "Engineer", repository: repository.ref });

/** An organization with a work product in a stage the engineer owns, and that stage's open task. */
export async function aCodeWorkProduct(ctx: TestContext, title = "A page") {
  const company = (await createCompany(ctx)) as { id: string; slug: string };
  const engineer = (await hireAgent(ctx, company.id, { name: "Engineer", title: "E", harness: { kind: "fake", config: {} } })) as { id: string; name: string; apiKey: { token: string } };
  await giveCodeAccess(ctx, engineer.id);
  const team = await createTeam(ctx, company.id, { name: "Site", slug: "site-team", agentIds: [engineer.id] });
  const made = await createBusinessFunction(ctx, company.id, { teamId: team.id, name: "Site", slug: "site", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
  const typeId = made.deliverableTypes[0]!.id;
  const stages = await stagesForType(ctx, company.id, typeId, [{ key: "build", name: "Build", ownerAgentId: engineer.id }, { key: "later", name: "Later", ownerAgentId: engineer.id }, { key: "published", name: "Published" }]);
  const { workProduct, task } = await aWorkProduct(ctx, company.id, { functionId: made.id, typeId, title });
  return { company, engineer, functionId: made.id, typeId, stages, workProduct, task: task as { id: string } };
}
