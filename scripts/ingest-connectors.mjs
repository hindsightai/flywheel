#!/usr/bin/env node
/**
 * Build the connector catalogue from the providers' own catalogues.
 *
 * The catalogue is vendored rather than fetched at render time, for two reasons that are not about speed. A
 * company browsing for something to connect has, by definition, not connected anything yet — a catalogue that
 * needs an account is a catalogue nobody can see on their first day. And neither provider's list is public:
 * both answer 401 without a key, so there is no runtime path to them that does not depend on a credential the
 * operator may not have.
 *
 * So this runs when somebody has a key, and its output is checked in. The files carry `source` and `verifiedAt`
 * so a stale catalogue is visible as a date rather than as a service that quietly went missing.
 *
 *   COMPOSIO_API_KEY=... ARCADE_API_KEY=... node scripts/ingest-connectors.mjs
 *
 * Either key may be omitted; that tier is then left as it was rather than emptied, because "we could not ask"
 * and "there is nothing there" are different facts and only one of them should change a file.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "..", "packages", "shared", "src", "connectors");

const ALIASES = { closeio: "close", microsoftexcel: "excel", microsoftonedrive: "onedrive", microsoftsharepoint: "sharepoint", microsoftteams: "teams", squareup: "square", x: "twitter" };
/** Must agree with `connectorIdentity` in packages/shared/src/api/connectors.ts, or a merge becomes a duplicate. */
const identity = (value) => {
  const stripped = String(value)
    .toLowerCase()
    .replace(/\s+(mcp|api)$/u, "")
    .replace(/[^a-z0-9]/gu, "");
  return ALIASES[stripped] ?? stripped;
};

const read = (name, fallback) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), "utf8")) : fallback);
const write = (name, value) => writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
const today = () => new Date().toISOString().slice(0, 10);

/** Every page, following whichever cursor the provider uses. Bounded, because an unbounded loop over somebody else's pagination is a hang. */
async function pages(fetchPage, { cursorKey }) {
  const items = [];
  let cursor = null;
  for (let page = 0; page < 200; page += 1) {
    const body = await fetchPage(cursor);
    const batch = Array.isArray(body.items) ? body.items : [];
    items.push(...batch);
    const next = cursorKey === "offset" ? (batch.length > 0 ? items.length : null) : (body.next_cursor ?? null);
    const total = body.total_items ?? body.total_count ?? null;
    if (!next || batch.length === 0 || (total !== null && items.length >= total)) return { items, total };
    cursor = next;
  }
  throw new Error("The provider's catalogue did not end where its own total said it would");
}

async function composio(apiKey) {
  const { items, total } = await pages(
    async (cursor) => {
      const url = new URL("https://backend.composio.dev/api/v3.1/toolkits");
      url.searchParams.set("limit", "500");
      if (cursor) url.searchParams.set("cursor", String(cursor));
      const res = await fetch(url, { headers: { accept: "application/json", "x-api-key": apiKey } });
      // Never the body: Composio's errors quote a masked fragment of the key back at you.
      if (!res.ok) throw new Error(`Composio answered ${res.status} listing toolkits`);
      return res.json();
    },
    { cursorKey: "cursor" },
  );
  console.log(`composio: ${items.length} toolkits${total ? ` of ${total}` : ""}`);
  return items.map((item) => ({
    slug: String(item.slug ?? ""),
    name: String(item.name ?? item.slug ?? ""),
    // `meta.logo` is a URL on Composio's own host. It is recorded, not rendered: see ConnectorBranding.
    remoteLogo: typeof item?.meta?.logo === "string" ? item.meta.logo : null,
    description: typeof item?.meta?.description === "string" ? item.meta.description.slice(0, 600) : "",
  }));
}

async function arcade(apiKey) {
  const { items, total } = await pages(
    async (offset) => {
      const url = new URL("https://api.arcade.dev/v1/apps");
      url.searchParams.set("limit", "500");
      if (offset) url.searchParams.set("offset", String(offset));
      const res = await fetch(url, { headers: { accept: "application/json", authorization: `Bearer ${apiKey}` } });
      if (!res.ok) throw new Error(`Arcade answered ${res.status} listing apps`);
      return res.json();
    },
    { cursorKey: "offset" },
  );
  console.log(`arcade: ${items.length} apps${total ? ` of ${total}` : ""}`);
  return items.map((item) => ({ slug: String(item.app_id ?? item.name ?? ""), name: String(item.name ?? item.app_id ?? ""), remoteLogo: null, description: "" }));
}

const main = async () => {
  if (process.env.COMPOSIO_API_KEY) write("composio.json", { source: "composio.dev", verifiedAt: today(), connectors: await composio(process.env.COMPOSIO_API_KEY) });
  else console.log("composio: no COMPOSIO_API_KEY, leaving that tier as it is");

  if (process.env.ARCADE_API_KEY) write("arcade.json", { source: "arcade.dev", verifiedAt: today(), connectors: await arcade(process.env.ARCADE_API_KEY) });
  else console.log("arcade: no ARCADE_API_KEY, leaving that tier as it is");

  // The merge: one entry per service, however many catalogues offer it.
  const merged = new Map();
  const fold = (entry, source) => {
    const id = identity(entry.name || entry.slug);
    if (!id) return;
    const existing = merged.get(id);
    if (!existing) {
      merged.set(id, { ...entry, identity: id, sources: [source], toolkits: source === "builtin" ? {} : { [source]: entry.slug } });
      return;
    }
    if (!existing.sources.includes(source)) existing.sources.push(source);
    if (source !== "builtin") existing.toolkits[source] = entry.slug;
    // A tier with real metadata wins over one with a bare name, whichever order they were folded in.
    if (!existing.description && entry.description) existing.description = entry.description;
    if (!existing.branding?.remoteLogo && entry.remoteLogo) existing.branding = { ...(existing.branding ?? { logo: null, darkLogo: null }), remoteLogo: entry.remoteLogo };
  };

  for (const entry of read("builtin.json", { connectors: [] }).connectors) {
    merged.set(entry.identity, { ...entry, sources: [...entry.sources] });
  }
  for (const [file, source] of [["composio.json", "composio"], ["arcade.json", "arcade"]]) {
    for (const entry of read(file, { connectors: [] }).connectors) {
      fold({ slug: entry.slug, name: entry.name, description: entry.description ?? "", remoteLogo: entry.remoteLogo ?? null, branding: { logo: null, darkLogo: null, remoteLogo: entry.remoteLogo ?? null }, categories: [], methods: [], docsUrl: null, featured: false }, source);
    }
  }

  const connectors = [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
  write("catalogue.json", { source: "merged", verifiedAt: today(), connectors });
  const bySource = {};
  for (const entry of connectors) for (const source of entry.sources) bySource[source] = (bySource[source] ?? 0) + 1;
  console.log(`catalogue: ${connectors.length} services`, bySource);
};

await main();
