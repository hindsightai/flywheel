// Verify a disposable application instance through the published port and private browser relay.
// The default uses simulated memory and an agent fixture. Pass --real-memory to start the managed service.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const cliDir = fileURLToPath(new URL("../packages/cli/", import.meta.url));
const esbuild = createRequire(new URL("../packages/cli/package.json", import.meta.url))("esbuild");
const secretProbe = esbuild.buildSync({
  stdin: {
    resolveDir: cliDir,
    contents: `
      import { currentPaths } from "./src/home";
      import { readConfig, databaseUrl } from "./src/config";
      import { openInstanceSecrets } from "./src/memory-credential";
      (async () => {
        const paths = currentPaths();
        const secrets = openInstanceSecrets(paths, databaseUrl(readConfig(paths)));
        try {
          if (await secrets.value("CONTAINER_PROOF") !== "disposable-fixture") throw Error("secret did not decrypt");
        } finally { await secrets.close(); }
      })();
    `,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  define: { "import.meta.url": JSON.stringify("file:///opt/flywheel/node_modules/@hindsightai/flywheel/dist/index.js") },
  logLevel: "silent",
}).outputFiles[0].text;
const image = process.env.FLYWHEEL_VERIFY_IMAGE || "flywheel:local";
const previousImage = process.env.FLYWHEEL_VERIFY_UPGRADE_FROM || image;
const name = "flywheel-proof-" + randomUUID();
const volume = name + "-data";
const restored = name + "-restored";
const real = process.argv.includes("--real-memory");
const keep = process.argv.includes("--keep");
console.log("Testing with a deterministic agent and " + (real ? "managed Hindsight memory." : "simulated memory."));
const portProbe = createServer();
await new Promise((ok) => portProbe.listen(0, "127.0.0.1", ok));
const publicPort = portProbe.address().port;
await new Promise((ok) => portProbe.close(ok));
let token, base;
function docker(args, input, timeout = 120_000) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", timeout });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
async function api(path, options = {}) {
  const response = await fetch(base + path, {
    ...options,
    headers: { "x-flywheel-access-token": token, ...options.headers },
  });
  assert.ok(response.ok, `${options.method || "GET"} ${path}: ${response.status} ${response.ok ? "" : await response.text()}`);
  return response;
}
function post(path, body) {
  return api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
}
async function start(data, tag) {
  docker([
    "run",
    "-d",
    "--name",
    name,
    "--shm-size=1g",
    "--security-opt",
    "seccomp=" + fileURLToPath(new URL("../docker/browser/seccomp.json", import.meta.url)),
    "-e",
    "FLYWHEEL_FAKE_ADAPTER=1",
    ...(real ? ["-e", "HINDSIGHT_API_RETAIN_EXTRACTION_MODE=chunks"] : ["-e", "FLYWHEEL_HINDSIGHT_MODE=fake"]),
    "-v",
    data + ":/data",
    "-p",
    "127.0.0.1:" + publicPort + ":8080",
    "-e",
    "FLYWHEEL_PUBLIC_URL=http://127.0.0.1:" + publicPort,
    tag,
  ]);
  base = "http://" + docker(["port", name, "8080/tcp"]);
  const began = Date.now();
  while (Date.now() - began < 30 * 60_000) {
    assert.equal(docker(["inspect", "-f", "{{.State.Running}}", name]), "true", "container exited; use --keep to inspect the volume");
    const health = spawnSync("docker", ["exec", name, "node", "/opt/flywheel/health.mjs"], { timeout: 10_000 });
    if (health.status === 0) {
      token = new URL(docker(["exec", name, "flywheel", "access-token"]).match(/https?:\/\/[^\s]+\?token=[\w-]+/u)[0]).searchParams.get(
        "token",
      );
      console.log("API, memory, web, and browser ready in", Math.ceil((Date.now() - began) / 1000), "seconds");
      return;
    }
    await sleep(2500);
  }
  throw new Error("instance did not become ready");
}
function stop() {
  docker(["stop", "-t", "60", name]);
  docker(["rm", name]);
}
// This runs inside the container; the relay token and CDP socket stay on its private loopback.
async function browserFixture(profileId, mode) {
  const { readFile } = await import("node:fs/promises");
  const token = await readFile(process.env.FLYWHEEL_HOME + "/default/relay-token", "utf8");
  const relay = process.env.FLYWHEEL_BROWSER_RELAY_URL;
  const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
  const opened = await fetch(relay + "/sessions", {
    method: "POST",
    headers,
    body: JSON.stringify({ profileId, width: 1024, height: 768 }),
  });
  if (!opened.ok) throw new Error("browser start: " + (await opened.text()));
  const session = await opened.json();
  const endpoint = relay + "/sessions/" + session.id;
  let closed;
  try {
    const viewer = await fetch(endpoint + "/window/vnc.html", { headers });
    if (!viewer.ok || !(await viewer.text()).includes("noVNC")) throw new Error("browser viewer unavailable");
    const ws = new WebSocket(session.wsUrl + "/" + session.token);
    await new Promise((ok, fail) => {
      ws.onopen = ok;
      ws.onerror = fail;
    });
    let id = 0;
    function command(method, params) {
      return new Promise((ok, fail) => {
        ws.onmessage = (e) => {
          const result = JSON.parse(e.data);
          if (result.id !== id) return;
          if (result.error) fail(new Error(result.error.message));
          else ok(result.result);
        };
        ws.send(JSON.stringify({ id: ++id, method, params }));
      });
    }
    const { createServer } = await import("node:http");
    let observed;
    const visit = new Promise((ok) => {
      observed = ok;
    });
    const site = createServer(async (req, res) => {
      if (req.url === "/login" && req.method === "POST") {
        let credentials = "";
        for await (const chunk of req) credentials += chunk;
        if (credentials === "login=fixture") {
          res.writeHead(303, { location: "/", "set-cookie": "demo_login=fixture; HttpOnly; Path=/; Max-Age=86400" });
        } else {
          res.writeHead(403);
        }
        return res.end();
      }
      if (req.url !== "/") {
        res.writeHead(404);
        return res.end();
      }
      const signedIn = (req.headers.cookie || "").split("; ").includes("demo_login=fixture");
      res.setHeader("content-type", "text/html");
      if (!signedIn && mode === "write") {
        return res.end(
          '<form method="post" action="/login"><input name="login" value="fixture"></form><script>document.forms[0].submit()</script>',
        );
      }
      res.end(signedIn ? "Signed into the fixture" : "Signed out");
      observed(signedIn);
    });
    await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
    try {
      await command("Target.createTarget", { url: "http://127.0.0.1:" + site.address().port + "/" });
      const timeout = AbortSignal.timeout(20_000);
      const signedIn = await Promise.race([
        visit,
        new Promise((_, fail) => (timeout.onabort = () => fail(Error("fixture login timed out")))),
      ]);
      if (signedIn !== (mode !== "isolated")) throw Error("browser profile did not retain its own login");
    } finally {
      site.closeAllConnections();
      await new Promise((ok) => site.close(ok));
    }
    ws.close();
  } finally {
    closed = await fetch(endpoint, { method: "DELETE", headers });
  }
  if (!closed.ok) throw new Error("browser close failed");
}
function browser(profileId, mode) {
  docker(
    ["exec", "-i", name, "node", "--input-type=module", "-"],
    `await (${browserFixture})(${JSON.stringify(profileId)},${JSON.stringify(mode)});`,
  );
}
// The real-memory path retains a document in a fresh bank using the supported chunks
// extraction mode. It exercises embeddings and the memory database without billing an LLM.
async function memoryFixture(write) {
  const bank = "http://127.0.0.1:8888/v1/default/banks/container-proof";
  const sentence = "Fixture orchard has seventeen pear trees.";
  const headers = { "content-type": "application/json" };
  const checked = async (url, options) => {
    const res = await fetch(url, options);
    if (!res.ok) throw new Error("memory service returned " + res.status + " for " + url);
    return res;
  };
  if (write) {
    await checked(bank, { method: "PUT", headers, body: "{}" });
    await checked(bank + "/memories", {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ document_id: "orchard", content: sentence }] }),
    });
  }
  const doc = await (await checked(bank + "/documents/orchard")).json();
  if (!JSON.stringify(doc).includes(sentence)) throw new Error("retained document not readable");
}
function memory(write) {
  if (real) docker(["exec", "-i", name, "node", "--input-type=module", "-"], `await (${memoryFixture})(${write});`, 20 * 60_000);
}
try {
  docker(["volume", "create", volume]);
  await start(volume, previousImage);
  memory(true);
  const company = await post("/api/v1/companies", { name: "Container proof", slug: "container-proof" });
  const org = "/api/v1/companies/" + company.id;
  assert.equal((await fetch(base + org + "/tasks")).status, 401, "public gateway requires the instance token");
  await api(org + "/secrets/CONTAINER_PROOF", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ value: "disposable-fixture" }),
  });
  const agent = await post(org + "/agents", {
    name: "Verifier",
    role: "general",
    harness: { kind: "fake" },
    claims: { extra: ["governance:approvals:request"] },
  });
  const task = await post(org + "/tasks", { title: "Test the packaged harness", assignee: { kind: "agent", id: agent.id } });
  let completed;
  for (let attempt = 0; attempt < 60 && !completed; attempt++) {
    const runs = await (await api(org + "/tasks/" + task.id + "/runs")).json();
    completed = runs.items.find((run) => run.status === "completed");
    if (!completed) await sleep(1000);
  }
  assert.ok(completed, "fake harness did not complete");
  const video = Buffer.from(
    docker([
      "exec",
      name,
      "sh",
      "-c",
      "ffmpeg -loglevel error -f lavfi -i color=s=64x64:d=0.4 -c:v libx264 -movflags frag_keyframe+empty_moov -f mp4 pipe:1 | base64 -w0",
    ]),
    "base64",
  );
  assert.ok(video.length > 256);
  const form = new FormData();
  form.set("as", "deliverable");
  form.set("file", new Blob([video], { type: "video/mp4" }), "proof.mp4");
  const asset = await (await api(org + "/assets", { method: "POST", body: form })).json();
  await post(org + "/tasks/" + task.id + "/attachments", { assetId: asset.id });
  const artifact = await post(org + "/artifacts", { kind: "video", title: "Fixture cut", taskId: task.id, assetId: asset.id });
  const approval = await (
    await api("/api/v1/agents/me/approvals", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + agent.apiKey.token },
      body: JSON.stringify({
        title: "Approve the fixture video",
        taskIds: [task.id],
        attachments: [{ artifactId: artifact.id, caption: "Review this cut" }],
      }),
    })
  ).json();
  const accepted = await post(org + "/interactions/" + approval.id + "/accept", { note: "Approved for this deployment test." });
  assert.equal(accepted.status, "accepted");
  // Connect to the team-scoped live viewer used by the inbox and wait for its first real frame.
  await post(org + "/connectors/hindsightbrowser/connect", { method: "open" });
  const opened = await post(org + "/browsers", { taskId: task.id });
  const session = org + "/tasks/" + opened.taskId + "/browsers/" + opened.browserId;
  try {
    const viewer = await (await api(session + "/viewer")).json();
    const url = new URL(viewer.url, base);
    assert.equal(url.host, new URL(base).host, "viewer uses the published origin");
    url.protocol = "ws:";
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    try {
      await new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(new Error("viewer sent no frame")), 30_000);
        socket.onerror = () => {
          clearTimeout(timer);
          fail(new Error("viewer connection failed"));
        };
        socket.onmessage = (event) => {
          if (event.data instanceof ArrayBuffer && event.data.byteLength > 0) {
            clearTimeout(timer);
            ok();
          }
        };
      });
    } finally {
      socket.close();
    }
  } finally {
    await post(session + "/control", { action: "end" });
  }
  browser("team-one", "write");
  browser("team-two", "isolated");
  async function verify() {
    memory(false);
    const interactions = await (await api(org + "/tasks/" + task.id + "/interactions")).json();
    const retainedApproval = interactions.items.find((item) => item.id === approval.id);
    assert.equal(retainedApproval?.status, "accepted");
    assert.ok(retainedApproval.payload.attachments.some((ref) => ref.artifactId === artifact.id));
    docker(["exec", "-i", name, "node", "-"], secretProbe);
    assert.equal((await (await api(org + "/tasks/" + task.id)).json()).id, task.id);
    const restoredArtifact = await (await api(org + "/artifacts/" + artifact.id)).json();
    assert.equal(restoredArtifact.asset?.id, asset.id);
    const binary = await api("/api/v1/assets/" + restoredArtifact.asset.id + "/content");
    assert.deepEqual(Buffer.from(await binary.arrayBuffer()), video);
    const res = await api("/api/v1/assets/" + asset.id + "/content", { headers: { Range: "bytes=0-255" } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), `bytes 0-255/${video.length}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), video.subarray(0, 256));
    browser("team-one", "read");
  }
  const originalToken = token;
  stop();
  docker(["volume", "create", restored]);
  docker([
    "run",
    "--rm",
    "--user",
    "0",
    "--entrypoint",
    "cp",
    "-v",
    volume + ":/source:ro",
    "-v",
    restored + ":/target",
    image,
    "-a",
    "/source/.",
    "/target/",
  ]);
  await start(volume, image);
  assert.equal(token, originalToken);
  await verify();
  stop();
  await start(restored, previousImage);
  assert.equal(token, originalToken);
  await verify();
  console.log(
    "Approved video, byte range, secret, browser login and access token survived replacement and cold restore. Video SHA-256",
    createHash("sha256").update(video).digest("hex"),
  );
} finally {
  if (keep) console.log("Inspect", name, volume, restored);
  else {
    spawnSync("docker", ["rm", "-f", name]);
    for (const data of [volume, restored]) spawnSync("docker", ["volume", "rm", data]);
  }
}
