import { ReconcilePublication, findSolution } from "@hindsightai/shared";

it("takes a production lookup, never a caller's proof", () => {
  const request = { source: "production", revisionId: crypto.randomUUID() };
  expect(ReconcilePublication.safeParse(request).success).toBe(true);
  for (const key of ["ownerTurnId", "publishedAt", "externalReference", "status", "policyId", "mutableFrontMatter"])
    expect(ReconcilePublication.safeParse({ ...request, [key]: "forged" }).success).toBe(false);
});

it("installs a revision-bound publisher for team-operated articles", () => {
  expect(findSolution("automate-seo-strategy")!.finalEvidence![0]!.definition).toMatchObject({
    reporter: "stage_owner",
    requireApproval: true,
  });
});

import { verifyGithubRelease } from "../../src/services/github-production-release";

const binding = {
  repository: "example/site",
  environment: "Production",
  issuer: "deploy[bot]",
  branch: "main",
  baseUrl: "https://example.org/releases/",
  root: "pages",
  suffix: ".md",
  urlField: "url",
  companyId: crypto.randomUUID(),
  functionId: crypto.randomUUID(),
  typeId: crypto.randomUUID(),
  stageId: crypto.randomUUID(),
  allowedPolicyIds: [null],
};
const sha = "a".repeat(40);
const parent = "b".repeat(40);
const at = "2026-01-01T00:00:00Z";
it.each([
  "valid",
  "preview",
  "wrong bytes",
  "other issuer",
  "prior copy",
  "reintroduced",
  "transient",
  "nonproduction",
  "missing credentials",
  "wrong path",
])("checks production history: %s", async (scenario) => {
  const get = async (path: string) => {
    if (scenario === "missing credentials") throw new Error("denied");
    if (path.startsWith("commits?")) return scenario === "reintroduced" ? [{ sha }] : [];
    if (path === "commits/main") return { sha, parents: [{ sha: parent }] };
    if (path.startsWith("contents/pages/v1.md?ref="))
      return {
        type: "file",
        encoding: "base64",
        content: Buffer.from(
          (path.endsWith(sha) && scenario !== "wrong bytes") || scenario === "prior copy" ? "approved" : "old",
        ).toString("base64"),
      };
    if (path.startsWith("deployments?"))
      return [
        {
          id: 1,
          sha,
          transient_environment: scenario === "transient",
          production_environment: scenario !== "nonproduction",
          environment: scenario === "preview" ? "Preview" : "Production",
          creator: { login: "deploy[bot]" },
        },
      ];
    if (path.startsWith("deployments/1/statuses"))
      return [
        {
          id: 2,
          state: "success",
          environment: "Production",
          creator: { login: scenario === "other issuer" ? "stranger" : "deploy[bot]" },
          created_at: at,
        },
      ];
    throw new Error(path);
  };
  const proof = verifyGithubRelease(
    binding,
    scenario === "wrong path" ? "https://example.org/preview/v1" : "https://example.org/releases/v1",
    "approved",
    undefined,
    get,
  );
  if (scenario === "valid")
    await expect(proof).resolves.toMatchObject({ sha, publishedAt: new Date(at).toISOString(), path: "pages/v1.md" });
  else await expect(proof).rejects.toThrow();
});

it("does not make anonymous requests without an installation credential", async () => {
  vi.stubEnv("FLYWHEEL_PUBLICATION_GITHUB_TOKEN", "");
  const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected anonymous request"));
  try {
    await expect(verifyGithubRelease(binding, "https://example.org/releases/v1", "approved")).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    vi.unstubAllEnvs();
  }
});

describe("operator-approved publication metadata", () => {
  const approved = "---\ntitle: Release\ndate: 2026-03-02\ntags: [one]\n---\nBody\n---\ndate: protected\n";
  const changed = approved.replace("03-02", "03-01").replace("tags: [one]", "author: Staff\ntags: [two]");
  const verify = (deployed: string, mutableFrontMatter?: string[]) =>
    verifyGithubRelease({ ...binding, mutableFrontMatter }, binding.baseUrl + "v1", approved, undefined, async (path) => {
      if (path === "commits/main") return { sha, parents: [] };
      if (path.startsWith("contents/")) return { type: "file", encoding: "base64", content: Buffer.from(deployed).toString("base64") };
      const event = { id: 1, environment: "Production", creator: { login: binding.issuer } };
      if (path.startsWith("deployments?")) return [{ ...event, sha, transient_environment: false, production_environment: true }];
      if (path.startsWith("deployments/1/statuses")) return [{ ...event, state: "success", created_at: at }];
      throw new Error(path);
    });

  it("keeps exact matching by default and audits only permitted differences", async () => {
    await expect(verify(changed)).rejects.toThrow();
    await expect(verify(changed, ["date"])).rejects.toThrow();
    const result = await verify(changed, ["author", "date", "tags", "image"]);
    expect(result.changedFields).toEqual(["author", "date", "tags"]);
    expect(result.digest).not.toEqual(result.approvedDigest);
  });

  it.each([
    changed.replace("Release", "Another"),
    changed.replace("Body", "Body "),
    changed.replace("protected", "other"),
    changed.replace("date:", "date: duplicate\ndate:"),
    changed.replace("Staff", "&alias Staff").replace("Release", "*alias"),
    changed.replace("tags: [two]", "tags: [two"),
    changed.replace("title:", "extra: true\ntitle:"),
  ])("rejects malformed metadata and edits outside the approved fields", async (deployed) => {
    await expect(verify(deployed, ["author", "date", "tags"])).rejects.toThrow();
  });
});
