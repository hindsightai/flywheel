import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * One command produces a plugin that installs, enables and shows a page.
 *
 * The scaffold is deliberately the smallest plugin that does everything: a manifest, a worker with one job,
 * one data source and one action, and a page that uses the bridge. Everything in it is something the author
 * will change, and nothing in it is something they will have to delete.
 */
export interface ScaffoldOptions {
  /** `vendor.name`. */
  id: string;
  displayName: string;
  dir: string;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function scaffold(options: ScaffoldOptions): string[] {
  if (!ID.test(options.id)) throw new Error("A plugin id is vendor.name, each lower-case words joined by dashes");
  const written: string[] = [];
  const write = (relative: string, body: string) => {
    const path = join(options.dir, relative);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, body);
    written.push(relative);
  };
  const name = options.id.split(".")[1] ?? "plugin";
  write(
    "manifest.json",
    JSON.stringify(
      {
        id: options.id,
        apiVersion: 1,
        version: "0.1.0",
        displayName: options.displayName,
        description: `What ${options.displayName} does.`,
        author: "",
        categories: [],
        capabilities: ["state:read-write", "config:read", "stream:emit"],
        entrypoints: { worker: "./worker.mjs", ui: "./ui" },
        config: [{ key: "greeting", label: "Greeting", kind: "text", default: "Hello", perCompany: true }],
        jobs: [{ key: "tick", displayName: "Tick", description: "Runs once an hour.", schedule: { kind: "interval", everyMinutes: 60 } }],
        ui: [{ kind: "page", key: "home", displayName: options.displayName, entry: "index.html", nav: "company", order: 100 }],
      },
      null,
      2,
    ) + "\n",
  );
  write(
    "worker.mjs",
    `import { definePlugin, runWorker } from "@hindsight-os/plugin-sdk";

runWorker(
  definePlugin({
    async setup(ctx) {
      ctx.logger.info("${name} starting");
      ctx.jobs.register("tick", async (job) => {
        const n = ((await ctx.state.get("ticks", job.companyId)) ?? 0) + 1;
        await ctx.state.set("ticks", n, job.companyId);
        return { n };
      });
      ctx.data.register("summary", async ({ companyId }) => {
        const config = await ctx.config.get(companyId);
        return { greeting: String(config.greeting ?? "Hello"), ticks: (await ctx.state.get("ticks", companyId)) ?? 0 };
      });
      ctx.actions.register("reset", async ({ companyId }) => {
        await ctx.state.delete("ticks", companyId);
        return { ok: true };
      });
    },
  }),
);
`,
  );
  write(
    "ui/index.html",
    `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>${options.displayName}</title><link rel="stylesheet" href="app.css" /></head>
  <body>
    <main><h1 id="greeting">…</h1><p><span id="ticks">0</span> ticks</p><button id="reset" type="button">Reset</button></main>
    <script src="app.js"></script>
  </body>
</html>
`,
  );
  write("ui/app.css", "body { font: 14px system-ui, sans-serif; margin: 0; padding: 24px; }\nmain { display: flex; flex-direction: column; gap: 12px; max-width: 480px; }\n");
  write(
    "ui/app.js",
    `const params = new URLSearchParams(location.search);
const base = \`/api/v1/companies/\${params.get("companyId")}/plugins/\${params.get("plugin")}\`;
async function load() {
  const res = await fetch(\`\${base}/bridge/data\`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "summary", params: {} }) });
  const { result } = await res.json();
  document.getElementById("greeting").textContent = result.greeting;
  document.getElementById("ticks").textContent = String(result.ticks);
}
document.getElementById("reset").addEventListener("click", async () => {
  await fetch(\`\${base}/bridge/action\`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "reset", params: {} }) });
  await load();
});
load();
`,
  );
  write("README.md", `# ${options.displayName}\n\nA Hindsight plugin. Install it from the instance's plugin manager by pointing at this directory.\n\n- \`manifest.json\` says what the plugin is and may do.\n- \`worker.mjs\` is the code; it runs in its own process.\n- \`ui/\` is the page, served under the plugin's own path with a policy of \`default-src 'self'\`.\n`);
  return written;
}
