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
