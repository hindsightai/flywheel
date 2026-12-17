import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The two shipped examples, by key and directory.
 *
 * They are also the integration tests: the host installs each from its directory, enables it, runs its job,
 * posts to its webhook, reads its data, calls its tool and serves its page. A change that breaks a plugin
 * author's path breaks these first.
 */
export const EXAMPLE_PLUGINS = [
  { key: "hello-dashboard", displayName: "Hello dashboard", description: "A page, a scheduled job, a data source and per-company state.", path: join(here, "..", "hello-dashboard") },
  { key: "webhook-echo", displayName: "Webhook echo", description: "A webhook that records what it receives in the plugin's own table, and a tool that reads it back.", path: join(here, "..", "webhook-echo") },
] as const;
