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

/**
 * The same name with nothing stripped.
 *
 * The suffix strip above is what merges Arcade's `slack-api` into Composio's `slack`, and it is right for that.
 * Inside one provider it is wrong: Composio offers **both** `github` ("GitHub") and `github_mcp` ("GitHub MCP"),
 * and folding them together lost one of 48 such pairs and left "Connect GitHub" pointing at the wrapper. So a
 * collision within one source is resolved by this: the entry whose own name needs no stripping is the service,
 * and the other keeps its full name as its identity.
 */
const strictIdentity = (value) => {
  const stripped = String(value).toLowerCase().replace(/[^a-z0-9]/gu, "");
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

/**
 * Remote MCP servers a company can connect directly, without going through an aggregator at all.
 *
 * Curated by us and then **verified by asking each one**, because a catalogue that lists an address nobody
 * answers is worse than one that lists nothing: the operator clicks Connect and gets a failure we could have
 * known about when the file was written. Each candidate is sent a real `initialize` and classified by what comes
 * back — `oauth` when it answers 401 with a `WWW-Authenticate: Bearer` challenge (which is the MCP OAuth
 * discovery signal our own client already follows), `none` when it answers without asking for anything, and
 * `api_key` when it refuses without offering a challenge. Anything that does not answer at all is dropped.
 */
const MCP_CANDIDATES = [
  ["linear", "Linear", "https://mcp.linear.app/mcp", ["developer", "productivity"]],
  ["sentry", "Sentry", "https://mcp.sentry.dev/mcp", ["developer", "analytics"]],
  ["atlassian", "Atlassian", "https://mcp.atlassian.com/v1/sse", ["developer", "productivity"]],
  ["notion", "Notion", "https://mcp.notion.com/mcp", ["productivity", "content"]],
  ["asana", "Asana", "https://mcp.asana.com/sse", ["productivity"]],
  ["intercom", "Intercom", "https://mcp.intercom.com/mcp", ["communication"]],
  ["paypal", "PayPal", "https://mcp.paypal.com/mcp", ["commerce"]],
  ["square", "Square", "https://mcp.squareup.com/sse", ["commerce"]],
  ["hubspot", "HubSpot", "https://mcp.hubspot.com/anthropic", ["commerce", "data"]],
  ["stripe", "Stripe", "https://mcp.stripe.com", ["commerce"]],
  ["canva", "Canva", "https://mcp.canva.com/mcp", ["content"]],
  ["webflow", "Webflow", "https://mcp.webflow.com/sse", ["content", "developer"]],
  ["monday", "monday.com", "https://mcp.monday.com/sse", ["productivity"]],
  ["zapier", "Zapier", "https://mcp.zapier.com/api/mcp/mcp", ["productivity"]],
  ["github", "GitHub", "https://api.githubcopilot.com/mcp/", ["developer"]],
  ["vercel", "Vercel", "https://mcp.vercel.com", ["developer"]],
  ["plaid", "Plaid", "https://mcp.plaid.com/mcp", ["commerce", "data"]],
  ["wix", "Wix", "https://mcp.wix.com/sse", ["content", "commerce"]],
  ["globalping", "Globalping", "https://mcp.globalping.dev/sse", ["developer"]],
  ["deepwiki", "DeepWiki", "https://mcp.deepwiki.com/mcp", ["developer", "ai"]],
  ["context7", "Context7", "https://mcp.context7.com/mcp", ["developer", "ai"]],
];

async function mcpServers() {
  const found = [];
  await Promise.all(
    MCP_CANDIDATES.map(async ([slug, name, serverUrl, categories]) => {
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "hindsight-os-connector-ingest", version: "1" } } });
      try {
        const res = await fetch(serverUrl, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        // A bearer challenge is the server telling us it speaks the OAuth flow we already implement.
        const challenge = res.headers.get("www-authenticate");
        const auth = res.ok ? "none" : challenge && /bearer/iu.test(challenge) ? "oauth" : res.status === 401 || res.status === 403 ? "api_key" : null;
        if (auth === null) return;
        found.push({ slug, name, serverUrl, categories, auth });
      } catch {
        // No answer is not a server. Dropped rather than listed as something that will fail on click.
      }
    }),
  );
  found.sort((a, b) => a.name.localeCompare(b.name));
  console.log(`mcp: ${found.length} of ${MCP_CANDIDATES.length} servers answered`);
  return found;
}

/**
 * `--merge-only` rebuilds `catalogue.json` from the tier files already on disk, without asking any provider
 * anything. It is for a change to the *merge* — the rule that decides which entries are one service — where
 * re-fetching four directories would mix a fix with whatever the providers happened to publish today.
 */
const mergeOnly = process.argv.includes("--merge-only");

