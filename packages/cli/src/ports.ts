import { createServer } from "node:net";

export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** The preferred port when free, else the first free one above it within `span`. */
export async function findFreePort(preferred: number, span = 100): Promise<number> {
  for (let port = preferred; port <= preferred + span; port += 1) if (await isPortFree(port)) return port;
  throw new Error(`No free port between ${preferred} and ${preferred + span}.`);
}
