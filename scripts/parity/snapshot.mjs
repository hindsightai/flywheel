#!/usr/bin/env node
// Pulls a read-only, redacted copy of the live media network into docs/superpowers/parity/snapshot/.
// The script only reads. It sends GET requests to the API and runs read commands over SSH.
// redact() runs on every file before the file is written. The snapshot is local and never goes into git.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MEDIA_NETWORK_ID = "146b895a-96d1-4eb7-8042-5709ac969235";
const SECRET = "<secret>";

// --- Redaction -------------------------------------------------------------------------------

const SECRET_LAST_WORDS = new Set([
  "token", "secret", "password", "passwd", "pwd", "pass", "passphrase", "credential", "credentials",
  "apikey", "authorization", "cookie", "cookies", "bearer",
]);
const KEY_OWNERS = new Set(["api", "secret", "private", "access", "signing", "encryption", "client", "master", "service", "auth", "session"]);

/** True when a field name holds a secret. "inputTokens", "issueKey" and "key" are not secrets. */
export function isSecretName(name) {
  const upperSnake = /^[A-Z][A-Z0-9_]*$/.test(name);
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[_\-.\s]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length === 0) return false;
  const last = words[words.length - 1];
  if (SECRET_LAST_WORDS.has(last)) return true;
  if (last === "headers" && upperSnake) return true;
  if (last === "key" && words.length > 1) return upperSnake || KEY_OWNERS.has(words[words.length - 2]);
  return false;
}

// A weak name ends in "pass", or in "key" with no owner word before it, such as FIRST_PASS or PREVIEW_KEY.
// Under a weak name, a value of lowercase words joined by "_", "-" or spaces is a label. The label stays.
const PLAIN_LABEL = /^[a-z]+(?:[_\- ][a-z]+)+$/;

function isWeakSecretName(name) {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").split(/[_\-.\s]+/).filter(Boolean).map((w) => w.toLowerCase());
  const last = words[words.length - 1];
  return last === "pass" || (last === "key" && !KEY_OWNERS.has(words[words.length - 2]));
}

