import { createHash } from "node:crypto";
import type postgres from "postgres";

/**
 * A plugin's whole database: one Postgres schema, named from its id and fixed for its life.
 *
 * `plugin_<slug>_<hash>`: the slug so a person reading `\\dn` knows whose it is, the hash so two plugins
 * whose ids differ only in characters Postgres folds (dots, dashes, case) cannot collide, and the whole thing
 * under Postgres's 63-byte identifier limit.
 */
export function schemaNameFor(pluginKey: string): string {
  const slug = pluginKey.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const hash = createHash("sha256").update(pluginKey).digest("hex").slice(0, 8);
  return `plugin_${slug}_${hash}`.slice(0, 63);
}

/**
 * The rule a plugin's SQL has to pass before it runs, and the defence this workstream exists for.
 *
 * Isolation rule 1: a plugin's database handle can only reach its own namespace. The query runs with
 * `search_path` pinned to the plugin's schema, so an unqualified name resolves there and nowhere else — but
 * a *qualified* name (`hindsight_os.tasks`, `public.users`, `pg_catalog.pg_shadow`) would resolve anyway,
 * and `SET search_path` inside the query would unpin it. So the text is checked first: any `schema.name`
 * reference whose schema is not the plugin's own is refused, and so is any statement that touches
 * `search_path`, `SET ROLE`, `SECURITY DEFINER`, `COPY … FROM/TO PROGRAM` or `pg_read_file`. The refusal
 * names what it saw.
 *
 * Checked as text rather than parsed as SQL, deliberately: a parser is a large surface with its own bugs, and
 * what has to be kept out is a short list of spellings. A false refusal here costs a plugin author a rename;
 * a false acceptance costs the company its data.
 */
export function checkPluginSql(sql: string, schemaName: string): void {
  // Strip string literals and comments so a legitimate `'hindsight_os.x'` in data does not trip the check,
  // while anything inside a dollar-quoted body still does: a function body is code.
  const uncommented = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  // The phrase check keeps string literals: `set_config('search_path', …)` names the path inside a literal and
  // is exactly the spelling the check exists to catch. Only the qualified-name check below strips them.
  const lowered = uncommented.toLowerCase();
  const stripped = uncommented.replace(/'(?:[^']|'')*'/g, "''");
  const forbiddenPhrases: [RegExp, string][] = [
    [/\bsearch_path\b/, "search_path"],
    [/\bset\s+(?:local\s+|session\s+)?role\b/, "SET ROLE"],
    [/\bsecurity\s+definer\b/, "SECURITY DEFINER"],
    [/\bcopy\b[\s\S]*\b(?:from|to)\s+program\b/, "COPY PROGRAM"],
    [/\bpg_read_file\b|\bpg_read_binary_file\b|\bpg_ls_dir\b|\blo_import\b|\blo_export\b/, "a file-reading function"],
    [/\bdblink\b|\bpostgres_fdw\b/, "a foreign connection"],
    [/\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\b[\s\S]*\blanguage\s+(?!sql\b|plpgsql\b)/, "a function in an untrusted language"],
    [/\balter\s+(?:system|database|role|user)\b/, "ALTER SYSTEM/DATABASE/ROLE"],
    [/\bcreate\s+(?:schema|database|role|user|extension)\b/, "CREATE SCHEMA/DATABASE/ROLE/EXTENSION"],
    [/\bdrop\s+(?:schema|database|role|user|extension)\b/, "DROP SCHEMA/DATABASE/ROLE/EXTENSION"],
  ];
  for (const [pattern, what] of forbiddenPhrases) {
    if (pattern.test(lowered)) throw new Error(`A plugin's SQL may not use ${what}`);
  }
  // Any `identifier.identifier` where the left side is a schema that is not ours. Quoted or bare.
  const qualified = /(?:"([^"]+)"|\b([a-z_][a-z0-9_$]*))\s*\.\s*(?:"[^"]+"|[a-z_][a-z0-9_$]*)/g;
  for (const match of stripped.matchAll(qualified)) {
    const schema = (match[1] ?? match[2] ?? "").toLowerCase();
    if (schema === schemaName) continue;
    // `table.column` inside the plugin's own query is a column reference, not a schema; a schema reference
    // is only refused when the left side names a schema that exists for somebody else. The ones that matter
    // are named here; a plugin's own table names cannot collide with them because of the `plugin_` prefix.
    if (/^(hindsight_os|public|pg_catalog|information_schema|pg_temp|pg_toast|drizzle)$/.test(schema) || schema.startsWith("plugin_")) {
      throw new Error(`A plugin's SQL may only reach its own schema; it named ${schema}.${(match[0].split(".")[1] ?? "").trim()}`);
    }
  }
}

export interface PluginDatabase {
  /** Create the schema if it is not there. Idempotent. */
  ensureSchema(): Promise<void>;
  /** Run one statement pinned to the plugin's schema, checked first. `$1`-style parameters. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Apply a migration's SQL under the same rules, in one transaction. */
  migrate(sql: string): Promise<void>;
  /** Drop the schema and everything in it. Uninstall, and only uninstall. */
  dropSchema(): Promise<void>;
}

/**
 * The handle a plugin's worker gets, built on the raw postgres.js client rather than the ORM: a plugin's
 * tables are not in our schema and the ORM has no business knowing them. Every call is a transaction that
 * pins `search_path` with `SET LOCAL`, so the pin cannot outlive the call and cannot leak to the pool.
 */
export function createPluginDatabase(sql: postgres.Sql, schemaName: string): PluginDatabase {
  if (!/^plugin_[a-z0-9_]+$/.test(schemaName)) throw new Error(`Not a plugin schema name: ${schemaName}`);
  const quoted = `"${schemaName}"`;
  return {
    async ensureSchema() {
      await sql.unsafe(`create schema if not exists ${quoted}`);
    },
    async query<T>(text: string, params: unknown[] = []): Promise<T[]> {
      checkPluginSql(text, schemaName);
      return sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${quoted}`);
        const rows = await tx.unsafe(text, params as never[]);
        return [...rows] as unknown as T[];
      }) as Promise<T[]>;
    },
    async migrate(text: string) {
      checkPluginSql(text, schemaName);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${quoted}`);
        await tx.unsafe(text);
      });
    },
    async dropSchema() {
      await sql.unsafe(`drop schema if exists ${quoted} cascade`);
    },
  };
}
