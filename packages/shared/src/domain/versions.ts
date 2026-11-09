/**
 * The order of Hindsight OS versions. The CLI has the same rule in packages/cli/src/version.ts. The server cannot
 * import the CLI package, so the rule is here too, with the same tests.
 */

/** Negative when a is older than b. A pre-release (`-next.N`) is older than the same version without it. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    if (!/^\d+\.\d+\.\d+(-next\.\d+)?$/.test(v)) throw new Error(`Not a version: ${v}`);
    const [core, pre] = v.split("-", 2);
    const nums = core!.split(".").map(Number);
    const preNum = pre === undefined ? Number.POSITIVE_INFINITY : Number(pre.split(".").at(-1));
    return [...nums, preNum];
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

/** True when a is newer than b. False when either is not a version, such as `development`. */
export function isNewerVersion(a: string, b: string): boolean {
  try {
    return compareVersions(a, b) > 0;
  } catch {
    return false;
  }
}
