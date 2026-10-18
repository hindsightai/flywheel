#!/usr/bin/env node
// Prints whether Hindsight is reachable and, if not, how to start it.

// Walks cause chains and AggregateErrors so the reason is "connect ECONNREFUSED ..." rather than undici's "fetch failed".
// Mirrors describeError in packages/shared (kept inline: this script runs without a build step).
function describe(err) {
  if (err instanceof AggregateError && err.errors.length > 0) return err.errors.map(describe).join("; ");
  if (err instanceof Error) {
    if (err.cause !== undefined && err.cause !== null) return describe(err.cause);
    return err.message || err.code || err.name;
  }
  return String(err);
}

const url = process.env.HOS_HINDSIGHT_URL ?? "http://localhost:8888";
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 2000);
try {
  const res = await fetch(new URL("/health", url), { signal: controller.signal });
  if (res.ok) {
    console.log(`Hindsight is reachable at ${url}`);
    process.exit(0);
  }
  console.log(`Hindsight at ${url} answered ${res.status}. It is running but unhealthy (database down?).`);
} catch (err) {
  console.log(`Hindsight is not reachable at ${url} (${err.name === "AbortError" ? "timed out after 2s" : describe(err)}).`);
} finally {
  clearTimeout(timer);
}
console.log(`
To start Hindsight from the sibling checkout:

  pnpm hindsight:dev

The app runs without it; the web shell shows a banner until it is up.`);
process.exit(process.argv.includes("--strict") ? 1 : 0);
