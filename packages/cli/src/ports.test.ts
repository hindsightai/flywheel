import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { findFreePort, isPortFree } from "./ports";

test("isPortFree is false while something listens and true after it closes", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  assert.equal(await isPortFree(port), false);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.equal(await isPortFree(port), true);
});

test("findFreePort starts at the preferred port and walks upward", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const taken = (server.address() as { port: number }).port;
  const found = await findFreePort(taken, 5);
  assert.notEqual(found, taken);
  assert.ok(found > taken && found <= taken + 5);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
