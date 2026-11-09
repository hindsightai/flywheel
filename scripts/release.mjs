#!/usr/bin/env node
/**
 * Makes a release of the CLI package on this machine. It does not publish. A pushed tag starts the release workflow.
 *
 *   node scripts/release.mjs <major|minor|patch|next|first>
 *
 * `first` releases the version that package.json holds, as it is. It works only when no release tag exists.
 *
 * It refuses a dirty tree. It reads the release notes of the new version from packages/cli/RELEASE_NOTES.md, and
 * refuses when that file has no section for it. It writes `version` and `releaseNotes` into packages/cli/package.json,
 * so `npm view` shows the notes before a download. It writes `hindsightOs.contractSince`: the newest release whose
 * migrations contract the schema. A migration added since the last release with a `-- contract:` first line makes it
 * this release. Otherwise the value of the previous release stays. `rollback --keep-data` refuses to go back to a
 * version older than it. The last release is the newest `v*` tag that HEAD contains, so each release must be on the
 * history of the next one. A release from a side branch is not seen. It commits, tags `v<version>`, and prints the push command.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTRACT_LINE, FIRST_RELEASED_MIGRATION, migrationNumber } from "./check-migrations.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageFile = join(root, "packages", "cli", "package.json");
const notesFile = join(root, "packages", "cli", "RELEASE_NOTES.md");
const MIGRATIONS = "packages/db/migrations";
const PACKAGE_PATH = "packages/cli/package.json";

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-next\.(\d+))?$/;
const KINDS = ["major", "minor", "patch", "next", "first"];

/**
 * The version after `current`. A pre-release is `<x.y.z>-next.<n>`. `next` counts up a pre-release, or starts one for
 * the next minor version. `major`, `minor` and `patch` release a pre-release as its own version when it is of that
 * kind, as semver does. Otherwise they bump the version.
 */
export function nextVersion(current, kind) {
  const m = VERSION.exec(current);
  if (!m) throw new Error(`Not a version: ${current}`);
  if (!KINDS.includes(kind) || kind === "first") throw new Error(`The kind must be major, minor, patch or next, not ${kind}`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const pre = m[4] === undefined ? null : Number(m[4]);
  if (kind === "next") return pre === null ? `${major}.${minor + 1}.0-next.0` : `${major}.${minor}.${patch}-next.${pre + 1}`;
  if (kind === "major") return pre !== null && minor === 0 && patch === 0 ? `${major}.0.0` : `${major + 1}.0.0`;
  if (kind === "minor") return pre !== null && patch === 0 ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`;
  return pre !== null ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch + 1}`;
}

/**
 * The version this release makes. `first` keeps the version in package.json, and refuses when a release exists. Each
 * other kind is `nextVersion`. `tag` is the last release tag, or null.
 */
export function releaseVersion(current, kind, tag) {
  if (kind !== "first") return nextVersion(current, kind);
  if (tag) throw new Error(`The release ${tag} exists. Use major, minor, patch or next.`);
  return current;
}

/**
 * The lines of the section `## <version>` in the release notes file. A leading `- ` or `* ` is removed. Blank lines
 * are left out. It throws when the section is missing or holds no line.
 */
export function notesFor(file, version) {
  const lines = readFileSync(file, "utf8").split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start === -1) throw new Error(`${file} has no section for ${version}. Add a section that starts "## ${version}".`);
  const notes = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    const text = line.trim().replace(/^[-*]\s+/, "");
    if (text) notes.push(text);
  }
  if (notes.length === 0) throw new Error(`The section for ${version} is empty in ${file}. Write one line for each change a person can see.`);
  return notes;
}

/**
 * The text of package.json with the new version and notes. `contractSince` sets `hindsightOs.contractSince`, and null
 * removes it. Every other line stays as it was.
 */
export function withRelease(text, version, notes, { contractSince = null } = {}) {
  const versionLine = /^( *)"version": "[^"]*",\n/m;
  const indent = versionLine.exec(text)?.[1];
  if (indent === undefined) throw new Error('package.json has no "version" line');
  const withoutNotes = withContractSince(text.replace(/^ *"releaseNotes": .*\n/m, ""), contractSince);
  const result = withoutNotes.replace(versionLine, `${indent}"version": ${JSON.stringify(version)},\n${indent}"releaseNotes": ${JSON.stringify(notes)},\n`);
  const parsed = JSON.parse(result);
  if (parsed.version !== version) throw new Error(`package.json would hold version ${parsed.version}, not ${version}. Check its "version" line.`);
  if (JSON.stringify(parsed.releaseNotes) !== JSON.stringify(notes)) throw new Error("package.json would not hold the release notes. Check its \"releaseNotes\" line.");
  if ((parsed.hindsightOs?.contractSince ?? null) !== contractSince) throw new Error(`package.json would not hold hindsightOs.contractSince ${contractSince}. Check its "hindsightOs" line.`);
  return result;
}

