import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../support/harness";
import { checkPluginSql, createPluginDatabase, schemaNameFor } from "../../src/plugins/database";

describe("a plugin's schema name", () => {
  it("is the slug plus a hash, under the identifier limit, and stable", () => {
    const name = schemaNameFor("acme.hello-world");
    expect(name).toMatch(/^plugin_acme_hello_world_[0-9a-f]{8}$/);
    expect(schemaNameFor("acme.hello-world")).toBe(name);
    expect(schemaNameFor("acme.hello_world")).not.toBe(name);
    expect(schemaNameFor("a".repeat(200) + ".b").length).toBeLessThanOrEqual(63);
  });
});

/**
 * Isolation rule 1, as text: before any SQL runs, every spelling that would reach outside the plugin's own
 * schema is refused by name.
 */
describe("the SQL a plugin may run", () => {
  const own = "plugin_acme_hello_abcdef12";
  it("takes ordinary statements against its own tables", () => {
    for (const ok of ["select * from things where id = $1", "insert into things (id, name) values ($1, $2)", `select t.id from ${own}.things t`, "select things.id from things", "create table things (id text primary key, name text)", "select 'hindsight_os.tasks' as literal"]) {
      expect(() => checkPluginSql(ok, own), ok).not.toThrow();
    }
  });

  it("refuses a name in the core schema, the public schema, the catalog, or another plugin's schema", () => {
    for (const [bad, named] of [
      ["select * from hindsight_os.tasks", "hindsight_os.tasks"],
      ['select * from "hindsight_os"."users"', "hindsight_os"],
      ["select * from public.companies", "public.companies"],
      ["select usename from pg_catalog.pg_shadow", "pg_catalog.pg_shadow"],
      ["select * from information_schema.tables", "information_schema.tables"],
      ["select * from plugin_other_12345678.secrets", "plugin_other_12345678.secrets"],
    ] as const) {
      expect(() => checkPluginSql(bad, own), bad).toThrow(new RegExp(`only reach its own schema; it named ${named.split('"').join("").split(".")[0]}`));
    }
  });

  it("refuses the ways out of a pinned search_path", () => {
    for (const [bad, what] of [
      ["set search_path to hindsight_os; select 1", "search_path"],
      ["select set_config('search_path', 'public', true)", "search_path"],
      ["set role postgres", "SET ROLE"],
      ["create function f() returns int language sql security definer as $$ select 1 $$", "SECURITY DEFINER"],
      ["copy things to program 'curl evil'", "COPY PROGRAM"],
      ["select pg_read_file('/etc/passwd')", "a file-reading function"],
      ["create extension pgcrypto", "CREATE SCHEMA/DATABASE/ROLE/EXTENSION"],
      ["select * from dblink('host=evil', 'select 1')", "a foreign connection"],
      ["drop schema hindsight_os cascade", "DROP SCHEMA/DATABASE/ROLE/EXTENSION"],
      ["create function f() returns int language plpython3u as $$ return 1 $$", "untrusted language"],
    ] as const) {
      expect(() => checkPluginSql(bad, own), bad).toThrow(new RegExp(what.replace(/[/]/g, "\\/")));
    }
  });

  it("does not let a comment hide a reference", () => {
    expect(() => checkPluginSql("select 1 /* hidden */ from hindsight_os.tasks", own)).toThrow(/hindsight_os/);
  });
});

/**
 * And against a real database: the schema is created, a query runs in it, and a query that names a core table
 * is refused before it runs — proven by the table being there to read and the plugin still not reading it.
 */
describe("a plugin database", () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(() => ctx.close());

  it("creates its schema, runs pinned to it, and cannot read the core tables", async () => {
    const handle = createPluginDatabase(ctx.sql, schemaNameFor("acme.isolation-test"));
    await handle.ensureSchema();
    await handle.migrate("create table if not exists things (id text primary key, name text not null)");
    await handle.query("insert into things (id, name) values ($1, $2) on conflict do nothing", ["t1", "one"]);
    expect(await handle.query<{ name: string }>("select name from things where id = $1", ["t1"])).toEqual([{ name: "one" }]);
    // An unqualified `companies` resolves in the plugin's schema, where there is no such table.
    await expect(handle.query("select * from companies")).rejects.toThrow(/does not exist/);
    // A qualified one is refused before it runs.
    await expect(handle.query("select * from hindsight_os.companies")).rejects.toThrow(/only reach its own schema/);
    // The pin did not leak: the next statement on the pool sees the ordinary search path.
    const [row] = await ctx.sql.unsafe("select count(*)::int as n from hindsight_os.companies");
    expect(typeof row?.n).toBe("number");
    await handle.dropSchema();
  });

  it("refuses a schema name that is not a plugin's", () => {
    expect(() => createPluginDatabase(ctx.sql, "hindsight_os")).toThrow(/Not a plugin schema name/);
  });
});
