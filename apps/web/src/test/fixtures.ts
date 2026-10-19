import type { Agent, AgentMemory, Company, CompanyMemory, HealthResponse, OrgChart } from "@hindsight-os/shared";

export const ids = {
  company: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50",
  other: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51",
  cmo: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f60",
  writer: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61",
  retired: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f62",
} as const;

const at = "2026-10-18T12:00:00.000Z";

/** `/api/v1` + path, which is what the browser-side client requests (apiOrigin() is "" under jsdom). */
export const api = (path: string) => `/api/v1${path}`;

export function company(overrides: Partial<Company> = {}): Company {
  return {
    id: ids.company,
    slug: "acme",
    name: "Acme Video",
    description: "Short videos for small businesses.",
    mission: "One great video a week.",
    settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    taskKey: "ACME",
    nextTaskNumber: 1,
    hindsightBankId: "hos-acme",
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const otherCompany = (): Company => company({ id: ids.other, slug: "northwind", name: "Northwind", taskKey: "NORTHW", hindsightBankId: "hos-northwind" });

export function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: ids.cmo,
    companyId: ids.company,
    slug: "cmo",
    name: "Casey Morgan",
    title: "CMO",
    charter: "Own the channel strategy.",
    status: "active",
    reportsToAgentId: null,
    harness: null,
    avatarSeed: ids.cmo,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const cmo = (): Agent => agent();
export const writer = (overrides: Partial<Agent> = {}): Agent => agent({ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", charter: "", reportsToAgentId: ids.cmo, ...overrides });
export const retiredAgent = (): Agent => agent({ id: ids.retired, slug: "old-hand", name: "Old Hand", title: "Editor", status: "retired" });

export function health(overrides: Partial<HealthResponse> = {}): HealthResponse {
  return {
    status: "ok",
    postgres: { ok: true, latencyMs: 2 },
    hindsight: { ok: true, latencyMs: 5, url: "http://localhost:8888" },
    ...overrides,
  };
}

export const hindsightDown = (): HealthResponse => ({
  status: "degraded",
  postgres: { ok: true, latencyMs: 2 },
  hindsight: { ok: false, latencyMs: 12, url: "http://localhost:8888", error: "connect ECONNREFUSED 127.0.0.1:8888" },
});

export function companyMemory(overrides: Partial<CompanyMemory> = {}): CompanyMemory {
  return {
    bankId: "hos-acme",
    memories: 1200,
    documents: 14,
    observations: 7,
    mentalModels: 2,
    lastMemoryWriteAt: at,
    lastConsolidatedAt: null,
    pendingOperations: 0,
    failedOperations: 1,
    hindsightUrl: "http://localhost:3001/banks/hos-acme",
    ...overrides,
  };
}

export function agentMemory(overrides: Partial<AgentMemory> = {}): AgentMemory {
  return {
    bankId: "hos-acme",
    hindsightUrl: "http://localhost:3001/banks/hos-acme",
    scope: {
      readTags: ["agent:writer", "team:cmo", "company"],
      writeTargets: ["agent:writer", "team:cmo", "company"],
      defaultWriteTag: "agent:writer",
    },
    documents: 3,
    ...overrides,
  };
}

export function orgChart(): OrgChart {
  return {
    roots: [
      {
        id: ids.cmo,
        slug: "cmo",
        name: "Casey Morgan",
        title: "CMO",
        status: "active",
        reports: [{ id: ids.writer, slug: "writer", name: "Wren Ito", title: "Staff writer", status: "active", reports: [] }],
      },
    ],
  };
}
