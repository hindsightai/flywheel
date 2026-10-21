/**
 * Build the connector catalogue from each provider's own **public** directory.
 *
 * No key is required and none is accepted. That is the whole point: a company browsing for something to connect
 * has, by definition, connected nothing yet, so a catalogue that needs an account is a catalogue nobody can see
 * on their first day. The first version of this script asked for API keys, which was wrong twice over — the
 * provider REST APIs do need keys, but the directories these pages render do not, and the catalogue has to ship
 * with the product rather than arrive after a setup step.
 *
 *   node scripts/ingest-connectors.mjs
 *
 * Output is checked in, carrying `source` and `verifiedAt`, so a stale catalogue reads as a date rather than as
 * services that quietly went missing. Re-run it to refresh.
 *
 * What is taken is public fact about third-party services: the names they trade under, the slugs their own
 * directories use, and the logo URLs those directories point at. A tier that cannot be reached is left exactly
 * as it was, because "we could not ask" and "there is nothing there" are different facts and only one of them
 * should change a file.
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

/** A page of HTML, or nothing. A directory that is down is not a catalogue that emptied. */
async function page(url) {
  const res = await fetch(url, { headers: { accept: "text/html", "user-agent": "hindsight-os-connector-ingest" } });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.text();
}

/**
 * Composio's public toolkit directory. Each row is an anchor to `/toolkits/<slug>`, an `<img>` at
 * `logos.composio.dev/api/<slug>`, and the name the service trades under. Parsed rather than requested as JSON
 * because there is no public JSON: the REST catalogue answers 401 without a project key.
 */
async function composio() {
  const html = await page("https://docs.composio.dev/toolkits");
  const found = new Map();
  for (const block of html.split('href="/toolkits/').slice(1)) {
    const slug = /^([a-z0-9_-]+)"/u.exec(block)?.[1];
    if (!slug || found.has(slug)) continue;
    const logo = /src="(https:\/\/logos\.composio\.dev\/api\/[^"]+)"/u.exec(block.slice(0, 1200))?.[1] ?? null;
    const name = /<(?:h3|span|div)[^>]*>([A-Za-z0-9][^<]{0,60})<\//u.exec(block.slice(0, 2500))?.[1]?.trim();
    // Rows that are documentation rather than a service: they have no logo and no toolkit behind them.
    if (!logo) continue;
    found.set(slug, { slug, name: name || slug, remoteLogo: logo, description: "" });
  }
  console.log(`composio: ${found.size} toolkits`);
  return [...found.values()];
}

/**
 * Arcade's public integrations directory. Its rows are anchors into `/en/resources/integrations/<category>/<slug>`,
 * so the category comes free, and its icons sit on `design-system.arcade.dev`.
 */
async function arcade() {
  const html = await page("https://docs.arcade.dev/en/resources/integrations");
  const found = new Map();
  for (const match of html.matchAll(/href="\/en\/resources\/integrations\/([a-z0-9-]+)\/([a-z0-9-]+)"/gu)) {
    const [, category, slug] = match;
    if (found.has(slug)) continue;
    found.set(slug, {
      slug,
      name: slug.replace(/-/gu, " ").replace(/\b[a-z]/gu, (c) => c.toUpperCase()),
      remoteLogo: `https://design-system.arcade.dev/icons/${slug}.svg`,
      description: "",
      category,
    });
  }
  console.log(`arcade: ${found.size} integrations`);
  return [...found.values()];
}

const main = async () => {
  for (const [file, source, fetchTier] of [
    ["composio.json", "https://docs.composio.dev/toolkits", composio],
    ["arcade.json", "https://docs.arcade.dev/en/resources/integrations", arcade],
  ]) {
    try {
      write(file, { source, verifiedAt: today(), connectors: await fetchTier() });
    } catch (error) {
      // Leave the tier as it is. A directory being unreachable is not a directory that emptied.
      console.log(`${file}: ${error instanceof Error ? error.message : String(error)} — leaving that tier as it is`);
    }
  }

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
