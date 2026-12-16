import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function frame(ticket, api) {
  const address = new URL(ticket);
  const to = new URL(api);
  to.protocol = to.protocol === "https:" ? "wss:" : "ws:";
  to.pathname = address.pathname;
  to.search = address.search;
  const ws = new WebSocket(to);
  ws.binaryType = "arraybuffer";
  try {
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error("No browser frame arrived within 20 seconds")), 20_000);
      ws.onmessage = ({ data }) => {
        clearTimeout(deadline);
        const bytes = Buffer.from(data);
        if (bytes.length < 8 || bytes.readUInt16BE(0) === 0 || bytes.readUInt16BE(2) === 0 || bytes.readUInt16BE(4) !== 0xffd8) {
          reject(new Error("Invalid browser frame"));
        } else resolve();
      };
      ws.onerror = () => { clearTimeout(deadline); reject(new Error("Browser websocket refused connection")); };
      ws.onclose = () => { clearTimeout(deadline); reject(new Error("Browser websocket closed before a frame arrived")); };
    });
  } finally { ws.close(); }
}

// Use only in a disposable instance. It creates a new organization and an otherwise empty human browser.
export async function prepareBrowserRollout(first, second) {
  async function request(api, path, body) {
    const headers = { "content-type": "application/json" };
    if (process.env.FLYWHEEL_ACCESS_TOKEN) headers["x-flywheel-access-token"] = process.env.FLYWHEEL_ACCESS_TOKEN;
    const res = await fetch(api + "/api/v1" + path, {
      headers, method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) throw new Error(path + " returned " + res.status + ": " + (await res.text()).slice(0, 300));
    return res.status === 204 ? null : res.json();
  }
  const company = await request(first, "/companies", { name: "Browser rollout verification", slug: "browser-" + randomUUID().slice(0, 8) });
  const base = "/companies/" + company.id;
  await request(first, base + "/connectors/hindsightbrowser/connect", { method: "open" });
  const opened = await request(first, base + "/browsers", {});
  const path = base + "/tasks/" + opened.taskId + "/browsers/" + opened.browserId;
  const viewer = await request(first, path + "/viewer");
  // The normal UI fetches the ticket through a load-balanced service. The socket may land on another pod.
  await frame(viewer.url, second);
  await request(second, path + "/input", { events: [{ type: "mouse", kind: "move", x: 20, y: 20 }] });
  return async (replacement) => {
    try {
      const next = await request(second, path + "/viewer");
      await frame(next.url, replacement);
      const listed = await request(replacement, base + "/tasks/" + opened.taskId + "/browsers");
      assert.ok(listed.items.some(b => b.id === opened.browserId && b.status === "running"));
      console.log("A real browser survived API replacement and delivered take-over frames across replicas.");
    } finally { await request(second, path + "/control", { action: "end" }); }
  };
}
