import { isDeepStrictEqual } from "node:util";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contractingMigrations, contractSinceFor, withRelease } from "./release.mjs";

const manifest = "packages/cli/package.json";
const migrations = "packages/db/migrations";
const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const release = /^\d+\.\d+\.\d+(?:-next\.\d+)?$/;

// next builds are untagged. Only a successful publication advances this baseline.
export function nextManifest(version, notes, previous, published, candidate, readSql) {
  if (!release.test(version) || !release.test(previous?.version) || !previous.flywheel ||
      (previous.flywheel.contractSince !== undefined && !release.test(previous.flywheel.contractSince))) {
    throw new Error("Invalid next release metadata");
  }
  if (!published.length || !isDeepStrictEqual(published, candidate.slice(0, published.length))) {
    throw new Error("Published migration journal is not a prefix of the candidate");
  }
  const added = candidate.slice(published.length).map(entry => entry.tag + ".sql");
  const contracts = contractingMigrations(added, readSql);
  const contractSince = contractSinceFor(previous, version, contracts.length > 0);
  return JSON.parse(withRelease(read(manifest), version, notes, { contractSince }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prior = process.argv[2];
  const pkg = nextManifest(process.env.NEXT_VERSION, JSON.parse(process.env.NEXT_NOTES),
    json(prior + "/package.json"), json(prior + "/dist/migrations/meta/_journal.json").entries,
    json(migrations + "/meta/_journal.json").entries, file => read(migrations + "/" + file));
  const text = JSON.stringify(pkg);
  writeFileSync(manifest, text + "\n");
  appendFileSync(process.env.GITHUB_OUTPUT, "manifest=" + text + "\n");
}
