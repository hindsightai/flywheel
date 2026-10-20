import { createHash } from "node:crypto";
import { stableStringify } from "@hindsight-os/shared";

/**
 * What an approval is signed over: the exact arguments the operator saw, order-independent. It is here and not in
 * `packages/shared` because `packages/shared` is re-exported into the browser bundle (`transpilePackages`, no
 * build, 110 importing files in `apps/web/src`), and `node:crypto` in that graph breaks the web build. The
 * canonicalisation itself is shared, so there is still exactly one of those.
 */
export function canonicalArgumentsHash(args: Record<string, unknown>): string {
  return createHash("sha256").update(stableStringify(args)).digest("hex");
}

/** What a trust rule pins. A changed description is a changed tool: the model reads the description too. */
export function toolVersionHash(tool: { name: string; description: string; inputSchema: unknown }): string {
  return createHash("sha256").update(stableStringify({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })).digest("hex");
}
