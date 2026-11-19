import { cpSync, lstatSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** What the bundle leaves out of the media toolkit: what a build or a test run made. */
const SKIP = new Set(["node_modules", "build", "out", "__pycache__"]);

/**
 * Copies packages/media-toolkit into the CLI's dist for the npm package. npm's packer drops symbolic links, so each
 * link is left out and listed in SYMLINKS.json, and `hindsight-os media install` makes it again. COMMIT holds the
 * commit the toolkit came from. Answers the number of links.
 *
 * @param {string} source
 * @param {string} dest
 * @param {string | null} commit
 */
export function bundleToolkit(source, dest, commit) {
  rmSync(dest, { recursive: true, force: true });
  const links = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (SKIP.has(name)) continue;
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) links.push({ path: relative(source, path).split(sep).join("/"), target: readlinkSync(path) });
      else if (stat.isDirectory()) walk(path);
    }
  };
  walk(source);
  cpSync(source, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => {
      const parts = relative(source, path).split(sep);
      return !parts.some((part) => SKIP.has(part)) && !(path !== source && lstatSync(path).isSymbolicLink());
    },
  });
  links.sort((a, b) => a.path.localeCompare(b.path));
  writeFileSync(join(dest, "SYMLINKS.json"), `${JSON.stringify(links, null, 2)}\n`);
  writeFileSync(join(dest, "COMMIT"), `${commit ?? "unknown"}\n`);
  return links.length;
}
