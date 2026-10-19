import { createConnection, createServer } from "node:net";

/** Can this process bind the port on `host`? */
function canBind(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** Is someone answering on the port already? */
function somethingListens(port: number, host: string, timeoutMs = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host });
    socket.unref();
    socket.setTimeout(timeoutMs);
    const done = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/**
 * Free means nothing is answering there and this process can have it. The connect probe is not redundant: the
 * children bind every address, and on macOS SO_REUSEADDR (which libuv sets on every bind) lets a second process bind
 * loopback over a wildcard socket, so a bind probe alone calls a busy port free and `onboard` hands the supervisor a
 * port its own child cannot listen on.
 */
export async function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  if (await somethingListens(port, host)) return false;
  return canBind(port, host);
}

/** The preferred port when free, else the first free one above it within `span`. */
export async function findFreePort(preferred: number, span = 100): Promise<number> {
  for (let port = preferred; port <= preferred + span; port += 1) if (await isPortFree(port)) return port;
  throw new Error(`No free port between ${preferred} and ${preferred + span}.`);
}
