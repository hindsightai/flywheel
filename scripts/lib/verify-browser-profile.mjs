// Run inside the disposable relay pod. The fixture has no external DNS, API keys or real accounts.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as wait } from "node:timers/promises";

const [profileId, mode] = process.argv.slice(2);
assert.ok(profileId?.startsWith("smoke-") && ["signin", "reopen", "isolated"].includes(mode));
const server = createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  if (req.url === "/signin") {
    res.setHeader("set-cookie", "fixture_login=demo; HttpOnly; Path=/; Max-Age=3600");
    res.end("<title>Signed in</title><script>localStorage.setItem('team','garden')</script>");
  } else {
    const signed = req.headers.cookie?.includes("fixture_login=demo") === true;
    res.end(`<title>Waiting</title><script>document.title = ${signed} && localStorage.getItem('team') === 'garden' ? 'Garden dashboard' : 'Please sign in'</script>`);
  }
});
await new Promise(resolve => server.listen(18761, "127.0.0.1", resolve));
const relay = "http://127.0.0.1:9222/sessions";
const headers = { authorization: "Bearer " + process.env.FLYWHEEL_RELAY_TOKEN, "content-type": "application/json" };
let browser, socket;
try {
  const opened = await fetch(relay, { method: "POST", headers, body: JSON.stringify({ profileId, width: 800, height: 600 }) });
  assert.equal(opened.status, 201, "Chromium launch: " + (opened.ok ? "ok" : await opened.text()));
  browser = await opened.json();
  socket = new WebSocket(browser.wsUrl + "/" + browser.token);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  async function command(method, params = {}, sessionId) {
    const ref = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out on " + method)), 10_000);
      socket.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.id !== ref) return;
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      };
      socket.send(JSON.stringify({ id: ref, method, params, sessionId }));
    });
  }
  const { targetId } = await command("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
  const page = async (path, expected) => {
    await command("Page.navigate", { url: "http://127.0.0.1:18761" + path }, sessionId);
    const until = Date.now() + 5000;
    do {
      const { result } = await command("Runtime.evaluate", { expression: "document.title" }, sessionId);
      if (result.value === expected) return;
      await wait(100);
    } while (Date.now() < until);
    const diagnostics = await command("Runtime.evaluate", { expression: "JSON.stringify({title:document.title, hasStorage:localStorage.getItem('team')==='garden', href:location.href})" }, sessionId);
    const { cookies } = await command("Storage.getCookies");
    throw new Error("Expected fixture page " + expected + ". " + diagnostics.result.value + ", has test login cookie: " + cookies.some(c => c.name === "fixture_login"));
  };
  if (mode === "signin") await page("/signin", "Signed in");
  await page("/", mode === "isolated" ? "Please sign in" : "Garden dashboard");
  console.log("Browser profile fixture passed (" + mode + ").");
} finally {
  socket?.close();
  // Keep the signed-in Chromium live so replacing its owner exercises graceful profile flush.
  if (browser && mode !== "signin") await fetch(relay + "/" + browser.id, { method: "DELETE", headers });
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
