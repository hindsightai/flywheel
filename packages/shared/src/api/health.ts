import { z } from "zod";

const Up = z.object({ ok: z.literal(true), latencyMs: z.number().nonnegative() });
const Down = z.object({
  ok: z.literal(false),
  latencyMs: z.number().nonnegative(),
  error: z.string().min(1),
});

export const PostgresHealth = z.discriminatedUnion("ok", [Up, Down]);

/** The shape every dependency probe returns: `{ ok, latencyMs }`, plus `error` when down. */
export type ProbeResult = z.infer<typeof PostgresHealth>;

export const HindsightHealth = z.discriminatedUnion("ok", [
  Up.extend({ url: z.url() }),
  Down.extend({ url: z.url() }),
]);

export const HealthResponse = z
  .object({
    status: z.enum(["ok", "degraded"]),
    postgres: PostgresHealth,
    hindsight: HindsightHealth,
  })
  .meta({ id: "HealthResponse" });

export type HealthResponse = z.infer<typeof HealthResponse>;

/**
 * Part E, Task E2: the runtime of one organization's agents. `cannot_save_files` while an agent's latest run ended on a
 * runtime fault that has no known fix. It closes when a later run of that agent ends without one. Only a member of the
 * organization reads it, so the public health check names no organization's faults.
 */
export const RuntimeHealth = z.object({ ok: z.boolean(), problem: z.enum(["cannot_save_files", "shell_unavailable"]).nullable() }).meta({ id: "RuntimeHealth" });
export type RuntimeHealth = z.infer<typeof RuntimeHealth>;
