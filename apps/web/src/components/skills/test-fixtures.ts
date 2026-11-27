import type { CatalogEntry, Skill, SkillDetail, SkillSource } from "@hindsight-os/shared";

export const skillId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f01";
export const sourceId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f11";

export const skill = (overrides: Partial<Skill> = {}): Skill => ({
  id: skillId,
  teamId: null,
  slug: "asking-for-and-doing-a-review",
  name: "asking-for-and-doing-a-review",
  description: "How a review is done here.",
  origin: "catalog",
  originRef: "asking-for-and-doing-a-review",
  sourceId: null,
  tags: ["doctrine"],
  license: null,
  enabled: true,
  currentVersion: 1,
  declaredVersion: "2",
  agentCount: 25,
  agentIds: [],
  lastChange: null,
  starCount: 3,
  starred: false,
  updateAvailable: false,
  edited: false,
  builtIn: false,
  createdBy: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

export const detail = (overrides: Partial<SkillDetail> = {}): SkillDetail => ({
  ...skill(),
  files: [{ path: "SKILL.md", body: "---\nname: asking-for-and-doing-a-review\ndescription: How a review is done here.\nversion: 2\n---\n\n# Review protocol\n\nRead the description first.\n" }],
  agentIds: [],
  versions: [{ versionNumber: 1, declaredVersion: "2", summary: "Installed from catalog", author: null, createdAt: "2026-10-22T00:00:00.000Z" }],
  ...overrides,
});

export const entry = (overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  slug: "starting-and-ending-a-task",
  name: "starting-and-ending-a-task",
  description: "How work is done here.",
  declaredVersion: "1",
  tags: ["doctrine"],
  requires: [],
  installed: false,
  updateAvailable: false,
  sourceId: null,
  sourceName: null,
  ...overrides,
});

export const source = (overrides: Partial<SkillSource> = {}): SkillSource => ({
  id: sourceId,
  name: "Team skills",
  remoteUrl: "https://github.com/acme/skills.git",
  branch: "main",
  subpath: "team",
  credentialKey: "GIT_TOKEN",
  lastRefreshedAt: null,
  lastCommit: null,
  lastError: null,
  skillCount: 0,
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});
