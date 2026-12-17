import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DEFAULT_DATABASE_URL } from "@hindsightai/db/testing";
import { recoverExpiredRun } from "../../src/runtime/distributed";
import { findRunById } from "../../src/repos/runs";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext } from "../support/harness";

async function until<T>(check: () => Promise<T> | T): Promise<NonNullable<T>> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error("Timed out waiting for the distributed worker");
}

describe("worker death after delivery", () => {
  it("keeps a single accepted publication, surfaces uncertainty and lets a survivor work", async () => {
    const ctx = await createTestContext({ processRole: "api" }, { runtime: "manual" });
    const workspace = await mkdtemp(join(tmpdir(), "flywheel-worker-crash-"));
    const children: ChildProcess[] = [];
    // A publishing target with a stable operation key. It accepts the action but never acknowledges
    // the response. This intercepts the deterministic harness's external write at the HTTP boundary.
    const accepted = new Set<string>();
    let attempts = 0;
    let staleAuth = "";
    const target = createServer((request, response) => {
      if (request.method === "POST" && request.url?.endsWith("/comments")) {
        attempts++;
        accepted.add(request.url);
        staleAuth = String(request.headers.authorization);
        request.resume();
        return;
      }
      response.writeHead(404).end();
    });
    try {
      await ctx.reset();
      target.listen(0, "127.0.0.1");
      await once(target, "listening");
      const targetUrl = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
      const companyId = (await createCompany(ctx)).id;
      const agentId = (await hireAgent(ctx, companyId, { name: "Publisher", title: "Publisher", harness: { kind: "fake", config: {} } })).id;
      const task = await createTask(ctx, companyId, { title: "Publish", assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.runtime.tick();
      const [row] = await ctx.sql<{ id: string }[]>`select id from flywheel.runs where task_id = ${task.id}`;
      const [database] = await ctx.sql<{ name: string }[]>`select current_database() as name`;
      const databaseUrl = new URL(process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL);
      if (!row || !database) throw new Error("Missing admitted run or database");
      const runId = row.id;
      databaseUrl.pathname = "/" + database.name;
      async function start() {
        const socket = createServer();
        socket.listen(0, "127.0.0.1");
        await once(socket, "listening");
        const port = (socket.address() as AddressInfo).port;
        const closed = once(socket, "close");
        socket.close();
        await closed;
        const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
          cwd: fileURLToPath(new URL("../../", import.meta.url)),
          stdio: ["ignore", "ignore", "pipe"],
          env: { PATH: process.env.PATH, HOME: workspace, NODE_ENV: "production", FLYWHEEL_PROCESS_ROLE: "worker",
            FLYWHEEL_DATABASE_URL: databaseUrl.href, FLYWHEEL_SERVER_PORT: String(port), FLYWHEEL_AGENT_API_URL: targetUrl,
            FLYWHEEL_WORKER_LEASE_MS: "5000", FLYWHEEL_SHARED_ASSET_DIR: workspace, FLYWHEEL_INSTANCE_DIR: workspace,
            FLYWHEEL_HINDSIGHT_MODE: "fake", FLYWHEEL_FAKE_ADAPTER: "1", FLYWHEEL_SECRETS_KEY: "b".repeat(64) },
        });
        children.push(child);
        let errors = "";
        child.stderr.on("data", (chunk) => { errors = (errors + String(chunk)).slice(-3000); });
        await until(async () => {
          if (child.exitCode !== null || child.signalCode) throw new Error(`Worker exited: ${errors}`);
          return fetch(`http://127.0.0.1:${port}/api/v1/health`).then(r => r.ok, () => false);
        });
        // Workers cannot answer agent/user requests even though their health endpoint is live.
        expect((await fetch(`http://127.0.0.1:${port}/api/v1/agents/me`)).status).toBe(404);
        return child;
      }
      const owner = await start();
      await until(() => attempts === 1);
      await start();
      const exited = once(owner, "exit");
      owner.kill("SIGKILL");
      await exited;
      await until(() => recoverExpiredRun(ctx.db, ctx.runtime));
      expect(await findRunById(ctx.db, runId)).toMatchObject({ status: "failed", result: { requiresReconciliation: true } });
      expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`,
        { body: "Late worker acknowledgment" }, { authorization: staleAuth, "x-flywheel-run-id": runId })).status).toBe(401);
      const other = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
      await until(async () => (await findRunById(ctx.db, other.id))?.status === "completed");
      expect(accepted.size).toBe(1);
      expect(attempts).toBe(1);
    } finally {
      await Promise.all(children.map(async child => {
        if (child.exitCode !== null || child.signalCode) return;
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
      }));
      target.closeAllConnections();
      await new Promise<void>(resolve => target.close(() => resolve()));
      await ctx.close();
      await rm(workspace, { recursive: true, force: true });
    }
  }, 120_000);
});