const main = async () => {
  for (const [file, source, fetchTier] of (mergeOnly ? [] : [
    ["composio.json", "https://docs.composio.dev/toolkits", composio],
    ["arcade.json", "https://docs.arcade.dev/en/resources/integrations", arcade],
  ])) {
    try {
      write(file, { source, verifiedAt: today(), connectors: await fetchTier() });
    } catch (error) {
      // Leave the tier as it is. A directory being unreachable is not a directory that emptied.
      console.log(`${file}: ${error instanceof Error ? error.message : String(error)} — leaving that tier as it is`);
    }
  }

  if (!mergeOnly) {
    try {
      write("mcp.json", { source: "probed at ingest", verifiedAt: today(), connectors: await mcpServers() });
    } catch (error) {
      console.log(`mcp.json: ${error instanceof Error ? error.message : String(error)} — leaving that tier as it is`);
    }
  }

  /**
   * What a previous run already learned and this one cannot: the local path a brand mark was fetched to and the
   * dark-mode treatment measured from its pixels. Those live in `catalogue.json` and nowhere else, because they
   * are facts about files on disk rather than about a provider's directory — so a rebuild that reads only the
   * tiers would throw them away. It did exactly that once, and three logo tests caught it.
   */
  const carried = new Map(read("catalogue.json", { connectors: [] }).connectors.map((entry) => [entry.identity, entry.branding ?? {}]));
  const withCarried = (entry) => {
    const was = carried.get(entry.identity) ?? {};
    const branding = { ...entry.branding, logo: was.logo ?? entry.branding?.logo ?? null, darkLogo: was.darkLogo ?? entry.branding?.darkLogo ?? null };
    if (was.treatment) branding.treatment = was.treatment;
    return { ...entry, branding };
  };

  // The merge: one entry per service, however many catalogues offer it.
  const merged = new Map();
  const place = (id, entry, source) =>
    merged.set(id, { ...entry, identity: id, sources: [source], toolkits: source === "builtin" ? {} : { [source]: entry.slug } });

  const fold = (entry, source) => {
    const name = entry.name || entry.slug;
    let id = identity(name);
    if (!id) return;
    const strict = strictIdentity(name);
    const existing = merged.get(id);
    /**
     * Two toolkits of one provider landing on one identity: the suffix strip has merged a variant into the
     * service. Whichever of the two is the plain name keeps the identity; the other moves to its full name.
     */
    if (existing && source !== "builtin" && existing.toolkits[source] && existing.toolkits[source] !== entry.slug) {
      if (strict === id && strictIdentity(existing.name) !== id) {
        // The newcomer is the service and the incumbent is the variant: move the incumbent out of the way.
        const displaced = strictIdentity(existing.name);
        if (displaced && !merged.has(displaced)) merged.set(displaced, { ...existing, identity: displaced });
        merged.delete(id);
      } else {
        // The newcomer is the variant. It gets its own identity rather than overwriting the service.
        id = strict;
      }
    }
    const current = merged.get(id);
    if (!current) {
      place(id, entry, source);
      return;
    }
    if (!current.sources.includes(source)) current.sources.push(source);
    if (source !== "builtin" && !current.toolkits[source]) current.toolkits[source] = entry.slug;
    const existingEntry = current;
    // A tier with real metadata wins over one with a bare name, whichever order they were folded in.
    if (!existingEntry.description && entry.description) existingEntry.description = entry.description;
    if (!existingEntry.branding?.remoteLogo && entry.remoteLogo) existingEntry.branding = { ...(existingEntry.branding ?? { logo: null, darkLogo: null }), remoteLogo: entry.remoteLogo };
  };

  for (const entry of read("builtin.json", { connectors: [] }).connectors) {
    merged.set(entry.identity, { ...entry, sources: [...entry.sources] });
  }
  for (const [file, source] of [["composio.json", "composio"], ["arcade.json", "arcade"]]) {
    for (const entry of read(file, { connectors: [] }).connectors) {
      fold({ slug: entry.slug, name: entry.name, description: entry.description ?? "", remoteLogo: entry.remoteLogo ?? null, branding: { logo: null, darkLogo: null, remoteLogo: entry.remoteLogo ?? null }, categories: [], methods: [], docsUrl: null, featured: false }, source);
    }
  }

  // The MCP tier is folded last and is the only one that contributes a *method*: it is the only tier that knows
  // an address and how to authenticate to it, which is the whole of what a connect dialog needs.
  for (const entry of read("mcp.json", { connectors: [] }).connectors) {
    const method = {
      key: "remote_mcp",
      label: "Connect directly",
      auth: entry.auth,
      transport: "mcp_http",
      riskTier: "S2",
      serverUrl: entry.serverUrl,
      fields: entry.auth === "api_key" ? [{ key: "apiKey", label: `${entry.name} API key`, type: "password", required: true, secret: true }] : [],
      whenToUse: "Reaches the service directly, without an aggregator in between.",
    };
    const id = identity(entry.name);
    const existing = merged.get(id);
    if (existing) {
      if (!existing.sources.includes("mcp")) existing.sources.push("mcp");
      // A builtin definition that already names this same address and auth is the same method with better
      // prose; two buttons for one sign-in would be a dialog asking the operator to pick between identical things.
      const duplicate = (existing.methods ?? []).some((m) => m.auth === method.auth && (m.serverUrl ?? null) === (method.serverUrl ?? null));
      if (!duplicate) existing.methods = [...(existing.methods ?? []), method];
      if (existing.categories.length === 0) existing.categories = entry.categories;
    } else {
      merged.set(id, { identity: id, slug: entry.slug, name: entry.name, description: "", categories: entry.categories, sources: ["mcp"], toolkits: {}, branding: { logo: null, darkLogo: null, remoteLogo: null }, methods: [method], docsUrl: null, featured: false });
    }
  }

  const connectors = [...merged.values()].map(withCarried).sort((a, b) => a.name.localeCompare(b.name));
  write("catalogue.json", { source: "merged", verifiedAt: today(), connectors });
  const bySource = {};
  for (const entry of connectors) for (const source of entry.sources) bySource[source] = (bySource[source] ?? 0) + 1;
  console.log(`catalogue: ${connectors.length} services`, bySource);
};

await main();
