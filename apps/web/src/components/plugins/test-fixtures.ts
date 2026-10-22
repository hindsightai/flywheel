import type { Plugin, PluginDashboard, PluginJobRun, PluginLogLine } from "@hindsight-os/shared";
import { ids } from "@/test/fixtures";

export const pluginId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01";
export const pluginKey = "hindsight.hello-dashboard";

export const plugin = (overrides: Partial<Plugin> = {}): Plugin => ({
  id: pluginId,
  pluginKey,
  version: "1.0.0",
  displayName: "Hello dashboard",
  description: "A page, a scheduled job, a data source and per-company state.",
  author: "Hindsight",
  categories: ["example"],
  capabilities: ["state:read-write", "config:read", "stream:emit", "activity:write"],
  status: "enabled",
  lastError: null,
  hasUi: true,
  config: [
    { key: "greeting", label: "Greeting", kind: "text", description: "", required: false, options: [], default: "Hello", perCompany: true },
    { key: "token", label: "API token", kind: "secret", description: "What the sender signs with.", required: false, options: [], default: null, perCompany: true },
    { key: "shout", label: "Shout it", kind: "boolean", description: "", required: false, options: [], default: false, perCompany: false },
  ],
  jobs: [{ key: "tick", displayName: "Tick", description: "Counts up once an hour.", scope: "company", scheduled: true, describes: "Every hour", nextDueAt: "2026-10-22T10:00:00.000Z", lastRunAt: "2026-10-22T09:00:00.000Z" }],
  webhooks: [{ key: "inbound", displayName: "Inbound", description: "Anything posted here is recorded.", url: "/api/v1/plugin-webhooks/hindsight.hello-dashboard/inbound" }],
  tools: [{ key: "recent", displayName: "Recent webhooks", description: "The last few.", riskLevel: "read" }],
  ui: [{ kind: "page", key: "home", displayName: "Hello", entry: "index.html", entityTypes: [], nav: "company", order: 10, url: "/_plugins/hindsight.hello-dashboard/ui/index.html" }],
  enabledForCompany: true,
  enabledCompanyIds: [ids.company],
  workerRunning: true,
  installedAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

export const jobRun = (overrides: Partial<PluginJobRun> = {}): PluginJobRun => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f10",
  jobKey: "tick",
  companyId: ids.company,
  status: "succeeded",
  triggeredBy: "manual",
  result: { n: 3 },
  error: null,
  startedAt: "2026-10-22T09:00:00.000Z",
  finishedAt: "2026-10-22T09:00:01.000Z",
  createdAt: "2026-10-22T09:00:00.000Z",
  ...overrides,
});

export const logLine = (overrides: Partial<PluginLogLine> = {}): PluginLogLine => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f20",
  level: "info",
  message: "hello-dashboard starting",
  data: null,
  companyId: null,
  createdAt: "2026-10-22T08:59:00.000Z",
  ...overrides,
});

export const dashboard = (overrides: Partial<PluginDashboard> = {}): PluginDashboard => ({
  plugin: plugin(),
  health: { status: "ok", message: "ticking", details: {}, workerRunning: true, checkedAt: "2026-10-22T09:30:00.000Z" },
  recentRuns: [jobRun()],
  recentDeliveries: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f30", endpointKey: "inbound", companyId: ids.company, status: "rejected", signatureHeaderPresent: true, bodyBytes: 42, responseStatus: 401, error: null, createdAt: "2026-10-22T09:10:00.000Z", finishedAt: "2026-10-22T09:10:00.000Z" }],
  recentLogs: [logLine()],
  acknowledgments: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f40", event: "enable", companyId: ids.company, ok: true, error: null, durationMs: 12, createdAt: "2026-10-22T08:58:00.000Z" }],
  ...overrides,
});
