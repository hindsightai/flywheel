import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * A plugin's static UI, served from its own directory and nowhere else.
 *
 * Isolation rule 2. Two things are enforced here and tested by breaking them:
 *
 *   - **The path stays inside the plugin's `ui` directory.** The request path is resolved against that
 *     directory and refused unless the result still starts with it — `..`, an absolute path, a symlink out,
 *     and a percent-encoded dot all end up outside and are all answered 404, never with the file. The same
 *     404 for a file that does not exist, because "this path is forbidden" and "this path is nothing" are
 *     the same answer to somebody probing.
 *   - **`Content-Security-Policy: default-src 'self'`, with no inline script.** A plugin's page may load its
 *     own scripts and styles from its own directory and nothing from anywhere else — not a CDN, not the
 *     host's API through a cross-origin fetch, not an inline handler. The bridge is the only way to the host,
 *     and it is a same-origin `fetch` to `/api/v1/plugins/…`.
 */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export const PLUGIN_UI_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";

/**
 * Resolve a requested file inside a directory, or null when it would land outside.
 *
 * Exported so the traversal test can hit it directly with every spelling of "outside" rather than only the
 * ones a URL happens to encode.
 */
export function resolveInside(uiDir: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const root = resolve(uiDir);
  const target = resolve(root, decoded.replace(/^\/+/, ""));
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

export interface PluginUiDeps {
  /** The `ui` directory of an enabled plugin, or null when it has none or is not installed. */
  uiDirFor(pluginKey: string): Promise<string | null>;
}

export function pluginUiRoutes(deps: PluginUiDeps) {
  const app = new Hono<AppEnv>();
  app.get("/_plugins/:pluginKey/ui/*", async (c) => {
    const pluginKey = c.req.param("pluginKey");
    const uiDir = await deps.uiDirFor(pluginKey);
    if (!uiDir) return c.notFound();
    const rest = c.req.path.slice(`/_plugins/${pluginKey}/ui/`.length) || "index.html";
    const target = resolveInside(uiDir, rest);
    if (!target) return c.notFound();
    let real: string;
    try {
      // The resolved path is checked, then the *real* path is checked again: a symlink inside the directory
      // that points outside it resolves inside on paper and outside on disk.
      const { realpath } = await import("node:fs/promises");
      real = await realpath(target);
    } catch {
      return c.notFound();
    }
    const realRoot = await (await import("node:fs/promises")).realpath(resolve(uiDir)).catch(() => null);
    if (!realRoot || (real !== realRoot && !real.startsWith(realRoot + sep))) return c.notFound();
    const info = await stat(real).catch(() => null);
    if (!info || !info.isFile()) return c.notFound();
    const body = await readFile(real);
    c.header("content-type", TYPES[extname(real).toLowerCase()] ?? "application/octet-stream");
    c.header("content-security-policy", PLUGIN_UI_CSP);
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "same-origin");
    c.header("cache-control", "no-cache");
    return c.body(body);
  });
  return app;
}
