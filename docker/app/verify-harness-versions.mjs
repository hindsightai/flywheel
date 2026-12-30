// The release job runs this inside each published image on its native architecture.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = "/opt/harness/node_modules";
const packages = JSON.parse(readFileSync("/opt/harness/package.json", "utf8")).dependencies;
const versions = {};
for (const name of Object.keys(packages)) {
  const pkg = JSON.parse(readFileSync(join(root, name, "package.json"), "utf8"));
  const entries = typeof pkg.bin === "string" ? [name.split("/").at(-1)] : Object.keys(pkg.bin);
  if (entries.length !== 1) throw new Error(`Expected one executable from ${name}`);
  const output = execFileSync(join(root, ".bin", entries[0]), ["--version"], { encoding: "utf8", timeout: 10_000 });
  if (!output.trim().split(/\s+/).includes(pkg.version)) throw new Error(`${name} did not report package version ${pkg.version}`);
  versions[name] = pkg.version;
}
if (!Object.keys(versions).length) throw new Error("No harnesses installed");
console.log(JSON.stringify(versions));
