#!/usr/bin/env node
/**
 * Publishes the CLI tarball once. The publish job of .github/workflows/release.yml runs it.
 *
 *   node scripts/publish-package.mjs <tarball> <version>
 *
 * A re-run of a workflow gives the same version again. The registry refuses a second publish of a version with 409.
 * So the script asks the registry first. When the registry has that exact version, it skips the publish and says so.
 * When two runs publish at the same time, the second gets 409. The script then asks the registry again, and skips
 * only when the registry has the version. Any other error fails the job.
 *
 * A pre-release goes to the `next` channel. Every other version goes to `latest`.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The dist-tag of a version. */
export function channelOf(version) {
  return /-next\.\d+$/.test(version) ? "next" : "latest";
}

/** True when `npm view <name>@<version> version` shows that the registry has the version. */
export function registryHas(run, name, version) {
  const view = run("npm", ["view", `${name}@${version}`, "version"]);
  if (view.code === 0) return view.stdout.trim().split(/\s+/).includes(version);
  // The registry answers 404 for a package that has no version yet.
  if (/E404|404 Not Found/.test(view.stderr)) return false;
  throw new Error(`npm view ${name}@${version} failed:\n${view.stderr}`);
}

/**
 * Publishes `tarball` as `name@version`, or skips when the registry has that version. Returns "published" or
 * "skipped". `run(command, args)` returns { code, stdout, stderr }. `log` prints one line.
 */
export function publishOnce({ run, log, name, version, tarball }) {
  if (registryHas(run, name, version)) {
    log(`The registry has ${name}@${version}. The publish is skipped.`);
    return "skipped";
  }
  const tag = channelOf(version);
  const publish = run("npm", ["publish", tarball, "--tag", tag, "--loglevel=error"]);
  if (publish.code === 0) {
    log(`Published ${name}@${version} to the ${tag} channel.`);
    return "published";
  }
  if (/E409|Cannot publish over existing version/.test(publish.stderr) && registryHas(run, name, version)) {
    log(`Another run published ${name}@${version}. The publish is skipped.`);
    return "skipped";
  }
  throw new Error(`npm publish ${tarball} failed:\n${publish.stderr}`);
}

function run(command, args) {
  const r = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (r.error) throw r.error;
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [tarball, version] = process.argv.slice(2);
  if (!tarball || !version) {
    console.error("Usage: node scripts/publish-package.mjs <tarball> <version>");
    process.exit(1);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const { name } = JSON.parse(readFileSync(join(root, "packages", "cli", "package.json"), "utf8"));
  try {
    publishOnce({ run, log: (line) => console.log(line), name, version, tarball });
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
