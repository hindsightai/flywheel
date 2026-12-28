import { publicationMatcher } from "./publication-content";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { ConflictError } from "../errors";
import type { WorkProductRow } from "../repos/work-products";

const segment = /^[\w-]+(?:\.[\w-]+)*$/;
const bindingSchema = z.strictObject({
  companyId: z.uuid(),
  functionId: z.uuid(),
  typeId: z.uuid(),
  stageId: z.uuid(),
  destination: z.string().min(1).optional(),
  account: z.string().min(1).optional(),
  // Some providers mark every GitHub deployment non-production. Allow an explicit issuer/environment + host binding.
  productionStatusHostSuffix: z
    .string()
    .regex(/^[.-][a-z0-9-]+(?:\.[a-z0-9-]+)+$/)
    .optional(),
  allowedPolicyIds: z.array(z.uuid().nullable()).nonempty(),
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  branch: z.string().regex(segment),
  environment: z.string().min(1),
  issuer: z.string().min(1),
  baseUrl: z.url({ protocol: /^https$/ }).refine((v) => new URL(v).href === v && v.endsWith("/") && !/[?#@]/.test(v)),
  root: z.string().refine((v) => v.split("/").every((s) => segment.test(s))),
  suffix: z.string().regex(/^(?:\/[\w-]+)?\.[a-zA-Z0-9]+$/),
  urlField: z.string().min(1),
  mutableFrontMatter: z.array(z.string().regex(/^[a-zA-Z][\w-]{0,79}$/)).min(1).max(32).optional(),
});
export type ProductionBinding = z.infer<typeof bindingSchema>;
const unavailable = () => new ConflictError("Trusted production source unavailable.", { reason: "source_unavailable" });

export async function productionBinding(work: WorkProductRow) {
  const file = process.env.FLYWHEEL_PUBLICATION_BINDINGS;
  if (!file) throw unavailable();
  try {
    const all = z.array(bindingSchema).parse(JSON.parse(await readFile(file, "utf8")));
    const matches = all.filter(
      (b) =>
        b.companyId === work.companyId &&
        b.functionId === work.businessFunctionId &&
        b.typeId === work.typeId &&
        b.stageId === work.stageId,
    );
    if (matches.length === 1) return matches[0]!;
  } catch {
    // Never include configuration contents in an agent error.
  }
  throw unavailable();
}

function github(repository: string) {
  const token = process.env.FLYWHEEL_PUBLICATION_GITHUB_TOKEN;
  if (!token) throw unavailable();
  const signal = AbortSignal.timeout(45_000);
  return async (path: string): Promise<unknown> => {
    const response = await fetch("https://api.github.com/repos/" + repository + "/" + path, {
      redirect: "error",
      signal,
      headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token },
    });
    if (response.status === 404 && path.startsWith("contents/")) return null;
    if (!response.ok || response.headers.get("link")?.includes('rel="next"')) throw unavailable();
    return response.json();
  };
}

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const commit = z.object({ sha, parents: z.array(z.object({ sha })) });
const file = z.object({ type: z.literal("file"), encoding: z.literal("base64"), content: z.string() });
const event = z.object({ id: z.number().int().positive(), environment: z.string(), creator: z.object({ login: z.string() }) });
const deployments = z.array(event.extend({ sha, production_environment: z.boolean(), transient_environment: z.boolean() }));
const statuses = z.array(
  event.extend({ state: z.string(), environment_url: z.string().nullable().optional(), created_at: z.iso.datetime({ offset: true }) }),
);

/** Only a production deployment of the introducing commit qualifies. Follow first parents past later edits. */
export async function verifyGithubRelease(
  binding: ProductionBinding,
  reference: string,
  body: string,
  releaseId?: string,
  get = github(binding.repository),
) {
  const slug = reference.slice(binding.baseUrl.length);
  if (!reference.startsWith(binding.baseUrl) || !segment.test(slug) || !body.trim())
    throw new ConflictError("The approved artifact has no matching production path.");
  const path = binding.root + "/" + slug + binding.suffix;
  const match = publicationMatcher(body, binding.mutableFrontMatter);
  const matches = async (ref: string) => {
    const blob = await get("contents/" + path + "?ref=" + ref);
    return blob === null ? null : match(Buffer.from(file.parse(blob).content, "base64"));
  };
  const trusted = (row: z.infer<typeof event>) => row.environment === binding.environment && row.creator.login === binding.issuer;
  try {
    let head = commit.parse(await get("commits/" + binding.branch));
    let same = await matches(head.sha);
    for (let depth = 0; depth < 128; depth++) {
      const parent = head.parents[0]?.sha;
      const previous = parent ? await matches(parent) : null;
      if (same && !previous) {
        if (parent) {
          const history = z
            .array(z.object({ sha }))
            .parse(await get("commits?sha=" + parent + "&path=" + encodeURIComponent(path) + "&per_page=100"));
          for (const prior of history) {
            if (await matches(prior.sha)) throw new ConflictError("This content was introduced more than once.");
          }
        }
        const releases = deployments.parse(await get("deployments?sha=" + head.sha + "&per_page=100"));
        const successes = [];
        for (const deployment of releases.filter((d) => trusted(d) && !d.transient_environment && d.sha === head.sha)) {
          const history = statuses.parse(await get("deployments/" + deployment.id + "/statuses?per_page=100"));
          for (const status of history.filter((s) => trusted(s) && s.state === "success")) {
            if (!deployment.production_environment) {
              const host = binding.productionStatusHostSuffix;
              if (!host || !status.environment_url) continue;
              const url = new URL(status.environment_url);
              if (url.protocol !== "https:" || !url.hostname.endsWith(host)) continue;
            }
            successes.push({
              deploymentId: String(deployment.id),
              statusId: String(status.id),
              publishedAt: new Date(status.created_at).toISOString(),
            });
          }
        }
        const first = successes.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))[0];
        if (!first || Date.parse(first.publishedAt) > Date.now() || (releaseId && releaseId !== first.deploymentId))
          throw new ConflictError("No matching successful production deployment.");
        return {
          ...first,
          path,
          sha: head.sha,
          reference,
          repository: binding.repository,
          ...same,
        };
      }
      if (!parent) break;
      head = commit.parse(await get("commits/" + parent));
      if (head.sha !== parent) throw unavailable();
      same = previous;
    }
  } catch (err) {
    if (err instanceof ConflictError) throw err;
    throw unavailable();
  }
  throw new ConflictError("Approved content could not be verified in the production history.");
}
