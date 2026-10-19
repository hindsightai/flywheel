import { z } from "zod";

const EnvSchema = z.object({
  HOS_SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4800),
  HOS_DATABASE_URL: z.url(),
  HOS_HINDSIGHT_URL: z.url().default("http://localhost:8888"),
  HOS_HINDSIGHT_API_KEY: z.string().min(1).optional(),
  HOS_HINDSIGHT_UI_URL: z.url().optional(),
  HOS_HINDSIGHT_MODE: z.enum(["real", "fake"]).default("real"),
  HOS_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Cap on a run's stored output; past it the log keeps a truncation marker (Decisions: run logs). */
  HOS_RUN_LOG_MAX_BYTES: z.coerce.number().int().min(1024).default(8_388_608),
});

export interface Config {
  serverPort: number;
  databaseUrl: string;
  hindsightUrl: string;
  hindsightApiKey: string | undefined;
  hindsightUiUrl: string | undefined;
  hindsightMode: "real" | "fake";
  logLevel: "debug" | "info" | "warn" | "error";
  runLogMaxBytes: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // .env files produce empty strings for blank lines like `HOS_HINDSIGHT_API_KEY=`; treat them as unset.
  const cleaned = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration. Fix these variables (see .env.example):\n${lines.join("\n")}`);
  }
  const e = result.data;
  return {
    serverPort: e.HOS_SERVER_PORT,
    databaseUrl: e.HOS_DATABASE_URL,
    hindsightUrl: e.HOS_HINDSIGHT_URL,
    hindsightApiKey: e.HOS_HINDSIGHT_API_KEY,
    hindsightUiUrl: e.HOS_HINDSIGHT_UI_URL,
    hindsightMode: e.HOS_HINDSIGHT_MODE,
    logLevel: e.HOS_LOG_LEVEL,
    runLogMaxBytes: e.HOS_RUN_LOG_MAX_BYTES,
  };
}
