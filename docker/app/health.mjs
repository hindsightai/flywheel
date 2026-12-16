// Health includes the two API dependency probes, which are reported in the body even when degraded.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const instance = join(process.env.FLYWHEEL_HOME, process.env.FLYWHEEL_INSTANCE || "default");
const config = JSON.parse(await readFile(join(instance, "config.json"), "utf8"));
const [web, api, browser] = await Promise.all([
  fetch("http://127.0.0.1:8080/", { redirect: "manual" }),
  fetch(`http://127.0.0.1:${config.server.port}/api/v1/health`),
  fetch(`${process.env.FLYWHEEL_BROWSER_RELAY_URL}/healthz`),
]);
// A token-protected instance serves its sign-in page to unauthenticated visitors.
if ((web.status >= 400 && web.status !== 401) || !api.ok || (await api.json()).status !== "ok" || !browser.ok) process.exitCode = 1;
