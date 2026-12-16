import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export async function until(label, probe, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(500);
  }
  throw new Error("Timed out waiting for " + label);
}

// Stop as soon as the requested durable frame is received, just like closing an EventSource.
async function runStream(api, path, headers, after, done) {
  const res = await fetch(api + "/api/v1" + path + "/stream", {
    headers: { ...headers, "Last-Event-ID": String(after) }, signal: AbortSignal.timeout(60_000),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const sequences = [];
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("Run stream ended before the expected event");
      buffer += chunk.value;
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const raw = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = raw.split("\n").find(line => line.startsWith("data:"));
        if (!data) continue;
        const event = JSON.parse(data.slice(5));
        if (event.seq === 0) continue;
        assert.equal(event.seq, (sequences.at(-1) ?? after) + 1, "Monotonic replay without gaps");
        assert.ok(raw.split("\n").some(line => /^id:/.test(line) && Number(line.slice(3)) === event.seq));
        sequences.push(event.seq);
        if (done(event)) return sequences;
      }
    }
  } finally { await reader.cancel(); }
}

export async function verifyTwoApis(first, second, replaceFirstApi, addWorker) {
  const headers = process.env.FLYWHEEL_ACCESS_TOKEN ? { "x-flywheel-access-token": process.env.FLYWHEEL_ACCESS_TOKEN } : {};
  async function json(host, path, body) {
    const response = await fetch(host + "/api/v1" + path, {
      method: body === undefined ? "GET" : "POST", headers: { ...headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(path + " returned " + response.status + ": " + (await response.text()).slice(0, 350));
    return response.json();
  }
  const company = await json(first, "/companies", { name: "Cluster verification", slug: "verify-" + randomUUID().slice(0, 8) });
  const base = "/companies/" + company.id;
  const file = new FormData();
  file.set("as", "deliverable");
  file.set("file", new Blob(["0123456789"], { type: "video/mp4" }), "range-test.mp4");
  const upload = await fetch(first + "/api/v1" + base + "/assets", { method: "POST", headers, body: file });
  assert.equal(upload.status, 201);
  const { id: assetId } = await upload.json();
  const chunk = await fetch(second + "/api/v1/assets/" + assetId + "/content", { headers: { ...headers, range: "bytes=3-5" } });
  assert.equal(chunk.status, 206);
  assert.equal(await chunk.text(), "345");
  console.log("Cross-replica asset byte range verified.");
  const agent = await json(first, base + "/agents", { role: "general", name: "Deployment verifier", harness: { kind: "fake", config: { sleepMs: 180000 } } });
  const other = await json(second, "/companies", { name: "Isolation verification", slug: "isolate-" + randomUUID().slice(0, 8) });
  const outsider = await json(second, "/companies/" + other.id + "/agents", {
    role: "general", name: "Isolation verifier", harness: { kind: "fake", config: {} },
  });
  const alienHeaders = { authorization: "Bearer " + outsider.apiKey.token };
  const foreignContent = await fetch(second + "/api/v1/assets/" + assetId + "/content", { headers: alienHeaders });
  assert.ok([403, 404].includes(foreignContent.status), "Another organization's agent must not read the uploaded bytes");
  const foreignTasks = await fetch(first + "/api/v1" + base + "/tasks", { headers: alienHeaders });
  assert.equal(foreignTasks.status, 403);
  console.log("The other organization's agent could not read the source tasks or asset.");
  const task = await json(first, base + "/tasks", { title: "Exercise cancellation", assignee: { kind: "agent", id: agent.id } });
  const runs = () => json(second, base + "/tasks/" + task.id + "/runs");
  const run = await until("a worker process to start", async () => (await runs()).items.find(r => r.status === "running" && r.processStartedAt));
  const parallelAgent = await json(second, base + "/agents", {
    role: "general", name: "Parallel worker verifier", harness: { kind: "fake", config: { sleepMs: 180000 } },
  });
  const parallelTask = await json(second, base + "/tasks", {
    title: "Run alongside the first task", assignee: { kind: "agent", id: parallelAgent.id },
  });
  const parallelRuns = () => json(second, base + "/tasks/" + parallelTask.id + "/runs");
  if (addWorker) {
    await until("a queued run waiting for the additional worker", async () =>
      (await parallelRuns()).items.some(r => r.status === "queued"));
    await addWorker();
  }
  const simultaneous = await until("a second worker while the first remains busy", async () =>
    (await parallelRuns()).items.find(r => r.status === "running" && r.processStartedAt));
  assert.equal((await runs()).items.find(r => r.id === run.id)?.status, "running");
  await json(second, base + "/runs/" + simultaneous.id + "/cancel", {});
  await until("the second worker to release its run", async () =>
    (await parallelRuns()).items.some(r => r.id === simultaneous.id && r.status === "cancelled"));
  console.log("Two agents ran concurrently on the worker pool.");
  const eventsPath = base + "/runs/" + run.id + "/events";
  const seen = await runStream(first, eventsPath, headers, 0, () => true);
  const cursor = seen.at(-1);
  const replacement = await replaceFirstApi();
  const recoveredAsset = await fetch(replacement + "/api/v1/assets/" + assetId + "/content", { headers });
  assert.equal(recoveredAsset.status, 200);
  assert.equal(await recoveredAsset.text(), "0123456789");
  const after = await runs();
  assert.deepEqual(after.items.map(r => [r.id, r.status]), [[run.id, "running"]]);
  // Reconnect to B with A's browser cursor. B has replay data immediately and stays subscribed while
  // the surviving API accepts cancellation and the worker commits its terminal status.
  const [received] = await Promise.all([
    runStream(second, eventsPath, headers, cursor, e => e.kind === "status" && e.data.status === "cancelled"),
    json(second, base + "/runs/" + run.id + "/cancel", {}),
  ]);
  const persisted = (await json(replacement, eventsPath + "?after=" + cursor + "&limit=1000")).items;
  assert.deepEqual(received, persisted.filter(e => e.seq <= received.at(-1)).map(e => e.seq));
  console.log("The resumed run stream delivered each durable event through worker cancellation.");
  await until("the cancellation on the worker", async () => (await runs()).items.find(r => r.id === run.id && r.status === "cancelled"));
  console.log("API replacement preserved the active run; cancellation through the surviving API reached its worker.");
  const next = await json(second, base + "/agents", { role: "general", name: "Completion verifier", harness: { kind: "fake", config: { markDone: true } } });
  const assigned = await json(second, base + "/tasks", { title: "Complete after rollout", assignee: { kind: "agent", id: next.id } });
  await until("a completed run after rollout", async () => (await json(second, base + "/tasks/" + assigned.id + "/runs")).items.some(r => r.status === "completed"));
  console.log("A second task completed after the rollout. Test organization: " + company.id);
}
