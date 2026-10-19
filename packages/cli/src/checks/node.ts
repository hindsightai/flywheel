import type { Check } from "./types";

const MINIMUM = [22, 19, 0] as const;
export const MINIMUM_NODE = `${MINIMUM[0]}.${MINIMUM[1]}`;

function tooOld(version: string): boolean {
  const parts = version.replace(/^v/, "").split(".").map(Number);
  for (const [i, want] of MINIMUM.entries()) {
    const have = parts[i] ?? 0;
    if (have !== want) return have < want;
  }
  return false;
}

/** The one thing that has to be true before anything else can be: the Node this is running on. */
export const nodeCheck: Check = async (ctx) => {
  const version = ctx.nodeVersion;
  if (tooOld(version)) {
    return [{ name: "Node", status: "fail", message: `Node ${version}; Hindsight OS needs ${MINIMUM_NODE} or newer`, fix: "Install Node 22 LTS from https://nodejs.org and run this again" }];
  }
  return [{ name: "Node", status: "pass", message: version }];
};