/** True when the value under a secret name is a label, and redaction keeps it. */
function isLabel(name, value) {
  return isWeakSecretName(name) && PLAIN_LABEL.test(value.trim().replace(/^(["'])(.*)\1,?$/, "$2"));
}

// Token shapes that are secret with no name next to them.
const TOKEN_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

const SCALAR_KEEP = /^(?:true|false|null|~|-?\d+(?:\.\d+)?)\s*,?\s*$/;

function redactLine(line) {
  // NAME=value, as in env files, shell scripts and compose lists.
  let m = line.match(/^(\s*(?:-\s+)?(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)=(\S.*)$/);
  if (m && isSecretName(m[2]) && m[3].trim() !== SECRET && !isLabel(m[2], m[3])) return `${m[1]}${m[2]}=${SECRET}`;
  // name: value, as in YAML, and "name": "value", as in pretty JSON.
  m = line.match(/^(\s*(?:-\s+)?)(["']?)([A-Za-z_][\w.-]*)\2(\s*:\s+)(.+)$/);
  if (m && isSecretName(m[3])) {
    const value = m[5];
    if (SCALAR_KEEP.test(value) || /^[{[|>]/.test(value) || value.includes(SECRET) || isLabel(m[3], value)) return line;
    if (m[2] === '"') {
      const comma = /,\s*$/.test(value) ? "," : "";
      if (/^"/.test(value)) return `${m[1]}"${m[3]}"${m[4]}"${SECRET}"${comma}`;
    }
    return `${m[1]}${m[2]}${m[3]}${m[2]}${m[4]}${SECRET}`;
  }
  return line;
}

/** Replaces every secret value with <secret>. Every name stays. */
export function redact(text) {
  let out = text;
  for (const re of TOKEN_SHAPES) out = out.replace(re, SECRET);
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${SECRET}`);
  out = out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'<>]+:)([^\s@/"'<>]+)@/gi, (all, head, pass) => (pass === SECRET ? all : `${head}${SECRET}@`));
  out = out.split("\n").map(redactLine).join("\n");
  // Inline name = "value" and "name":"value", as in TOML tables and minified JSON.
  out = out.replace(/(["']?)([A-Za-z_][\w.-]*)\1(\s*[:=]\s*)(["'])((?:(?!\4)[^\\\n]|\\.)*)\4/g, (all, q, name, sepr, quote, value) =>
    isSecretName(name) && value !== "" && value !== SECRET && !isLabel(name, value) ? `${q}${name}${q}${sepr}${quote}${SECRET}${quote}` : all,
  );
  return out;
}

/** Redacts a parsed JSON value by its keys, before it is printed. */
export function redactObject(value) {
  if (Array.isArray(value)) return value.map(redactObject);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (isSecretName(k) && typeof v === "string" && v !== "" && !isLabel(k, v)) out[k] = SECRET;
      else if (isSecretName(k) && v && typeof v === "object" && typeof v.value === "string") out[k] = { ...redactObject(v), value: SECRET };
      else out[k] = redactObject(v);
    }
    return out;
  }
  return value;
}

// --- Files and the manifest ------------------------------------------------------------------

export function isTextBuffer(buf) {
  return !buf.subarray(0, 8192).includes(0);
}

export function countWords(text) {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

/** One key per line, so a ledger row can cite a line. */
export function prettyJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(relative(base, full).split(sep).join("/"));
  }
  return out.sort();
}

export function buildManifest(dir, { organizations, skippedRoutes, date }) {
  const files = walk(dir)
    .filter((p) => p !== "manifest.json")
    .map((p) => {
      const buf = readFileSync(join(dir, p));
      return { path: p, sha256: sha256(buf), words: countWords(buf.toString("utf8")) };
    });
  return { date, organizations, skippedRoutes, files };
}

/** The organizations on the server that the previous manifest does not list. No manifest: none. */
export function unknownOrganizations(previous, organizations) {
  if (!previous || !Array.isArray(previous.organizations)) return [];
  const known = new Set(previous.organizations.map((o) => o.id));
  return organizations.filter((o) => !known.has(o.id));
}

/** `<org>/__catalog__/<slug>--<hash>/<rest>` becomes `<slug>/<rest>` for the media network. */
export function skillPath(rel, mediaId = MEDIA_NETWORK_ID) {
  const parts = rel.split("/");
  const org = parts[0];
  const rest = parts[1] === "__catalog__" ? [parts[2].replace(/--[0-9a-f]{6,}$/, ""), ...parts.slice(3)] : parts.slice(1);
  return org === mediaId ? rest.join("/") : ["orgs", org, ...rest].join("/");
}

/** `<org>/agents/<agentId>/instructions/AGENTS.md` becomes `<agentId>.md`. Other files go under the agent id. */
export function agentPath(rel) {
  const parts = rel.split("/");
  const agentId = parts[2];
  const rest = parts.slice(4).join("/");
  return rest === "AGENTS.md" ? `${agentId}.md` : `${agentId}/${rest}`;
}

// --- The pull --------------------------------------------------------------------------------

const CONFIG = {
  host: process.env.PARITY_SSH_HOST ?? "paperclip@2.24.213.198",
  key: process.env.PARITY_SSH_KEY ?? join(process.env.HOME ?? "", ".ssh", "id_ed25519_hostinger"),
  api: process.env.PARITY_API ?? "http://127.0.0.1:3100/api",
  starter: process.env.PARITY_STARTER ?? join(process.env.HOME ?? "", "repos", "agent-business-starter"),
  out: process.env.PARITY_OUT ?? join(ROOT, "docs", "superpowers", "parity", "snapshot"),
};
const INSTANCE = ".paperclip/instances/default";

// The script never copies these names, at any depth.
const NEVER_COPY = [
  ".credentials.json", "auth.json", "stack.env", ".env", "*.pem", "*.key", "cookie", "cookies", "Cookies",
  ".git", "node_modules", "venv*", ".venv", "__pycache__", "*-profile", "profile*", "Default",
  "*.mp4", "*.mov", "*.mkv", "*.webm", "*.wav", "*.mp3", "*.m4a", "*.ogg", "*.flac", "*.png", "*.jpg", "*.jpeg",
  "*.gif", "*.webp", "*.svgz", "*.ttf", "*.otf", "*.woff", "*.woff2", "*.onnx", "*.bin", "*.pt", "*.safetensors",
  "*.zip", "*.gz", "*.tgz", "*.tar", "*.sqlite", "*.sqlite3", "*.db", "*.pyc", "*.so", "*.log",
];
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

function sshArgs() {
  return ["-i", CONFIG.key, "-o", "BatchMode=yes", "-o", "ConnectTimeout=20"];
}

function ssh(command) {
  // The command goes in on stdin, so no layer of shell quoting can change it.
  const r = spawnSync("ssh", [...sshArgs(), CONFIG.host, "bash -l -s"], { input: command, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && !r.stdout) return `# exit ${r.status}\n${r.stderr ?? ""}`;
  return r.stdout;
}

function rsync(src, dest, extra = []) {
  mkdirSync(dest, { recursive: true });
  const args = ["-a", "-L", "-m", ...NEVER_COPY.map((p) => `--exclude=${p}`), ...extra, "-e", `ssh ${sshArgs().join(" ")}`, `${CONFIG.host}:${src}`, dest];
  const r = spawnSync("rsync", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 23 && r.status !== 24) throw new Error(`rsync ${src} failed (${r.status}): ${r.stderr}`);
}

/** Copies each text file from `from` to `to` through redact(). Binary and large files stay behind. */
function copyText(from, to, rename = (p) => p, keep = () => true) {
  if (!existsSync(from)) return 0;
  let n = 0;
  for (const rel of walk(from)) {
    if (!keep(rel)) continue;
    const buf = readFileSync(join(from, rel));
    if (buf.length > MAX_TEXT_BYTES || !isTextBuffer(buf)) continue;
    writeOut(join(to, rename(rel)), buf.toString("utf8"));
    n += 1;
  }
  return n;
}

function writeOut(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, redact(text));
}

async function get(path) {
  const res = await fetch(`${CONFIG.api}${path}`, { method: "GET", headers: { accept: "application/json" } });
  const body = await res.text();
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

function writeJson(path, value) {
  writeOut(path, prettyJson(redactObject(value)));
}

// Each name tries its routes in order. The first answer of 200 wins. Each 404 goes in the manifest.
const ORG_ROUTES = {
  agents: ["/companies/:id/agents"],
  routines: ["/companies/:id/routines"],
  skills: ["/companies/:id/skills"],
  documents: ["/companies/:id/documents", "per-issue:/issues/:issue/documents"],
  projects: ["/companies/:id/projects"],
  budgets: ["/companies/:id/budgets", "/companies/:id/budgets/overview"],
  labels: ["/companies/:id/labels"],
  plugins: ["/companies/:id/plugins", "global:/plugins"],
};

async function pullApi(out, organizations, skippedRoutes) {
  const apiDir = join(out, "api");
  const used = [];
  let globalPlugins = null;
  for (const org of organizations) {
    for (const [name, routes] of Object.entries(ORG_ROUTES)) {
      let done = false;
      for (const route of routes) {
        if (route.startsWith("global:")) {
          const path = route.slice("global:".length);
          globalPlugins ??= await get(path);
          if (globalPlugins.status === 200) {
            writeJson(join(apiDir, "plugins.json"), globalPlugins.json);
            used.push({ name, route: path, organization: "all" });
            done = true;
            break;
          }
          skippedRoutes.push({ route: path, status: globalPlugins.status });
          continue;
        }
        if (route.startsWith("per-issue:")) {
          const issues = await get(`/companies/${org.id}/issues?limit=10000`);
          if (issues.status !== 200 || !Array.isArray(issues.json)) {
            skippedRoutes.push({ route: `/companies/${org.id}/issues`, status: issues.status });
            continue;
          }
          const path = route.slice("per-issue:".length);
          const docs = await pool(issues.json, 8, async (issue) => {
            const r = await get(path.replace(":issue", issue.id));
            return r.status === 200 && Array.isArray(r.json) && r.json.length > 0 ? { issueId: issue.id, identifier: issue.identifier, title: issue.title, documents: r.json } : null;
          });
          writeJson(join(apiDir, `${name}.${org.issuePrefix}.json`), docs.filter(Boolean));
          used.push({ name, route: path, organization: org.id, issues: issues.json.length });
          done = true;
          break;
        }
        const path = route.replace(":id", org.id);
        const r = await get(path);
        if (r.status === 200) {
          writeJson(join(apiDir, `${name}.${org.issuePrefix}.json`), r.json);
          used.push({ name, route: path, organization: org.id });
          done = true;
          break;
        }
        skippedRoutes.push({ route: path, status: r.status });
      }
      if (!done) console.log(`note: no route answered for ${name} of ${org.issuePrefix}`);
    }
  }
  return used;
}

function pullAgents(stage, out) {
  rsync(`${INSTANCE}/companies/`, join(stage, "companies"), ["--include=*/", "--include=*/agents/*/instructions/**", "--exclude=*"]);
  return copyText(join(stage, "companies"), join(out, "text", "agents"), agentPath, (rel) => rel.split("/")[3] === "instructions");
}

function pullSkills(stage, out) {
  rsync(`${INSTANCE}/skills/`, join(stage, "skills"));
  return copyText(join(stage, "skills"), join(out, "text", "skills"), (rel) => skillPath(rel));
}

function pullTools(stage, out) {
  rsync("agent-business/tools/", join(stage, "agent-business-tools"));
  rsync("business-tools/", join(stage, "business-tools"), ["--include=.env.example"]);
  return (
    copyText(join(stage, "agent-business-tools"), join(out, "text", "tools", "agent-business-tools")) +
    copyText(join(stage, "business-tools"), join(out, "text", "tools", "business-tools"))
  );
}

const HOST_FILES = {
  "browsers/compose.yml": "~/browsers/compose.yml",
  "browsers/cdp-local-uploads.cjs": "~/browsers/cdp-local-uploads.cjs",
  "browsers/seller-mcp.json": "~/browsers/seller-mcp.json",
  "review-wake/review_wake.py": "~/review-wake/review_wake.py",
  "claude/settings.json": "~/.claude/settings.json",
  "codex/config.toml": "~/.codex/config.toml",
  "systemd/paperclipai.service": "~/.config/systemd/user/paperclipai.service",
};

const VENV_FREEZE = (v) =>
  `echo "## ${v}"; if ${v}/bin/python -m pip --version >/dev/null 2>&1; then ${v}/bin/python -m pip freeze; ` +
  `else ls ${v}/lib/*/site-packages | sed -n 's/\\.dist-info$//p' | sed 's/-\\([^-]*\\)$/==\\1/'; fi`;

const HOST_COMMANDS = {
  "claude-skills-and-plugins.txt": "echo '## ~/.claude/skills'; find ~/.claude/skills -mindepth 1 -maxdepth 2 -printf '%P\\n' | sort; echo '## ~/.claude/plugins'; find ~/.claude/plugins -mindepth 1 -maxdepth 3 -printf '%P\\n' | sort; echo '## ~/.codex/skills'; find ~/.codex/skills -mindepth 1 -maxdepth 2 -printf '%P\\n' | sort; echo '## ~/.codex/plugins'; find ~/.codex/plugins -mindepth 1 -maxdepth 3 -printf '%P\\n' | sort",
  "systemd/paperclipai.service.d.txt": "for f in ~/.config/systemd/user/paperclipai.service.d/*; do echo \"## $(basename $f)\"; cat \"$f\"; done",
  "crontab.txt": "crontab -l",
  "docker-ps.txt": "docker ps --no-trunc --format '{{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}\\t{{.Command}}'",
  "systemctl-user.txt": "systemctl --user list-units --all --no-pager; echo; systemctl --user list-timers --all --no-pager",
  "nproc.txt": "nproc",
  "free.txt": "free -h",
  "versions.txt":
    "echo \"claude: $(claude --version 2>&1)\"; echo \"codex: $(codex --version 2>&1)\"; echo \"node: $(node --version)\"; " +
    "echo \"ffmpeg: $(ffmpeg -version 2>&1 | head -1)\"; " +
    "echo \"playwright (video engine): $(node -p 'require(process.env.HOME + \"/business-tools/video-engine/node_modules/playwright/package.json\").version' 2>&1)\"; " +
    "echo \"ms-playwright browsers: $(ls ~/.cache/ms-playwright 2>/dev/null | tr '\\n' ' ')\"",
  "packages.txt": `${VENV_FREEZE("~/qc-venv")}; ${VENV_FREEZE("~/venv-video")}; echo '## ~/business-tools/video-engine/package.json'; cat ~/business-tools/video-engine/package.json`,
  "assets.txt":
    "echo '## size<TAB>path'; find ~/sfx-library ~/qc-models -type f -printf '%s\\t%p\\n' | sort -k2; " +
    "find ~/business-tools -path '*/node_modules' -prune -o -type f \\( -name '*.ttf' -o -name '*.otf' -o -name '*.woff' -o -name '*.woff2' \\) -printf '%s\\t%p\\n' | sort -k2",
};

function pullHost(out) {
  const hostDir = join(out, "text", "host");
  let n = 0;
  for (const [name, path] of Object.entries(HOST_FILES)) {
    writeOut(join(hostDir, name), ssh(`cat ${path}`));
    n += 1;
  }
  for (const [name, cmd] of Object.entries(HOST_COMMANDS)) {
    writeOut(join(hostDir, name), ssh(cmd));
    n += 1;
  }
  return n;
}

// The env of one fixed agent per adapter type, so env.txt changes only when the harness changes.
const ENV_AGENTS = {
  claude_local: "026d4f7b-fcc2-4d02-af93-94e742bdcadf", // the YouTube Producer
  codex_local: "dda3e133-dc09-42e9-aec7-fa16847c099a", // the DevRel Lead
};
// Values that change on each run. They read <per-run>.
const PER_RUN_NAME = /^(?:PAPERCLIP_(?:RUN|TASK|ISSUE|WAKE)_[A-Z_]*|[A-Z_]*SCRATCH[A-Z_]*|TMPDIR|TEMP|TMP)$/;

/** The lines of one adapter.invoke payload, with secrets and per-run values replaced. */
export function envLines(payload, runId) {
  const perRun = (v) => (runId ? v.split(runId).join("<run>") : v);
  const lines = [`# command: ${payload.command ?? ""}`, `# commandArgs: ${perRun(JSON.stringify(payload.commandArgs ?? []))}`];
  for (const [k, v] of Object.entries(payload.env ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (isSecretName(k)) lines.push(`${k}=${SECRET}`);
    else if (PER_RUN_NAME.test(k)) lines.push(`${k}=<per-run>`);
    else lines.push(`${k}=${perRun(typeof v === "string" ? v : JSON.stringify(v))}`);
  }
  return lines;
}

/** The env of the newest run of a fixed agent for each adapter type. Secret values read <secret>. */
async function pullEnv(out, organizations) {
  const listing = ssh(`cd ~/${INSTANCE}/data/run-logs && find . -type f -name '*.ndjson*' -printf '%T@ %P\\n' | sort -rn | head -2000`);
  const adapterOf = new Map();
  for (const org of organizations) {
    const r = await get(`/companies/${org.id}/agents`);
    if (r.status === 200 && Array.isArray(r.json)) for (const a of r.json) adapterOf.set(a.id, a.adapterType);
  }
  const newest = new Map();
  for (const line of listing.split("\n").filter(Boolean)) {
    const [, path] = line.split(" ");
    const [, agentId, file] = path.split("/");
    const type = adapterOf.get(agentId) ?? "unknown";
    const fixed = ENV_AGENTS[type];
    if (fixed && agentId !== fixed) continue;
    if (!newest.has(type)) newest.set(type, { agentId, runId: file.replace(/\.ndjson.*$/, "") });
  }
  const blocks = [];
  for (const [type, run] of [...newest].sort(([a], [b]) => a.localeCompare(b))) {
    const r = await get(`/heartbeat-runs/${run.runId}/events`);
    const invoke = Array.isArray(r.json) ? r.json.find((e) => e.eventType === "adapter.invoke") : null;
    const lines = [`## adapter ${type}, agent ${run.agentId}`];
    if (!invoke) lines.push(`# no adapter.invoke event (status ${r.status})`);
    else lines.push(...envLines(invoke.payload ?? {}, run.runId));
    blocks.push(lines.join("\n"));
  }
  writeOut(join(out, "text", "host", "env.txt"), `${blocks.join("\n\n")}\n`);
  return newest.size;
}

function pullStarter(out) {
  const to = join(out, "text", "starter");
  const deploy = copyText(join(CONFIG.starter, "deploy"), join(to, "deploy"), (p) => p, (rel) => !/(^|\/)(test_[^/]*|node_modules\/.*)$/.test(rel));
  const plugins = copyText(
    join(CONFIG.starter, "plugins"),
    join(to, "plugins"),
    (p) => p,
    (rel) => !rel.includes("node_modules/") && (/(^|\/)README\.md$/.test(rel) || /^[^/]+\/package\.json$/.test(rel) || /^[^/]+\/src\/manifest\.ts$/.test(rel) || /^[^/]+\/migrations\/[^/]+\.sql$/.test(rel)),
  );
  return deploy + plugins;
}

async function main() {
  const accept = process.argv.includes("--accept-new-organizations");
  const orgs = await get("/companies");
  if (orgs.status !== 200 || !Array.isArray(orgs.json)) {
    console.error(`GET ${CONFIG.api}/companies answered ${orgs.status}. Open the tunnel first.`);
    process.exit(1);
  }
  const organizations = orgs.json.map((o) => ({ id: o.id, prefix: o.issuePrefix, name: o.name, status: o.status }));
  const previousPath = join(CONFIG.out, "manifest.json");
  const previous = existsSync(previousPath) ? JSON.parse(readFileSync(previousPath, "utf8")) : null;
  const unknown = unknownOrganizations(previous, organizations);
  if (unknown.length > 0 && !accept) {
    console.error("The server has organizations that manifest.json does not list:");
    for (const o of unknown) console.error(`  ${o.id} ${o.prefix} ${o.name} (${o.status})`);
    console.error("Read them, then run again with --accept-new-organizations.");
    process.exit(1);
  }

  const stage = mkdtempSync(join(tmpdir(), "parity-stage-"));
  const out = `${CONFIG.out}.tmp-${process.pid}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const skippedRoutes = [];
  try {
    const counts = {};
    writeJson(join(out, "api", "organizations.json"), orgs.json);
    const used = await pullApi(out, orgs.json, skippedRoutes);
    counts.agents = pullAgents(stage, out);
    counts.skills = pullSkills(stage, out);
    counts.tools = pullTools(stage, out);
    counts.host = pullHost(out);
    counts.envRuns = await pullEnv(out, orgs.json);
    counts.starter = pullStarter(out);
    const manifest = buildManifest(out, { organizations, skippedRoutes, date: new Date().toISOString() });
    manifest.routes = used;
    writeFileSync(join(out, "manifest.json"), prettyJson(manifest));
    rmSync(CONFIG.out, { recursive: true, force: true });
    mkdirSync(dirname(CONFIG.out), { recursive: true });
    renameSync(out, CONFIG.out);
    const bytes = manifest.files.reduce((s, f) => s + statSync(join(CONFIG.out, f.path)).size, 0);
    console.log(`snapshot: ${manifest.files.length} files, ${bytes} bytes, ${organizations.length} organizations`);
    console.log(`counts: ${JSON.stringify(counts)}`);
    console.log(`routes used: ${used.length}, routes skipped: ${skippedRoutes.length}`);
    for (const s of skippedRoutes) console.log(`  skipped ${s.route} (${s.status})`);
    if (unknown.length > 0) console.log(`accepted new organizations: ${unknown.map((o) => o.prefix).join(", ")}`);
  } catch (err) {
    rmSync(out, { recursive: true, force: true });
    throw err;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
