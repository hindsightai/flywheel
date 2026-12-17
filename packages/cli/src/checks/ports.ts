import type { Check } from "./types";

/**
 * The four ports this instance claims. Busy is the right answer while it is running and the wrong one while it is
 * not, so the check asks whether the instance is up before it decides what busy means.
 */
export const portsCheck: Check = async (ctx, state) => {
  const config = state.config;
  if (!config) return [];
  const wanted: { label: string; port: number; field: string }[] = [
    { label: "web", port: config.web.port, field: "web.port" },
    { label: "api", port: config.server.port, field: "server.port" },
  ];
  if (config.database.mode === "embedded") wanted.push({ label: "database", port: config.database.port, field: "database.port" });
  if (config.hindsight.mode === "managed") wanted.push({ label: "memory", port: config.hindsight.port, field: "hindsight.port" });
  const summary = wanted.map((w) => `${w.label} :${w.port}`).join(", ");

  if (await state.running()) return [{ name: "Ports", status: "pass", message: `In use by this instance: ${summary}` }];
  const taken: typeof wanted = [];
  for (const w of wanted) if (!(await ctx.isPortFree(w.port))) taken.push(w);
  if (taken.length === 0) return [{ name: "Ports", status: "pass", message: `Free: ${summary}` }];
  const which = taken.map((t) => `:${t.port} (${t.label})`).join(", ");
  const fix = taken.length === 1 ? `Stop whatever is using :${taken[0]!.port}, or change ${taken[0]!.field} in ${ctx.paths.config}` : `Stop whatever is using them, or change those ports in ${ctx.paths.config}`;
  return [{ name: "Ports", status: "fail", message: `Something else is using ${which}`, fix }];
};