/** Sets or removes `contractSince` in the one-line `hindsightOs` object. The object keeps its order and its one line. */
function withContractSince(text, contractSince) {
  const line = /^( *)"hindsightOs": (\{.*\})(,?)$/m;
  const m = line.exec(text);
  if (!m) {
    if (/^ *"hindsightOs": \{/m.test(text)) throw new Error("In package.json the hindsightOs object is not on one line. Put it on one line, and run the release again.");
    if (contractSince) throw new Error('package.json has no "hindsightOs" line, so the release cannot record the last change to the schema');
    return text;
  }
  const { contractSince: _old, ...rest } = JSON.parse(m[2]);
  const field = contractSince ? { ...rest, contractSince } : rest;
  const inline = `{ ${Object.entries(field).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(", ")} }`;
  return text.replace(line, `${m[1]}"hindsightOs": ${inline}${m[3]}`);
}

/**
 * The newest release whose migrations contract the schema: this one when `contracts`, else the value in the previous
 * release's package.json. Null when no release ever did.
 */
export function contractSinceFor(previousPackage, version, contracts) {
  if (contracts) return version;
  const since = previousPackage?.hindsightOs?.contractSince;
  return typeof since === "string" && since ? since : null;
}

/**
 * The newest release tag that HEAD contains, or null when there is none. The release commits and tags on one line of
 * history, so this tag is the release before the new one.
 */
export function lastTag(git) {
  try {
    return git(["describe", "--tags", "--abbrev=0", "--match", "v*"]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * The migration files added since `tag`. `contractSinceFor` carries an older change forward, so the last tag of any
 * kind is enough. A rename counts as an add. With no tag, every migration counts. `git` runs a git command and
 * returns its output.
 */
export function addedMigrations(git, tag) {
  const out = tag ? git(["diff", "--name-only", "--no-renames", "--diff-filter=A", tag, "HEAD", "--", MIGRATIONS]) : git(["ls-files", MIGRATIONS]);
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.endsWith(".sql"));
}

/** The CLI's package.json as `tag` holds it. Null with no tag, or when the tag has no such file. */
export function taggedPackage(git, tag) {
  if (!tag) return null;
  try {
    return JSON.parse(git(["show", `${tag}:${PACKAGE_PATH}`]));
  } catch {
    return null;
  }
}

/** The names of the files in `paths` that contract the schema. Files up to 0055 never count. `read` returns a file's text. */
export function contractingMigrations(paths, read) {
  return paths
    .map((path) => path.split("/").pop())
    .filter((name, i) => (migrationNumber(name) ?? 0) >= FIRST_RELEASED_MIGRATION && CONTRACT_LINE.test(read(paths[i]).split("\n", 1)[0].trim()));
}

/** Throws when the tag `v<version>` exists. `exists` runs a git command and says whether it succeeded. */
export function assertNewTag(version, exists) {
  if (exists(["rev-parse", "-q", "--verify", `refs/tags/v${version}`])) throw new Error(`The tag v${version} exists. Delete it, or make a later version.`);
}

function git(args) {
  // A failed command throws with its own message, so git's stderr stays off the screen.
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function gitSucceeds(args) {
  try {
    execFileSync("git", args, { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2];
  if (!KINDS.includes(kind)) {
    console.error("Usage: node scripts/release.mjs <major|minor|patch|next|first>");
    process.exit(1);
  }
  if (git(["status", "--porcelain"]).trim()) {
    console.error("The working tree has changes. Commit them first, then run the release again.");
    process.exit(1);
  }
  const current = JSON.parse(readFileSync(packageFile, "utf8")).version;
  const tag = lastTag(git);
  let version;
  try {
    version = releaseVersion(current, kind, tag);
    assertNewTag(version, gitSucceeds);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  let notes;
  try {
    notes = notesFor(notesFile, version);
  } catch (error) {
    console.error(error.message);
    console.error(`Write the release notes for ${version} in packages/cli/RELEASE_NOTES.md, commit them, and run the release again.`);
    process.exit(1);
  }
  const contracting = contractingMigrations(addedMigrations(git, tag), (path) => readFileSync(join(root, path), "utf8"));
  if (contracting.length > 0) console.log(`${version} contracts the schema in ${contracting.join(", ")}. \`hindsight-os rollback --keep-data\` refuses to go back from it to an older version.`);
  const packageText = readFileSync(packageFile, "utf8");
  // The value comes from the last release, so a hand edit of package.json since then does not change it.
  const contractSince = contractSinceFor(taggedPackage(git, tag), version, contracting.length > 0);
  writeFileSync(packageFile, withRelease(packageText, version, notes, { contractSince }));
  git(["add", packageFile]);
  git(["commit", "-m", `release: v${version}`]);
  git(["tag", "-a", `v${version}`, "-m", `v${version}`]);
  console.log(`Made the commit and the tag v${version}. Nothing is published yet.`);
  console.log("To publish, push both:");
  console.log(`  git push origin HEAD v${version}`);
}
