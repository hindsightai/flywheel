import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { findFreePort, isPortFree } from "../src/ports";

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

/**
 * The API server binds every address, which is what `pnpm dev` and a real install both do. On macOS, SO_REUSEADDR
 * lets a second process bind 127.0.0.1 over that wildcard socket without complaint, so a bind probe alone reports a
 * busy port free — and `onboard` would hand the supervisor a port its own child cannot have.
 */
test("a port held by a wildcard listener is not free, even where binding loopback over it would succeed", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as { port: number }).port;
  assert.equal(await isPortFree(port), false);
  assert.notEqual(await findFreePort(port, 5), port);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.equal(await isPortFree(port), true);
});
