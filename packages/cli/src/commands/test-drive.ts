import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as p from "@clack/prompts";
import type { Command } from "commander";
import pc from "picocolors";
import { openUrl } from "../browser";
import { readConfig } from "../config";
import { instancePaths } from "../home";
import { runOnboard } from "./onboard";
import { httpAnswers, runStart, webUrl } from "./start";

export interface TestDriveOptions {
  companyName: string | undefined;
  ceoName: string | undefined;
  harness: string | undefined;
  dataDir: string | undefined;
  browser?: boolean | undefined;
}

export interface TestDriveDeps {
  onboard: (o: { home: string }) => Promise<void>;
  /** Starts the instance alongside this process and resolves when the web app answers. */
  start: (o: { home: string }) => Promise<{ webUrl: string }>;
  api: (method: string, path: string, body?: unknown) => Promise<unknown>;
  openBrowser: (url: string) => Promise<boolean>;
  say: (line: string) => void;
}

const freshDataDir = () => mkdtempSync(join(tmpdir(), "hindsight-os-test-drive-"));

/** Everything a test drive would otherwise ask for, answered: a throwaway directory, a name, and the signed-in agent. */
export function resolveTestDrive(o: TestDriveOptions, detected: { recommended: string | null }): { companyName: string; ceoName: string; harness: string; dataDir: string } {
  const harness = o.harness ?? detected.recommended;
  if (!harness) throw new Error("No coding agent on this computer is signed in, so there is nothing to run a CEO on. Run `hindsight-os doctor` to see what each one needs, or name one with --harness.");
  return { companyName: o.companyName?.trim() || "Test Company", ceoName: o.ceoName?.trim() || "CEO", harness, dataDir: o.dataDir ?? freshDataDir() };
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

/**
 * The whole install, in one command and with no questions: a data directory of its own, `onboard` with every default,
 * a start, and then exactly the three calls the wizard's Finish makes — create the company, read what this computer
 * can run an agent on, finish onboarding — and the browser on the first task. Nothing outside the data directory is
 * touched, and the directory is printed so it can be removed afterwards.
 */
export async function runTestDrive(o: TestDriveOptions, deps: TestDriveDeps): Promise<void> {
  const dataDir = o.dataDir ?? freshDataDir();
  deps.say(pc.dim(`Data directory: ${dataDir} (kept after exit)`));
  await deps.onboard({ home: dataDir });
  const { webUrl } = await deps.start({ home: dataDir });

  const companies = (await deps.api("GET", "/api/v1/companies")) as { items: { slug: string }[] };
  const existing = companies.items[0];
  if (existing) {
    // A second run of the same data directory: onboarding already happened, so it is opened rather than repeated.
    deps.say(`Using the company ${pc.cyan(existing.slug)} this directory already has.`);
    const url = `${webUrl}/c/${existing.slug}/overview`;
    if (o.browser !== false) await deps.openBrowser(url);
    else deps.say(`Ready at ${pc.cyan(url)}`);
    return;
  }

  const name = o.companyName?.trim() || "Test Company";
  const company = (await deps.api("POST", "/api/v1/companies", { name, slug: slugify(name) })) as { id: string; slug: string };
  const harnesses = (await deps.api("GET", `/api/v1/instance/harnesses?companyId=${company.id}`)) as { recommended: string | null; items: { kind: string; label?: string; status: string; adapter: boolean }[] };
  const picked = resolveTestDrive({ ...o, dataDir }, harnesses);
  const chosen = harnesses.items.find((h) => h.kind === picked.harness);
  if (!chosen) throw new Error(`This instance cannot run an agent on ${picked.harness}. Run \`hindsight-os doctor\` to see what it can run.`);
  if (!chosen.adapter) throw new Error(`${chosen.label ?? picked.harness} is on this computer, but agents cannot be run on it yet. Run \`hindsight-os doctor\` to see which ones they can.`);
  if (chosen.status !== "ready") {
    throw new Error(`${chosen.label ?? picked.harness} is ${chosen.status === "needs_login" ? "not signed in" : "installed, but did not answer the sign-in check"}. Run \`hindsight-os doctor\` for the one thing it needs.`);
  }
  const result = (await deps.api("POST", `/api/v1/companies/${company.id}/onboarding`, {
    harness: { kind: picked.harness },
    // Blank means "CEO", which is what the server would have used anyway; the flag exists only to override it.
    ceoName: picked.ceoName === "CEO" ? "" : picked.ceoName,
  })) as { task: { identifier: string }; ceo: { name: string } };
  deps.say(`Created ${pc.cyan(name)} with ${pc.cyan(result.ceo.name)} on ${pc.cyan(picked.harness)}; first task ${pc.cyan(result.task.identifier)}.`);
  const url = `${webUrl}/c/${company.slug}/tasks/${result.task.identifier}`;
  if (o.browser === false) deps.say(`Ready at ${pc.cyan(url)}`);
  else if (await deps.openBrowser(url)) deps.say(`Opened ${pc.cyan(url)}`);
  else deps.say(`Open ${pc.cyan(url)}`);
}

/** The API of the instance this test drive started: its port comes from the configuration it just wrote. */
function apiFor(dataDir: () => string): TestDriveDeps["api"] {
  return async (method, path, body) => {
    const port = readConfig(instancePaths(dataDir(), "default"))?.server.port;
    if (!port) throw new Error("The instance wrote no configuration, so there is nothing to talk to.");
    const res = await fetch(`http://127.0.0.1:${port}${path}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`The instance answered ${res.status} to ${method} ${path}. ${res.status >= 500 ? "Its log is in the data directory above." : ""}`.trim());
    return res.status === 204 ? undefined : await res.json();
  };
}

export function registerTestDriveCommand(program: Command): void {
  program
    .command("test-drive")
    .description("Set up a throwaway instance in its own directory with a company, a CEO, and a first task, and open it")
    .option("-d, --data-dir <path>", "data directory to create or reuse")
    .option("--company-name <name>", "company name", "Test Company")
    .option("--ceo-name <name>", "CEO name", "CEO")
    .option("--harness <kind>", "claude_local | codex_local (default: the one that is signed in)")
    .option("--no-browser", "do not open the browser")
    .action(async (opts: { dataDir?: string; companyName: string; ceoName: string; harness?: string; browser: boolean }) => {
      p.intro(pc.bgCyan(pc.black(" hindsight-os test-drive ")));
      // The data directory is decided once, here, so `onboard`, `start` and the API calls all read the same instance.
      const home = opts.dataDir ?? freshDataDir();
      await runTestDrive(
        { companyName: opts.companyName, ceoName: opts.ceoName, harness: opts.harness, dataDir: home, browser: opts.browser },
        {
          // Every default, no questions, no service: nothing is registered to start at login by a test drive.
          onboard: ({ home: dir }) => runOnboard({ instanceId: "default", yes: true, service: false, browser: false, start: false, env: { ...process.env, HOS_HOME: dir } }),
          start: async ({ home: dir }) => {
            const paths = instancePaths(dir, "default");
            const config = readConfig(paths);
            if (!config) throw new Error(`Onboarding wrote no configuration in ${dir}.`);
            // runStart never resolves while the instance runs, so it runs alongside and the web app is waited for.
            // Its own SIGINT and SIGTERM handlers stop the children in order, so Ctrl-C needs nothing from here.
            void runStart({ instance: "default", foreground: true }, { paths, config }).catch((err: unknown) => {
              console.error(err instanceof Error ? err.message : String(err));
              process.exit(1);
            });
            // The same spelling the web child was started with; see webUrl in ./start for why it is not 127.0.0.1.
            const url = webUrl(config.web.port);
            // The first start of a bundled memory service resolves several GB of wheels; the wait matches `onboard`'s.
            const deadline = Date.now() + 20 * 60 * 1000;
            while (Date.now() < deadline) {
              if (await httpAnswers(`${url}/`)) return { webUrl: url };
              await new Promise((r) => setTimeout(r, 1000));
            }
            throw new Error(`It did not finish starting within 20 minutes. ${paths.logs}/supervisor.log says what it was doing.`);
          },
          api: apiFor(() => home),
          openBrowser: openUrl,
          say: (line) => p.log.message(line),
        },
      );
      p.outro(`Press Ctrl-C to stop. Remove it afterwards with: hindsight-os uninstall --purge --yes (HOS_HOME=${home})`);
      // The supervisor started above keeps this process alive; Ctrl-C reaches it and shuts its children down in order.
      await new Promise(() => {});
    });
}
