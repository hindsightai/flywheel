# Connector kinds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A catalog slot names a kind of tool. The setup task lists every tool of that kind and every way to connect
each one. A delivery home moves out of setup and into the plan. A connection reaches the organization, some teams,
or not one agent.

**Architecture:** `packages/shared/src/connectors/kinds.ts` holds 23 curated kinds. A slot names a kind and a
suggested tool. `waysToConnect` in the server ranks the ways for one tool. A new table `pending_connects` carries a
connect through the aggregator setup and back. Three new tables hold who can reach each tool, keyed by connection and
catalogue identity, also for a tool through an aggregator. One function, `connectorReach`, feeds the call decision,
the check of a Composio call's slugs, the agent's tool list and the new agent tool `list_connections`. The plan gets a seventh heading, and a migration adds it to every saved plan.

**Tech Stack:** pnpm monorepo. Zod in `packages/shared`, Drizzle and Postgres in `packages/db`, Hono and Vitest in
`apps/server`, the agent tools in `packages/agent-mcp`, skills in `packages/skills-catalog`, Next.js, next-intl and
Jest in `apps/web`.

**Spec:** `docs/superpowers/specs/2026-11-02-connector-kinds-and-delivery-homes-design.md`. Read it before any task.

**Rules for every task (from `CLAUDE.md`):**

- Write the test first. Run it and see it fail. Then write the code.
- Run `pnpm typecheck` from the repo root and read the exit code. Never pipe it into `head`.
- Run `pnpm lint:words` after a change to `apps/web/src/messages/en.json` or to a catalog entry.
- Code comments, test names and copy are in Simplified Technical English. No em dashes.
- UI copy does not use the words objective, key result, assumption, org proposal, workstream, Chief of Staff or
  company.
- A skill names no product and no domain, and holds no example output.
- Commit with the author Chris Latimer. No `Co-Authored-By` trailer of any kind.
- Server tests run against the dev Postgres at `postgresql://hos:hos@localhost:5440/hindsight_os`.

**Commands:**

- Shared tests: `pnpm --filter @hindsight-os/shared test <file>`
- Skills catalog tests: `pnpm --filter @hindsight-os/skills-catalog test <file>`
- Agent tools tests: `pnpm --filter @hindsight-os/agent-mcp test <file>`
- DB tests: `pnpm --filter @hindsight-os/db test src/migrate.test.ts`
- Server tests: `pnpm --filter @hindsight-os/server test <file>`
- Web tests: `cd apps/web && pnpm jest <file>`

Do not put `--` before the file. With `--`, the filter is ignored and every test file in the package runs.

**Order.** The tasks follow the order shared, catalog audit, db, server, agent tool, skill, web. The audit of the
entries (Tasks 4 to 20) comes before the server work. The reason: Task 23 removes `options` and makes `kind`
required, and every server and web reader of a slot reads `kind` after that. A server task cannot read a kind that
an entry does not have yet.

**Facts the spec states that the code does not match.** Each task below follows the code.

1. Google Search Console is in `catalogue.json` today, as `googlesearchconsole` (Composio only). It still needs a
   `builtin.json` entry, because a built-in entry is the only place that can carry `signInUrl`. Only ChatGPT is a new
   identity.
2. Composio has no OAuth sign-in. `supportsOAuth` is `false` for Composio and `true` for Arcade
   (`apps/server/src/services/aggregator-providers.ts:122`, `:151`). So the OAuth way of §4.2 applies to Arcade, and
   Composio has only the API key way.
3. `rule_hold` is not returned in `decide`. It is set in `tool-invocations.ts:378`, after `decide`. The new reason
   is returned in `decide` (`tool-policies.ts:373`), before `decideToolAccess`, as the spec asks.
4. A tool through an aggregator has no `tool_connections` row of its own. Every Composio tool runs under the one
   Composio connection, and the toolkit is in `connector_app_snapshots`. The person decided on 2026-11-02 that the
   scope is per tool, also for an aggregator tool. So every scope row names a connection and a catalogue identity
   (Tasks 22, 28, 29). Composio exposes fixed meta-tools, so its calls are checked by the tool slugs in their
   arguments. The argument shape of Composio's execute meta-tool is not in the repository: the repository names
   only `COMPOSIO_MANAGE_CONNECTIONS` and `COMPOSIO_SEARCH_TOOLS`. The slug parser in Task 28 is untested against
   live Composio.
5. `draftPlan` is `draftPlanOf` in `packages/shared/src/api/solutions.ts:971`. It is in the shared package.
6. A seventh "six" site exists that the spec does not list: `apps/server/src/services/setup.ts:50`, in the plan
   task. The agent tool `write_plan` (`packages/agent-mcp/src/catalog.ts:188`, `:195`) and
   `packages/shared/src/api/plans.ts:14` say "six" too.
7. No web screen renders an agent's access request today. `useAccessRequests`
   (`apps/web/src/lib/api/access-requests.ts:27`) has no caller. Task 38 adds the list to the Connectors page.
8. After an aggregator authorizes a tool, the aggregator's page does not send the browser back to us. The
   tab that started the connect polls the pending connect and goes to the saved page when the tool connects.

---

## File map

| File | Change |
| --- | --- |
| `packages/shared/src/connectors/builtin.json` | `chatgpt`, `googlesearchconsole`, `mercury`; `signInUrl` on every tool a slot suggests |
| `packages/shared/src/connectors/catalogue.json` | regenerated with `node scripts/ingest-connectors.mjs --merge-only` |
| `packages/shared/src/api/connectors.ts` | `ConnectorDefinition.signInUrl`; `ConnectWay`, `ToolWays`, `KindTools`, `PendingConnect*` |
| `packages/shared/src/connectors/kinds.ts` | new: the 23 kinds and their tools |
| `packages/shared/src/connectors/kinds.test.ts` | new: every identity is in the catalogue; every slot names a kind |
| `packages/shared/src/index.ts` | exports `./connectors/kinds` |
| `packages/shared/src/api/solutions.ts` | `SolutionConnection.kind`, `.suggested`; `SolutionDelivery`; `Solution.deliveries`; `options` removed; seventh heading |
| `packages/shared/src/solutions/connection-work.ts` | `connectionWorkTitle` reads the kind |
| `packages/shared/src/solutions/*.ts` (17 entries) | the audit of §8 |
| `packages/shared/src/solutions/the-twelve.test.ts` | the slot and delivery checks |
| `packages/shared/src/api/tasks.ts` | `Task.setupSlotKey`, `Task.setupToolIdentity` |
| `packages/shared/src/api/access-requests.ts` | `identity`, `kind`, `ways`, `sameLogin`; `AccessRequestUseSavedLogin` |
| `packages/shared/src/api/tool-access.ts` | `ToolScope`, `ToolScopeList`, `ToolScopePut`; `AgentToolSwitch*` |
| `packages/shared/src/api/agent-connections.ts` | new: what `list_connections` answers |
| `packages/shared/src/domain/tool-policy.ts` | `connection_out_of_scope` in `TOOL_DECISION_REASONS` |
| `packages/shared/src/api/plans.ts` | the comment says seven |
| `packages/db/src/schema.ts` | two task columns, `connector_scopes`, `connector_scope_teams`, `connector_agent_off`, `pending_connects`, two access request columns |
| `packages/db/src/tables.ts` | the four new tables |
| `packages/db/migrations/0036_connect_task_slot.sql` | generated, plus the fill of `setup_slot_key` |
| `packages/db/migrations/0037_connection_scope.sql` | generated |
| `packages/db/migrations/0038_plan_delivery_heading.sql` | custom: the heading on every saved plan |
| `packages/db/src/migrate.test.ts` | the three migrations |
| `apps/server/src/services/portability-map.ts` | classifies the four new tables |
| `apps/server/src/repos/tasks.ts` | `toTask` carries the two columns |
| `apps/server/src/services/tasks.ts` | `createWithin` writes the two columns |
| `apps/server/src/services/solutions.ts` | `chosenTool` removed; `instructionFor`, `originOfSlot`, the task description |
| `apps/server/src/services/ways-to-connect.ts` | new: `waysToConnect`, `toolsOfKind` |
| `apps/server/src/services/pending-connects.ts` | new: save, attach the state, finish, expire |
| `apps/server/src/services/connect-tasks.ts` | new: the slot of a task, the pick, the close on connect |
| `apps/server/src/services/connection-reach.ts` | new: `connectorReach`, the identity of a tool, the Composio slug parser, the scope writes, the agent switch |
| `apps/server/src/services/aggregators.ts` | `startOAuth` takes a pending id |
| `apps/server/src/services/tool-policies.ts` | `decide` denies a direct or Arcade tool out of scope |
| `apps/server/src/services/tool-profiles.ts` | `effectiveTools` drops entries out of scope |
| `apps/server/src/services/tool-invocations.ts` | a Composio call is denied by the slugs it names; `listForAgent` drops entries out of scope |
| `apps/server/src/services/access-requests.ts` | `identity`, `kind`, the ways, the saved login question |
| `apps/server/src/services/plans.ts`, `setup.ts`, `runtime/prompt.ts` | "seven" |
| `apps/server/src/routes/connector-ways.ts` | new: the ways, the tools of a kind, the pending connects, the connect task |
| `apps/server/src/routes/connection-reach.ts` | new: the scope and the agent switch |
| `apps/server/src/routes/aggregators.ts` | the callback resumes a pending connect |
| `apps/server/src/routes/agent-tools.ts` | `GET /api/v1/agents/me/connections` |
| `apps/server/src/routes/access-requests.ts` | the saved login answer |
| `apps/server/src/routes/plans.ts`, `agent-me.ts` | "seven" |
| `apps/server/src/app.ts` | wires the new services and routes |
| `apps/server/src/routes/openapi.test.ts` | the new paths and component names |
| `packages/agent-mcp/src/catalog.ts` | `list_connections`; `request_access` fields and description; `write_plan` says seven |
| `packages/skills-catalog/skills/writing-a-plan/SKILL.md` | section 7, "Say where the work is delivered" |
| `apps/web/src/lib/team-work.ts` | `connectionStates` matches on the slot key; `platformOf` |
| `apps/web/src/lib/api/connector-ways.ts` | new: the hooks for the new routes |
| `apps/web/src/components/connectors/ways-list.tsx` | new: one tool's ways, best first |
| `apps/web/src/components/connectors/requested-connections.tsx` | the picked or suggested tool |
| `apps/web/src/components/catalog/solution-detail.tsx` | read slots by kind, the deliveries, the counts |
| `apps/web/src/components/tasks/connect-panel.tsx` | new: the connect task's tools and ways |
| `apps/web/src/components/tasks/task-page.tsx` | draws `ConnectPanel` on a connect task |
| `apps/web/src/components/connectors/connection-scope.tsx` | new: per tool, the checkbox and the team picker |
| `apps/web/src/components/connectors/connection-detail.tsx` | draws `ConnectionScope` |
| `apps/web/src/components/agents/agent-connections.tsx` | new: the agent's tools by connection, and their switches |
| `apps/web/src/components/agents/tools-tab.tsx` | draws `AgentConnections` |
| `apps/web/src/components/connectors/aggregator-accounts.tsx` | resumes a pending connect |
| `apps/web/src/components/connectors/access-requests-list.tsx` | new: the agents' access requests, with the ways |
| `apps/web/src/messages/en.json` | the new copy |
| web test fixtures (`catalog/test-fixtures.ts`, `teams/test-fixtures.ts`, `test/fixtures.ts`) | `kind`, `suggested`, the task columns |

---

## Task 1: The sign-in page belongs to the tool

**Files:**
- Modify: `packages/shared/src/api/connectors.ts:110-128` (`ConnectorDefinition`)
- Modify: `packages/shared/src/connectors/builtin.json`
- Regenerate: `packages/shared/src/connectors/catalogue.json`
- Test: `packages/shared/src/connectors/catalogue.test.ts` (new)

`scripts/ingest-connectors.mjs:247-249` copies each built-in entry whole (`{ ...entry, sources }`). A later fold from
Composio or Arcade mutates that entry and keeps its other fields. So a `signInUrl` in `builtin.json` reaches
`catalogue.json` with no change to the script. The script needs no edit. The test below proves it.

`--merge-only` rebuilds `catalogue.json` from the tier files on disk and asks no provider. A run of it on the
tree of 2026-11-02 changed only `verifiedAt`. Use it. Do not run the script without the flag: that re-fetches four
directories and mixes this change with whatever the providers publish today.

- [ ] **Step 1: Write the failing test.** Create `packages/shared/src/connectors/catalogue.test.ts`:

```ts
import catalogue from "./catalogue.json" with { type: "json" };
import { ConnectorDefinition } from "../api/connectors";

const all = (catalogue as { connectors: unknown[] }).connectors.map((entry) => ConnectorDefinition.parse(entry));
const byIdentity = new Map(all.map((entry) => [entry.identity, entry]));

describe("the sign-in page of a tool", () => {
  it("is carried from builtin.json into catalogue.json", () => {
    expect(byIdentity.get("youtube")?.signInUrl).toBe("https://accounts.google.com");
    expect(byIdentity.get("googleanalytics")?.signInUrl).toBe("https://analytics.google.com");
    expect(byIdentity.get("slack")?.signInUrl).toBe("https://slack.com/signin");
  });

  it("gives ChatGPT an identity apart from the OpenAI API", () => {
    const chatgpt = byIdentity.get("chatgpt");
    expect(chatgpt?.name).toBe("ChatGPT");
    expect(chatgpt?.signInUrl).toBe("https://chatgpt.com");
    expect(byIdentity.get("openai")?.signInUrl).toBeNull();
  });

  it("keeps the Composio toolkit of Search Console and Mercury beside their new sign-in pages", () => {
    expect(byIdentity.get("googlesearchconsole")).toMatchObject({ signInUrl: "https://search.google.com/search-console", toolkits: { composio: "google_search_console" } });
    expect(byIdentity.get("mercury")).toMatchObject({ name: "Mercury", signInUrl: "https://app.mercury.com/login", toolkits: { composio: "mercury_mcp" } });
  });

  it("has a sign-in page only where it is an https address", () => {
    for (const entry of all) if (entry.signInUrl !== null) expect(new URL(entry.signInUrl).protocol, entry.identity).toBe("https:");
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/shared test src/connectors/catalogue.test.ts`. Expected: FAIL,
  `signInUrl` is `undefined`.

- [ ] **Step 3: Add the field.** In `ConnectorDefinition`, after `docsUrl` (line 124):

```ts
    /**
     * The page where a person signs in to this tool in a browser. It can be an account page: YouTube signs in at
     * accounts.google.com. Null when the tool has no browser sign-in that the product knows.
     */
    signInUrl: z.url().max(2048).nullable().default(null),
```

- [ ] **Step 4: Write the entries.** In `builtin.json`:
  - Add `"signInUrl"` beside `"docsUrl"` on each of these existing entries:

| identity | signInUrl |
| --- | --- |
| `youtube` | `https://accounts.google.com` |
| `googleanalytics` | `https://analytics.google.com` |
| `posthog` | `https://posthog.com` |
| `gmail` | `https://mail.google.com` |
| `calendly` | `https://calendly.com/app` |
| `googledrive` | `https://drive.google.com` |
| `googlecalendar` | `https://calendar.google.com` |
| `mailchimp` | `https://login.mailchimp.com` |
| `intercom` | `https://app.intercom.com` |
| `github` | `https://github.com` |
| `xero` | `https://login.xero.com` |
| `hubspot` | `https://app.hubspot.com/login` |
| `slack` | `https://slack.com/signin` |
| `notion` | `https://notion.so` |
| `perplexity` | `https://www.perplexity.ai` |

  These are the pages the catalog slots name today (the `options[].signInUrl` values), so no sign-in page changes.
  - Add three entries, in the shape of the `perplexity` entry (`methods: []`, `sources: ["builtin"]`,
    `toolkits: {}`, `featured: false`, `docsUrl: null`):
    - `chatgpt`: slug `chatgpt`, name `ChatGPT`, description "The assistant a person asks questions in a
      browser.", categories `["ai"]`, branding logo `"/brands/openai.svg"`, signInUrl `https://chatgpt.com`.
    - `googlesearchconsole`: slug `google_search_console`, name `Google Search Console`, description "Clicks,
      impressions and the average position of a site in search.", categories `["analytics"]`, signInUrl
      `https://search.google.com/search-console`.
    - `mercury`: slug `mercury`, name `Mercury`, description "A business bank account.", categories
      `["commerce"]`, signInUrl `https://app.mercury.com/login`.
  - The fold in the script merges Composio's `google_search_console` and `mercury_mcp` into these entries by
    identity, because `identity("Mercury MCP")` strips the suffix to `mercury`.

- [ ] **Step 5: Regenerate.** `node scripts/ingest-connectors.mjs --merge-only`. Expected: `catalogue: 1623
  services`. The count rises by one, for `chatgpt`. Then run `git diff --stat packages/shared/src/connectors/`. Only
  `builtin.json` and `catalogue.json` change.

- [ ] **Step 6: Run the test.** Expected: PASS. Run the connector tests that read the catalogue:
  `pnpm --filter @hindsight-os/server test src/services/connectors` and
  `cd apps/web && pnpm jest src/components/connectors/connector-logo.test.tsx`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 7: Commit.** `feat(shared): a tool carries its sign-in page, and ChatGPT gets an identity`

---

## Task 2: The connector kinds

**Files:**
- Create: `packages/shared/src/connectors/kinds.ts`
- Create: `packages/shared/src/connectors/kinds.test.ts`
- Modify: `packages/shared/src/index.ts` (after line 44, `export * from "./api/connectors";`)

Each kind lists its tools by catalogue identity, with the name the product shows. The name is in the file so that a
web screen can name a tool without loading the 967 KB catalogue. Every identity below was checked against
`catalogue.json` on 2026-11-02. `chatgpt` exists after Task 1.

- [ ] **Step 1: Write the failing test.** Create `packages/shared/src/connectors/kinds.test.ts`:

```ts
import catalogue from "./catalogue.json" with { type: "json" };
import { CONNECTOR_KIND_KEYS, CONNECTOR_KINDS, findKind, kindsOf } from "./kinds";

const identities = new Set((catalogue as { connectors: { identity: string }[] }).connectors.map((entry) => entry.identity));

describe("the connector kinds", () => {
  it("lists the 23 kinds of the spec, in order", () => {
    expect(CONNECTOR_KINDS.map((kind) => kind.key)).toEqual([...CONNECTOR_KIND_KEYS]);
    expect(CONNECTOR_KIND_KEYS).toHaveLength(23);
  });

  it("names only identities that are in the catalogue", () => {
    for (const kind of CONNECTOR_KINDS) for (const tool of kind.tools) expect(identities.has(tool.identity), `${kind.key}/${tool.identity}`).toBe(true);
  });

  it("gives each kind a label, a phrase, a job and at least two tools, each named once", () => {
    for (const kind of CONNECTOR_KINDS) {
      expect(kind.label.length, kind.key).toBeGreaterThan(0);
      expect(kind.phrase.length, kind.key).toBeGreaterThan(0);
      expect(kind.job, kind.key).toMatch(/\.$/);
      expect(kind.tools.length, kind.key).toBeGreaterThanOrEqual(2);
      expect(new Set(kind.tools.map((tool) => tool.identity)).size, kind.key).toBe(kind.tools.length);
    }
  });

  it("finds a kind by key, and the kinds of a tool that is in two", () => {
    expect(findKind("web-analytics")?.label).toBe("Web analytics");
    expect(findKind("no-such-kind")).toBeNull();
    expect(kindsOf("posthog").map((kind) => kind.key)).toEqual(["web-analytics", "product-analytics"]);
    expect(kindsOf("0codekit")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/shared test src/connectors/kinds.test.ts`. Expected: FAIL,
  cannot find `./kinds`.

- [ ] **Step 3: Write the code.** Create `packages/shared/src/connectors/kinds.ts`:

```ts
import { z } from "zod";

/**
 * The connector kinds: a curated list of the jobs a tool does, and the tools that do each job.
 *
 * A catalog slot names a kind, so the setup task can offer every tool of the kind. A tool is named by its catalogue
 * identity. A tool can be in two kinds. A tool in no kind is in "Other". These kinds do not replace the
 * catalogue's `categories`: the connector browse filter keeps reading those.
 *
 * `kinds.test.ts` fails when a kind names an identity that is not in `catalogue.json`.
 */
export const CONNECTOR_KIND_KEYS = [
  "web-analytics", "product-analytics", "search-performance", "website", "docs-and-wiki", "file-storage", "team-chat",
  "email", "email-marketing", "calendar", "scheduling", "crm", "help-desk", "accounting", "bank", "payments", "code",
  "issue-tracking", "social-networks", "video-hosting", "applicant-tracking", "market-data", "ai-assistants",
] as const;
export const ConnectorKindKey = z.enum(CONNECTOR_KIND_KEYS);
export type ConnectorKindKey = z.infer<typeof ConnectorKindKey>;

/** The label of the tools in no kind. */
export const OTHER_KIND_LABEL = "Other";

export interface ConnectorKindTool {
  /** The catalogue identity: `googleanalytics`, not the slug `google-analytics`. */
  identity: string;
  /** The name a screen shows. */
  name: string;
}

export interface ConnectorKind {
  key: ConnectorKindKey;
  /** At the start of a line: "Web analytics". */
  label: string;
  /** Inside a sentence: "Connect web analytics". An acronym keeps its capitals. */
  phrase: string;
  /** One sentence on the job. */
  job: string;
  tools: readonly ConnectorKindTool[];
}

const tool = (identity: string, name: string): ConnectorKindTool => ({ identity, name });

export const CONNECTOR_KINDS: readonly ConnectorKind[] = [
  { key: "web-analytics", label: "Web analytics", phrase: "web analytics", job: "Counts the visits to a site and where they come from.", tools: [tool("googleanalytics", "Google Analytics"), tool("plausibleanalytics", "Plausible Analytics"), tool("simpleanalytics", "Simple Analytics"), tool("posthog", "PostHog")] },
  { key: "product-analytics", label: "Product analytics", phrase: "product analytics", job: "Counts what people do inside a product.", tools: [tool("posthog", "PostHog"), tool("amplitude", "Amplitude"), tool("mixpanel", "Mixpanel"), tool("segment", "Segment")] },
  { key: "search-performance", label: "Search performance", phrase: "search performance", job: "Reads the clicks and the position of a site in search.", tools: [tool("googlesearchconsole", "Google Search Console"), tool("bingwebmastertools", "Bing Webmaster Tools"), tool("semrush", "Semrush"), tool("ahrefs", "Ahrefs")] },
  { key: "website", label: "Website and CMS", phrase: "website and CMS", job: "Holds and publishes the pages of a site.", tools: [tool("webflow", "Webflow"), tool("wordpresscom", "WordPress.com"), tool("wix", "Wix"), tool("contentful", "Contentful"), tool("sanity", "Sanity"), tool("shopify", "Shopify")] },
  { key: "docs-and-wiki", label: "Docs and wiki", phrase: "docs and wiki", job: "Holds the documents people read and edit together.", tools: [tool("notion", "Notion"), tool("confluence", "Confluence"), tool("googledocs", "Google Docs"), tool("coda", "Coda"), tool("outline", "Outline"), tool("sharepoint", "SharePoint")] },
  { key: "file-storage", label: "File storage", phrase: "file storage", job: "Holds files and folders.", tools: [tool("googledrive", "Google Drive"), tool("dropbox", "Dropbox"), tool("box", "Box"), tool("onedrive", "OneDrive"), tool("sharepoint", "SharePoint")] },
  { key: "team-chat", label: "Team chat", phrase: "team chat", job: "Carries the messages people send each other at work.", tools: [tool("slack", "Slack"), tool("teams", "Microsoft Teams"), tool("discord", "Discord"), tool("telegram", "Telegram")] },
  { key: "email", label: "Email", phrase: "email", job: "Sends and receives email.", tools: [tool("gmail", "Gmail"), tool("outlook", "Outlook"), tool("zohomail", "Zoho Mail")] },
  { key: "email-marketing", label: "Email marketing", phrase: "email marketing", job: "Sends email to a list and counts the opens.", tools: [tool("mailchimp", "Mailchimp"), tool("klaviyo", "Klaviyo"), tool("kit", "Kit"), tool("brevo", "Brevo"), tool("beehiiv", "Beehiiv"), tool("activecampaign", "ActiveCampaign"), tool("customerio", "Customer.io"), tool("sendgrid", "SendGrid")] },
  { key: "calendar", label: "Calendar", phrase: "calendar", job: "Holds meetings and free times.", tools: [tool("googlecalendar", "Google Calendar"), tool("outlook", "Outlook")] },
  { key: "scheduling", label: "Scheduling", phrase: "scheduling", job: "Lets a person outside book a time.", tools: [tool("calendly", "Calendly"), tool("cal", "Cal.com")] },
  { key: "crm", label: "CRM", phrase: "CRM", job: "Holds the people and the deals the organization sells to.", tools: [tool("hubspot", "HubSpot"), tool("salesforce", "Salesforce"), tool("pipedrive", "Pipedrive"), tool("attio", "Attio"), tool("close", "Close"), tool("zoho", "Zoho CRM")] },
  { key: "help-desk", label: "Help desk", phrase: "help desk", job: "Holds the tickets customers open and the replies.", tools: [tool("intercom", "Intercom"), tool("zendesk", "Zendesk"), tool("freshdesk", "Freshdesk"), tool("helpscout", "Help Scout"), tool("gorgias", "Gorgias"), tool("zohodesk", "Zoho Desk")] },
  { key: "accounting", label: "Accounting", phrase: "accounting", job: "Holds the invoices, the bills and the books.", tools: [tool("xero", "Xero"), tool("quickbooks", "QuickBooks"), tool("freshbooks", "FreshBooks"), tool("netsuite", "NetSuite"), tool("zohobooks", "Zoho Books")] },
  { key: "bank", label: "Bank", phrase: "bank", job: "Shows the money that comes in and goes out.", tools: [tool("mercury", "Mercury"), tool("plaid", "Plaid"), tool("brex", "Brex"), tool("ramp", "Ramp"), tool("wise", "Wise")] },
  { key: "payments", label: "Payments", phrase: "payments", job: "Takes payments from customers.", tools: [tool("stripe", "Stripe"), tool("paypal", "PayPal"), tool("square", "Square")] },
  { key: "code", label: "Code", phrase: "code", job: "Holds the code, the changes and the releases.", tools: [tool("github", "GitHub"), tool("gitlab", "GitLab"), tool("bitbucket", "Bitbucket")] },
  { key: "issue-tracking", label: "Issue tracking", phrase: "issue tracking", job: "Holds the issues and the work on them.", tools: [tool("linear", "Linear"), tool("jira", "Jira"), tool("asana", "Asana"), tool("clickup", "ClickUp"), tool("trello", "Trello"), tool("mondaycom", "monday.com"), tool("github", "GitHub")] },
  { key: "social-networks", label: "Social networks", phrase: "social networks", job: "Publishes posts and reads the replies.", tools: [tool("twitter", "X"), tool("linkedin", "LinkedIn"), tool("facebook", "Facebook"), tool("instagram", "Instagram"), tool("tiktok", "TikTok"), tool("reddit", "Reddit"), tool("pinterest", "Pinterest")] },
  { key: "video-hosting", label: "Video hosting", phrase: "video hosting", job: "Publishes videos and counts the views.", tools: [tool("youtube", "YouTube"), tool("vimeo", "Vimeo"), tool("wistia", "Wistia")] },
  { key: "applicant-tracking", label: "Applicant tracking", phrase: "applicant tracking", job: "Holds the job applications and where each one stands.", tools: [tool("greenhouse", "Greenhouse"), tool("lever", "Lever"), tool("ashby", "Ashby"), tool("workable", "Workable"), tool("bamboohr", "BambooHR")] },
  { key: "market-data", label: "Market data", phrase: "market data", job: "Gives filings, prices and records about businesses.", tools: [tool("secedgar", "SEC EDGAR"), tool("alphavantage", "Alpha Vantage"), tool("polygon", "Polygon"), tool("finnhub", "Finnhub")] },
  { key: "ai-assistants", label: "AI assistants", phrase: "AI assistants", job: "Answers the questions a person asks in a browser.", tools: [tool("chatgpt", "ChatGPT"), tool("perplexity", "Perplexity")] },
];

const BY_KEY = new Map(CONNECTOR_KINDS.map((kind) => [kind.key as string, kind]));

/** The kind with this key, or null. */
export function findKind(key: string): ConnectorKind | null {
  return BY_KEY.get(key) ?? null;
}

/** Every kind that lists this tool, in list order. Empty for a tool in "Other". */
export function kindsOf(identity: string): ConnectorKind[] {
  return CONNECTOR_KINDS.filter((kind) => kind.tools.some((entry) => entry.identity === identity));
}

/** The name a screen shows for a tool of any kind, or null for a tool in no kind. */
export function kindToolName(identity: string): string | null {
  for (const kind of CONNECTOR_KINDS) for (const entry of kind.tools) if (entry.identity === identity) return entry.name;
  return null;
}
```

  Add `export * from "./connectors/kinds";` to `packages/shared/src/index.ts` after line 44.

- [ ] **Step 4: Run it.** Expected: PASS. Run `pnpm typecheck`. Expected: exit 0.

- [ ] **Step 5: Commit.** `feat(shared): the connector kinds, with the tools of each`

---

## Task 3: A slot can name a kind, and an entry can name its deliveries

**Files:**
- Modify: `packages/shared/src/api/solutions.ts:595-639` (`SolutionConnectionOption`, `SolutionConnection`)
- Modify: `packages/shared/src/api/solutions.ts:657-664` (`SolutionStartingWork`)
- Modify: `packages/shared/src/api/solutions.ts:732` (`Solution`, after `startingWork`) and the `superRefine` at
  line 766
- Test: `packages/shared/src/api/solutions.test.ts`

This task adds the new fields beside `options`. `kind` is optional here. Task 23 makes it required and removes
`options`, after Tasks 4 to 20 give every slot a kind.

- [ ] **Step 1: Write the failing tests.** Add to `solutions.test.ts`. Build the entry from an existing one, so the
  test stays small:

```ts
import { WATCH_COMPETITORS } from "../solutions";

describe("a slot names a kind", () => {
  const withSlot = (slot: Record<string, unknown>, deliveries: unknown[] = []) =>
    Solution.safeParse({ ...WATCH_COMPETITORS, deliveries, startingWork: { ...WATCH_COMPETITORS.startingWork, connections: [{ key: "web", label: "Web analytics", purpose: "Read the visits.", options: [{ provider: "x", label: "X" }], ...slot }] } });

  it("takes a kind and a suggested tool of that kind", () => {
    const parsed = withSlot({ kind: "web-analytics", suggested: "googleanalytics" });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.startingWork.connections[0]).toMatchObject({ kind: "web-analytics", suggested: "googleanalytics" });
  });

  it("takes a kind with no suggestion", () => {
    expect(withSlot({ kind: "crm" }).data?.startingWork.connections[0]?.suggested).toBeNull();
  });

  it("refuses a kind that does not exist, and a suggestion from another kind", () => {
    expect(withSlot({ kind: "no-such-kind" }).success).toBe(false);
    expect(withSlot({ kind: "web-analytics", suggested: "gmail" }).success).toBe(false);
  });

  it("takes a delivery with a key, a kind, a label and a purpose, and no product", () => {
    const parsed = withSlot({ kind: "crm" }, [{ key: "card-store", kind: "docs-and-wiki", label: "Where the cards are kept", purpose: "Hold the cards." }]);
    expect(parsed.data?.deliveries).toEqual([{ key: "card-store", kind: "docs-and-wiki", label: "Where the cards are kept", purpose: "Hold the cards." }]);
  });

  it("refuses a delivery key that a slot also uses", () => {
    expect(withSlot({ kind: "crm" }, [{ key: "web", kind: "docs-and-wiki", label: "Docs", purpose: "Hold them." }]).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/shared test src/api/solutions.test.ts`. Expected: FAIL, the
  parsed slot has no `kind`.

- [ ] **Step 3: Write the code.** In `solutions.ts`, import `ConnectorKindKey` and `findKind` from
  `../connectors/kinds`.
  - Make `options` optional in `SolutionConnection` for now: `options: z.array(SolutionConnectionOption).min(1).max(12).optional(),`.
    Leave a comment: "Task 23 removes it."
  - After `options`, add:

```ts
    /** The kind of tool the slot needs. The setup task offers every tool of the kind. */
    kind: ConnectorKindKey.optional(),
    /**
     * A tool of that kind, by catalogue identity, or null. The setup task lists it first unless another tool of
     * the kind is already connected.
     */
    suggested: z.string().min(1).max(120).nullable().default(null),
```

  - Before `SolutionStartingWork`, add:

```ts
/**
 * Where the team puts its work for people to read: the store the cards go in, the channel sellers read.
 *
 * A delivery names no product and makes no setup task. The lead picks the tool in the plan, from the
 * organization's connections.
 */
export const SolutionDelivery = z
  .object({
    key: Slug,
    kind: ConnectorKindKey,
    /** The home in the words of the job: `Where sellers read`. */
    label: z.string().min(1).max(120),
    /** What the team puts there. */
    purpose: z.string().min(1).max(500),
  })
  .meta({ id: "SolutionDelivery" });
export type SolutionDelivery = z.infer<typeof SolutionDelivery>;
```

  - In `Solution`, after `startingWork` (line 732): `deliveries: z.array(SolutionDelivery).max(10).default([]),`
  - In the `superRefine`, after the loop at line 768:

```ts
    // A suggestion is a tool of the slot's kind, or the setup task would list a tool that does another job.
    solution.startingWork.connections.forEach((slot, index) => {
      if (slot.kind && slot.suggested !== null && !findKind(slot.kind)?.tools.some((tool) => tool.identity === slot.suggested)) {
        at(["startingWork", "connections", index, "suggested"], `${slot.suggested} is not a tool of ${slot.kind}`);
      }
    });
    // A slot and a delivery share one key space: the plan names a delivery by its key.
    const slotKeys = new Set(solution.startingWork.connections.map((slot) => slot.key));
    solution.deliveries.forEach((delivery, index) => {
      if (slotKeys.has(delivery.key)) at(["deliveries", index, "key"], `A slot already uses the key ${delivery.key}`);
    });
```

  - Add `"SolutionDelivery"` to the exact component list in `apps/server/src/routes/openapi.test.ts:890` region
    (next to `"SolutionConnectionOption"`).

- [ ] **Step 4: Run** the shared tests, `pnpm --filter @hindsight-os/server test src/routes/openapi.test.ts` and
  `pnpm typecheck`. Every reader of `options` still compiles only if it handles `undefined`. Fix each place
  `pnpm typecheck` names with `slot.options ?? []`. Task 23 removes these reads.

- [ ] **Step 5: Commit.** `feat(shared): a slot can name a kind, and an entry names its deliveries`

---

## Tasks 4 to 20: the audit of the entries

Each of these tasks audits one entry. "Build your own" (`start-from-nothing.ts`) has no slot and needs no task.
Task 23 checks it with the rest.

The rule, from §8 of the spec:

- A slot whose purpose reads, counts or watches is a read slot. It stays in `startingWork.connections`. It gets a
  `kind` and a `suggested` tool, or `suggested: null` for a slot that names a job and no product today.
- A slot whose purpose publishes, holds or sends work for people to read is a delivery. It moves to the entry's
  `deliveries`, with its key, a kind, a label and a purpose. The label and the purpose name no product.
- A slot that does both is a read slot.

Keep `options` on each read slot in these tasks. Task 23 removes `options` from every entry at once.

The decisions, slot by slot. The "Today's title" column is what `connectionWorkTitle` wrote on 2026-11-02, for
every slot of every entry. Task 21 copies it into the migration.

| Task | Entry | Slot key | Today's title | Read or delivery | Kind | Suggested |
| --- | --- | --- | --- | --- | --- | --- |
| 4 | `run-a-youtube-channel` | `google` | Connect Google | read | `video-hosting` | `youtube` |
| 5 | `automate-seo-strategy` | `search-console` | Connect Search Console | read | `search-performance` | `googlesearchconsole` |
| 5 | | `site` | Pick where your pages are published | delivery | `website` | |
| 6 | `get-recommended-in-ai-tools` | `chatgpt` | Connect ChatGPT | read | `ai-assistants` | `chatgpt` |
| 6 | | `site` | Pick where your pages are published | delivery | `website` | |
| 7 | `publish-long-form-content` | `google-analytics` | Connect Google Analytics | read | `web-analytics` | `googleanalytics` |
| 7 | | `site` | Pick where your pages are published | delivery | `website` | |
| 7 | | `video-host` | Pick where your videos are published | delivery | `video-hosting` | |
| 8 | `distribute-content-on-social` | `social-accounts` | Pick where you post | delivery | `social-networks` | |
| 8 | | `published-work` | Pick where your work is published | read | `website` | null |
| 9 | `turn-visitors-into-customers` | `product-analytics` | Connect PostHog | read | `product-analytics` | `posthog` |
| 9 | | `site` | Pick where your pages are published | delivery | `website` | |
| 10 | `book-qualified-meetings` | `email` | Connect Gmail | delivery | `email` | |
| 10 | | `booking` | Connect Calendly | read | `scheduling` | `calendly` |
| 10 | | `crm` | Pick where your leads live | delivery | `crm` | |
| 11 | `run-social-media` | `social-accounts` | Pick where you post | read (posts and reads) | `social-networks` | null |
| 11 | | `file-store` | Connect Google Drive | delivery | `file-storage` | |
| 12 | `write-and-send-the-newsletter` | `sender` | Connect Mailchimp | read (sends and reads) | `email-marketing` | `mailchimp` |
| 13 | `answer-support-tickets` | `help-desk` | Connect Intercom | read | `help-desk` | `intercom` |
| 13 | | `email` | Connect Gmail | read (reads and answers) | `email` | `gmail` |
| 14 | `keep-documentation-up-to-date` | `code` | Connect GitHub | read | `code` | `github` |
| 14 | | `docs-site` | Pick where your documentation is published | delivery | `docs-and-wiki` | |
| 15 | `process-vendor-invoices` | `accounting` | Connect Xero | read | `accounting` | `xero` |
| 15 | | `invoice-inbox` | Connect Gmail | read | `email` | `gmail` |
| 15 | | `bank` | Pick where the money leaves | read | `bank` | null |
| 16 | `order-to-cash` | `crm` | Connect HubSpot | read | `crm` | `hubspot` |
| 16 | | `email` | Connect Gmail | delivery | `email` | |
| 16 | | `bank` | Connect Mercury | read | `bank` | `mercury` |
| 16 | | `accounting` | Pick where invoices are filed | delivery | `accounting` | |
| 17 | `screen-and-schedule-job-applicants` | `calendar` | Connect Google Calendar | read | `calendar` | `googlecalendar` |
| 17 | | `email` | Connect Gmail | read (reads and answers) | `email` | `gmail` |
| 17 | | `applicant-tracking` | Pick where applications arrive | read | `applicant-tracking` | null |
| 18 | `onboard-new-employees` | `email` | Connect Gmail | delivery | `email` | |
| 18 | | `calendar` | Connect Google Calendar | delivery | `calendar` | |
| 18 | | `documents` | Connect Google Drive | delivery | `file-storage` | |
| 19 | `watch-competitors` | `where-sellers-read` | Connect Slack | delivery | `team-chat` | |
| 19 | | `card-store` | Connect Notion | delivery | `docs-and-wiki` | |
| 20 | `look-for-investment-opportunities` | `memo-store` | Connect Notion | delivery | `docs-and-wiki` | |
| 20 | | `email` | Connect Gmail | delivery | `email` | |
| 20 | | `data-source` | Pick where funding records come from | read | `market-data` | null |

The labels and purposes of the deliveries. Each one names the home in the words of the job:

| Entry / key | Label | Purpose |
| --- | --- | --- |
| every `site` | Where your pages are published | the slot's first sentence today ("Publish the page.", "Publish the article.", "Serve both arms of a test.") |
| `publish-long-form-content/video-host` | Where your videos are published | Publish the explainer video. |
| `distribute-content-on-social/social-accounts` | Where you post | Post each approved version. |
| `book-qualified-meetings/email` | Where the messages are sent from | Send the first message and the chases. |
| `book-qualified-meetings/crm` | Where your leads live | Record the lead where the rest of the organization reads it. |
| `run-social-media/file-store` | Where the pictures are kept | Hold the pictures a post uses. |
| `keep-documentation-up-to-date/docs-site` | Where your documentation is published | Publish the rewritten page. |
| `order-to-cash/email` | Where invoices are sent from | Send the invoice and chase it. |
| `order-to-cash/accounting` | Where invoices are filed | File the invoice. |
| `onboard-new-employees/email` | Where the messages are sent from | Write to the new person, the manager and the vendor. |
| `onboard-new-employees/calendar` | Where the meetings go | Put the first week's meetings on the calendar. |
| `onboard-new-employees/documents` | Where the reading is kept | Hold the reading a new person gets. |
| `watch-competitors/where-sellers-read` | Where sellers read | Publish the card where the people who sell will see it. |
| `watch-competitors/card-store` | Where the cards are kept | Hold the cards, one per competitor. |
| `look-for-investment-opportunities/memo-store` | Where the memos are kept | Hold the memos and the rules. |
| `look-for-investment-opportunities/email` | Where the memo is sent from | Send the memo to the people who read it. |

One read slot purpose names a product that the person may not use: `process-vendor-invoices/bank` says "Without
it, Xero confirms the payment." Change it to "Without it, the accounting tool confirms the payment." in Task 15.

### The test, written once in Task 4

Add this block to `packages/shared/src/solutions/the-twelve.test.ts`. Task 4 writes it with its own rows. Each
later task adds its rows to `AUDIT`.

```ts
import { CONNECTOR_KINDS, findKind } from "../connectors/kinds";

/** §8: each slot of each entry, as read slot `[kind, suggested]` or as delivery `kind`. */
const AUDIT: Record<string, { reads: Record<string, [string, string | null]>; deliveries: Record<string, string> }> = {
  "run-a-youtube-channel": { reads: { google: ["video-hosting", "youtube"] }, deliveries: {} },
};

describe("the audit of the slots", () => {
  it.each(Object.entries(AUDIT))("%s names a kind on each read slot, and moves each delivery out of setup", (key, want) => {
    const entry = SOLUTIONS[key]!;
    expect(Object.fromEntries(entry.startingWork.connections.map((slot) => [slot.key, [slot.kind, slot.suggested]]))).toEqual(want.reads);
    expect(Object.fromEntries(entry.deliveries.map((delivery) => [delivery.key, delivery.kind]))).toEqual(want.deliveries);
  });

  /** A delivery is where the lead puts the work. The lead picks the tool in the plan, so the entry names none. */
  it("names no product in a delivery", () => {
    const names = CONNECTOR_KINDS.flatMap((kind) => kind.tools.map((tool) => tool.name)).filter((name) => name.length >= 4);
    for (const entry of Object.values(SOLUTIONS)) {
      for (const delivery of entry.deliveries) {
        for (const name of names) {
          const word = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
          expect(`${delivery.label} ${delivery.purpose}`, `${entry.key}/${delivery.key}`).not.toMatch(word);
        }
        expect(findKind(delivery.kind), `${entry.key}/${delivery.key}`).not.toBeNull();
      }
    }
  });
});
```

### The steps of each audit task

- [ ] **Step 1: Write the failing test.** Add the entry's row to `AUDIT`, from the table above. A read slot is
  `key: [kind, suggested]`. A delivery is `key: kind`.
- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/shared test src/solutions/the-twelve.test.ts`. Expected: FAIL
  on the entry's row.
- [ ] **Step 3: Change the entry.** In `packages/shared/src/solutions/<key>.ts`, in `startingWork.connections`:
  - Add `kind` and `suggested` to each read slot. Keep `options`.
  - Move each delivery to a new top-level `deliveries: [...]`, after `startingWork`, with the label and purpose
    from the table. Delete it from `connections`.
  - Search the rest of the file for the product name of each delivery. Today none of the entries names one outside
    its `connections` lines. If a charter or a routine names one, replace it with the delivery's label.
- [ ] **Step 4: Fix the existing tests the move breaks.**
  - `the-twelve.test.ts:288-298` ("each ask a person at least one question") asserts `connections.length > 0`.
    Task 18 and Task 19 leave an entry with no read slot. In Task 18, change the line to
    `expect(connections.length + solution.deliveries.length, solution.key).toBeGreaterThan(0);`.
  - `the-twelve.test.ts:517-525` ("makes Slack and Notion optional") reads the old slots of `watch-competitors`. In
    Task 19, replace it with a test that `entry().deliveries.map((d) => [d.key, d.kind])` equals
    `[["where-sellers-read", "team-chat"], ["card-store", "docs-and-wiki"]]` and that
    `entry().startingWork.connections` is empty.
  - `apps/server/src/services/catalog-plan.test.ts:65` expects the titles "Connect Notion" and "Connect Slack" for
    `watch-competitors`. In Task 19, remove both from the expected list.
  - `apps/server/src/services/solutions.test.ts:518` expects "Pick where invoices are filed" for `order-to-cash`.
    In Task 16, remove it from the expected list.
  - Run `git grep -n "<slot title>" apps packages` for each delivery's title. Fix every other test that expects a
    setup task for a slot that moved.
- [ ] **Step 5: Run** the shared tests, `pnpm --filter @hindsight-os/skills-catalog test`, the server tests
  `src/services/solutions.test.ts` and `src/services/catalog-plan.test.ts`, `pnpm typecheck` and `pnpm lint:words`.
  Expected: PASS and exit 0.
- [ ] **Step 6: Commit.** `feat(shared): <card title> names the kind of each slot, and its delivery homes`

### Task 4: Run a YouTube channel
### Task 5: Automate SEO strategy
### Task 6: Get recommended in AI tools
### Task 7: Publish long-form content
### Task 8: Distribute content on social
### Task 9: Turn visitors into customers
### Task 10: Book qualified meetings
### Task 11: Run social media
### Task 12: Write and send the newsletter
### Task 13: Answer support tickets
### Task 14: Keep documentation up to date
### Task 15: Process vendor invoices
### Task 16: Order to cash
### Task 17: Screen and schedule job applicants
### Task 18: Onboard new employees
### Task 19: Watch competitors
### Task 20: Look for investment opportunities

Each task follows the six steps above, with the rows of its entry from the two tables.

---

## Task 21: A connect task carries its slot

**Files:**
- Modify: `packages/db/src/schema.ts:452-530` (`tasks`, after `movesMeasureId` at line 512)
- Create: `packages/db/migrations/0036_connect_task_slot.sql` (with `pnpm --filter @hindsight-os/db generate`)
- Test: `packages/db/src/migrate.test.ts`

- [ ] **Step 1: Write the failing tests.** Add to `migrate.test.ts`, after the 0035 block. Copy `fillStatements`
  from the 0035 block (line 604) into a helper that takes the file name.

```ts
describe("0036 a connect task carries its slot", () => {
  it("0036 adds the slot key and the picked tool to a task", async () => {
    expect(await columnNames("tasks")).toEqual(expect.arrayContaining(["setup_slot_key", "setup_tool_identity"]));
  });

  it("0036 fills the slot key from today's title, once, and only for the entry that wrote the title", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into hindsight_os.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Finance team', 'finance-team')`;
    const cash = newId();
    const other = newId();
    await t.sql`
      insert into hindsight_os.business_functions (id, company_id, team_id, name, slug, solution_key)
      values (${cash}, ${c.id}, ${teamId}, 'Cash', 'cash', 'order-to-cash'), (${other}, ${c.id}, ${teamId}, 'Docs', 'docs', 'keep-documentation-up-to-date')`;
    const task = async (functionId: string, title: string, n: number) => {
      const id = newId();
      await t.db.insert(tasks).values({ id, companyId: c.id, identifier: `ACME-${n}`, title, businessFunctionId: functionId });
      return id;
    };
    const hubspot = await task(cash, "Connect HubSpot", 1);
    const filed = await task(cash, "Pick where invoices are filed", 2);
    const plan = await task(cash, "Write the plan", 3);
    // The title belongs to order-to-cash. The same title on another entry's function gets no key.
    const stray = await task(other, "Connect HubSpot", 4);

    const statements = await fillStatements("0036_connect_task_slot.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const rows = await t.sql<{ id: string; setup_slot_key: string | null }[]>`select id, setup_slot_key from hindsight_os.tasks where company_id = ${c.id}`;
    const keyOf = new Map(rows.map((row) => [row.id, row.setup_slot_key]));
    expect(keyOf.get(hubspot)).toBe("crm");
    expect(keyOf.get(filed)).toBe("accounting");
    expect(keyOf.get(plan)).toBeNull();
    expect(keyOf.get(stray)).toBeNull();
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/db test src/migrate.test.ts`. Expected: FAIL, no column
  `setup_slot_key`.

- [ ] **Step 3: Add the columns.** In `tasks`, after `movesMeasureId`:

```ts
    /**
     * The catalog slot a connect task came from, by its key. A screen finds the task by this key, so a new title
     * does not lose it. Null for every other task.
     */
    setupSlotKey: text("setup_slot_key"),
    /** The tool the person picked for that slot, by catalogue identity. Null until the person picks one. */
    setupToolIdentity: text("setup_tool_identity"),
```

  Run `pnpm --filter @hindsight-os/db generate --name connect_task_slot`. It writes `0036_connect_task_slot.sql` and
  its journal entry. Append the fill. The map is the "Today's title" column of the audit table, one row per slot:

```sql
--> statement-breakpoint
-- A connect task that predates the slot key gets it from the title it was written with.
UPDATE "hindsight_os"."tasks" AS t SET "setup_slot_key" = m.slot_key
  FROM "hindsight_os"."business_functions" AS f,
  (VALUES
    ('run-a-youtube-channel', 'Connect Google', 'google'),
    ('automate-seo-strategy', 'Connect Search Console', 'search-console'),
    ('automate-seo-strategy', 'Pick where your pages are published', 'site'),
    ('get-recommended-in-ai-tools', 'Connect ChatGPT', 'chatgpt'),
    ('get-recommended-in-ai-tools', 'Pick where your pages are published', 'site'),
    ('publish-long-form-content', 'Connect Google Analytics', 'google-analytics'),
    ('publish-long-form-content', 'Pick where your pages are published', 'site'),
    ('publish-long-form-content', 'Pick where your videos are published', 'video-host'),
    ('distribute-content-on-social', 'Pick where you post', 'social-accounts'),
    ('distribute-content-on-social', 'Pick where your work is published', 'published-work'),
    ('turn-visitors-into-customers', 'Connect PostHog', 'product-analytics'),
    ('turn-visitors-into-customers', 'Pick where your pages are published', 'site'),
    ('book-qualified-meetings', 'Connect Gmail', 'email'),
    ('book-qualified-meetings', 'Connect Calendly', 'booking'),
    ('book-qualified-meetings', 'Pick where your leads live', 'crm'),
    ('run-social-media', 'Pick where you post', 'social-accounts'),
    ('run-social-media', 'Connect Google Drive', 'file-store'),
    ('write-and-send-the-newsletter', 'Connect Mailchimp', 'sender'),
    ('answer-support-tickets', 'Connect Intercom', 'help-desk'),
    ('answer-support-tickets', 'Connect Gmail', 'email'),
    ('keep-documentation-up-to-date', 'Connect GitHub', 'code'),
    ('keep-documentation-up-to-date', 'Pick where your documentation is published', 'docs-site'),
    ('process-vendor-invoices', 'Connect Xero', 'accounting'),
    ('process-vendor-invoices', 'Connect Gmail', 'invoice-inbox'),
    ('process-vendor-invoices', 'Pick where the money leaves', 'bank'),
    ('order-to-cash', 'Connect HubSpot', 'crm'),
    ('order-to-cash', 'Connect Gmail', 'email'),
    ('order-to-cash', 'Connect Mercury', 'bank'),
    ('order-to-cash', 'Pick where invoices are filed', 'accounting'),
    ('screen-and-schedule-job-applicants', 'Connect Google Calendar', 'calendar'),
    ('screen-and-schedule-job-applicants', 'Connect Gmail', 'email'),
    ('screen-and-schedule-job-applicants', 'Pick where applications arrive', 'applicant-tracking'),
    ('onboard-new-employees', 'Connect Gmail', 'email'),
    ('onboard-new-employees', 'Connect Google Calendar', 'calendar'),
    ('onboard-new-employees', 'Connect Google Drive', 'documents'),
    ('watch-competitors', 'Connect Slack', 'where-sellers-read'),
    ('watch-competitors', 'Connect Notion', 'card-store'),
    ('look-for-investment-opportunities', 'Connect Notion', 'memo-store'),
    ('look-for-investment-opportunities', 'Connect Gmail', 'email'),
    ('look-for-investment-opportunities', 'Pick where funding records come from', 'data-source')
  ) AS m(solution_key, title, slot_key)
  WHERE f."id" = t."business_function_id" AND f."solution_key" = m.solution_key AND t."title" = m.title AND t."setup_slot_key" IS NULL;
```

  The map holds the titles of slots that Tasks 4 to 20 moved to `deliveries`, too. A delivery is not in
  `startingWork.connections`, so no screen reads that key. It is kept so that the map is the whole of today's
  titles.

- [ ] **Step 4: Run the DB tests.** Expected: PASS. Apply the migration to the dev database with
  `pnpm --filter @hindsight-os/db migrate`. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(db): a connect task carries its slot key and the tool the person picked`

---

## Task 22: Who can reach each tool, the pending connect, and the access request's tool

**Files:**
- Modify: `packages/db/src/schema.ts` (`accessRequests` at line 4258; four new tables after `toolConnections` at
  line 1265)
- Modify: `packages/db/src/tables.ts` (`EXPECTED_TABLES`)
- Modify: `apps/server/src/services/portability-map.ts` (`TABLE_PORTABILITY`)
- Create: `packages/db/migrations/0037_connection_scope.sql` (generated)
- Test: `packages/db/src/migrate.test.ts`, `apps/server/src/services/portability-map.test.ts`

- [ ] **Step 1: Write the failing tests.**

```ts
describe("0037 who can reach a tool", () => {
  it("0037 adds the scope, the team list and the agent switch per connection and tool, and the pending connect", async () => {
    expect(await tableNames()).toEqual(expect.arrayContaining(["connector_scopes", "connector_scope_teams", "connector_agent_off", "pending_connects"]));
    expect(await columnNames("connector_scopes")).toEqual(["company_id", "connection_id", "created_at", "identity", "scope", "updated_at"]);
    expect(await columnNames("connector_scope_teams")).toEqual(["company_id", "connection_id", "created_at", "identity", "team_id"]);
    expect(await columnNames("connector_agent_off")).toEqual(["agent_id", "company_id", "connection_id", "created_at", "identity"]);
    expect(await columnNames("tool_connections")).not.toContain("scope");
    expect(await columnNames("access_requests")).toEqual(expect.arrayContaining(["identity", "kind"]));
    expect(await columnNames("pending_connects")).toEqual(["company_id", "created_at", "id", "identity", "oauth_state", "provider", "return_path", "user_id"]);
  });

  it("0037 refuses a scope other than organization or teams", async () => {
    const checks = await t.sql<{ conname: string }[]>`select conname from pg_constraint where conname = 'connector_scopes_scope'`;
    expect(checks).toHaveLength(1);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});
```

  `EXPECTED_TABLES` is asserted equal to the migrated table list by an existing test, so that test also fails until
  Step 3 adds the names. The portability test fails until the map classifies them.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the schema.**
  - After `toolConnections`, three tables keyed by connection and identity. The same schema serves a direct
    connection (one identity: its own application's) and an aggregator connection (one identity per tool):

```ts
/**
 * Who can use one tool of one connection. No row means `organization`: every agent.
 *
 * The identity is a catalogue identity. A direct connection has one: its own application's. An aggregator
 * connection has one per tool it holds, so the person can set one Composio tool apart from the others.
 */
export const connectorScopes = hos.table(
  "connector_scopes",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    scope: text("scope").notNull().default("organization"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.connectionId, t.identity] }),
    check("connector_scopes_scope", sql`${t.scope} in ('organization', 'teams')`),
    index("connector_scopes_company_idx").on(t.companyId),
  ],
);

/** The teams one tool with scope `teams` reaches. Read only when the scope is `teams`. */
export const connectorScopeTeams = hos.table(
  "connector_scope_teams",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    teamId: uuid("team_id").notNull().references((): AnyPgColumn => teams.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.identity, t.teamId] }), index("connector_scope_teams_company_idx").on(t.companyId)],
);

/** One row turns one agent off for one tool of one connection. The tool's scope does not change. */
export const connectorAgentOff = hos.table(
  "connector_agent_off",
  {
    companyId: companyId(),
    connectionId: uuid("connection_id").notNull().references(() => toolConnections.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    agentId: uuid("agent_id").notNull().references((): AnyPgColumn => agents.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.identity, t.agentId] }), index("connector_agent_off_company_idx").on(t.companyId)],
);

/**
 * A connect through an aggregator the organization does not hold yet.
 *
 * The person clicked Connect on a tool. The organization sets up the aggregator first. This row carries the tool
 * and the page to return to across that setup. It is deleted when the connect finishes, fails, or is 1 hour old.
 */
export const pendingConnects = hos.table(
  "pending_connects",
  {
    id: uuid("id").primaryKey(),
    companyId: companyId(),
    provider: text("provider").notNull(),
    identity: text("identity").notNull(),
    /** A path in the web app, such as `/c/acme/tasks/ACME-3`. Never a full URL. */
    returnPath: text("return_path").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Set when the aggregator's own sign-in starts. The callback finds the row by it. */
    oauthState: text("oauth_state"),
    createdAt: createdAt(),
  },
  (t) => [
    check("pending_connects_provider", sql`${t.provider} in ('composio', 'arcade')`),
    check("pending_connects_return_path", sql`${t.returnPath} ~ '^/[^/]'`),
    uniqueIndex("pending_connects_oauth_state_uq").on(t.oauthState),
  ],
);
```

  `primaryKey` comes from `drizzle-orm/pg-core`. Add it to that import if the file does not import it yet.
  - In `accessRequests`, after `taskId`:

```ts
    /** The tool the agent asked for, by catalogue identity. With it, the request lists the ways to connect. */
    identity: text("identity"),
    /** The kind of tool the agent asked for. With it, the request lists the tools of the kind. */
    kind: text("kind"),
```

  - Add `"connector_agent_off"`, `"connector_scope_teams"`, `"connector_scopes"` and `"pending_connects"` to
    `EXPECTED_TABLES` in alphabetical place.
  - In `apps/server/src/services/portability-map.ts`, classify the three scope tables as `secret`, the class of
    `tool_connections` (line 156): they mean nothing without that connection. Classify `pending_connects` as `runtime`: it is
    an hour of state and does not travel.
  - Run `pnpm --filter @hindsight-os/db generate --name connection_scope`.

- [ ] **Step 4: Run** the DB tests and `pnpm --filter @hindsight-os/server test src/services/portability-map.test.ts`.
  Expected: PASS. Apply the migration with `pnpm --filter @hindsight-os/db migrate`. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(db): each tool of a connection has a scope, and a connect can wait for its aggregator`

---

## Task 23: Every slot names a kind, and the connect task carries its slot

**Files:**
- Modify: `packages/shared/src/api/solutions.ts:595-639` (remove `SolutionConnectionOption`; `kind` required)
- Modify: `packages/shared/src/solutions/connection-work.ts`
- Modify: the 17 entries in `packages/shared/src/solutions/` (delete every `options` line)
- Modify: `packages/shared/src/solutions/the-twelve.test.ts:300-329`
- Modify: `packages/shared/src/api/tasks.ts:66-70` (`taskShape`)
- Modify: `apps/server/src/repos/tasks.ts:11-40` (`toTask`)
- Modify: `apps/server/src/services/tasks.ts:1008` (`createWithin`, the `extra` argument) and `:1040-1060`
- Modify: `apps/server/src/services/solutions.ts:14`, `:32`, `:129-173`, `:407-433`, `:750-770`
- Modify: `apps/server/src/routes/openapi.test.ts:890` (remove `"SolutionConnectionOption"`)
- Modify: `apps/web/src/lib/team-work.ts:245-285` (`connectionStates`, `platformOf`)
- Modify: `apps/web/src/components/connectors/requested-connections.tsx:40`, `:54-56`
- Modify: web fixtures: `apps/web/src/components/catalog/test-fixtures.ts:63-64`, `:82`;
  `apps/web/src/components/teams/test-fixtures.ts:347`; the `Task` builder in `apps/web/src/test/fixtures.ts`
- Test: `packages/shared/src/solutions/the-twelve.test.ts`, `apps/server/src/services/solutions.test.ts`,
  `apps/web/src/lib/team-work.test.ts`, `apps/web/src/components/connectors/connectors-page.test.tsx`

This task changes every reader of `options` in one commit. The reason: `options` is a required part of the type
until it is gone, and `pnpm typecheck` covers the server and the web together.

What replaces each reader (§3.2 of the spec):

| Reader | After |
| --- | --- |
| `chosenTool` (`solutions.ts:145`) | removed, with its `picks` argument |
| `instructionFor` (`:158`) | a sentence from the kind and the suggested tool |
| `originOfSlot` (`:166`) | the origin of the suggested tool's `signInUrl`, or null |
| the task description (`:424`) | the purpose and the kind |
| `connectionWorkTitle` | "Connect <kind phrase>" |
| `requested-connections.tsx:40,55` | the picked tool, else the suggested tool, else the kind label |
| `platformOf` (`team-work.ts:283`) | the name of the picked tool, else the suggested tool, of the first read slot |

- [ ] **Step 1: Write the failing tests.**
  - In `the-twelve.test.ts`, replace the two tests at lines 300-329 ("names the product on every required slot..."
    and "give every slot a place to sign in...") with:

```ts
  /** §3.2: a slot names a kind. The task title names the kind, so a new tool of the kind needs no new title. */
  it("names a kind on every slot of every entry, and titles its task by the kind", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const slot of solution.startingWork.connections) {
        const at = `${solution.key}/${slot.key}`;
        const kind = findKind(slot.kind);
        expect(kind, at).not.toBeNull();
        expect(connectionWorkTitle(slot), at).toBe(`Connect ${kind!.phrase}`);
        expect("options" in slot, at).toBe(false);
      }
    }
  });
```

  - In `apps/server/src/services/solutions.test.ts`:
    - Line 158: change `"Connect Google"` to `"Connect video hosting"`. Line 169 and line 836: the same.
    - Line 192: the ask keeps account `"Google"` and origin `https://accounts.google.com` (from the `youtube`
      sign-in page in `builtin.json`). Change only the title to `"Connect video hosting"`.
    - Add:

```ts
  it("writes the slot key on each connect task, and no picked tool", async () => {
    const owed = await setupRequestsOf(ctx, companyId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, connect.task.id));
    expect(row).toMatchObject({ setupSlotKey: "google", setupToolIdentity: null });
  });

  it("describes a connect task by the purpose and the kind, and suggests a tool", async () => {
    const owed = await setupRequestsOf(ctx, companyId);
    const connect = owed.find(({ task }) => task.title === "Connect video hosting")!;
    expect(connect.task.description).toContain("The channel lives under this login.");
    expect(connect.task.description).toContain("video hosting");
    expect(connect.task.description).not.toContain("Sign in at");
    expect(connect.request.payload.prompt).toBe("Connect a tool for video hosting. The team suggests YouTube. The channel lives under this login. The team creates it as a Brand Account, uploads to it, and reads its numbers.");
  });
```

    Read how the test at line 169 reads the request's prompt. Use the same field path.
  - In `apps/web/src/lib/team-work.test.ts`, add:

```ts
describe("connectionStates", () => {
  it("finds the connect task by its slot key, whatever its title says", () => {
    const solution = videoSolution(); // read which builder the file uses for a solution with a slot
    const slot = solution.startingWork.connections[0]!;
    const task = workProduct({ title: "An old title", setupSlotKey: slot.key, businessFunctionId: FUNCTION_ID, status: "done", resolution: "Connected." });
    expect(connectionStates(solution, FUNCTION_ID, [task])[0]).toMatchObject({ connected: true, task: { id: task.id } });
  });

  it("finds no task when no task carries the slot key, as a missing task does today", () => {
    const solution = videoSolution();
    const task = workProduct({ title: connectionWorkTitle(solution.startingWork.connections[0]!), setupSlotKey: null, businessFunctionId: FUNCTION_ID });
    expect(connectionStates(solution, FUNCTION_ID, [task])[0]).toMatchObject({ connected: false, task: null });
  });
});

describe("platformOf", () => {
  it("names the tool the person picked, else the suggested tool", () => {
    const solution = videoSolution();
    const slot = solution.startingWork.connections[0]!;
    const picked = workProduct({ setupSlotKey: slot.key, setupToolIdentity: "vimeo", businessFunctionId: FUNCTION_ID });
    expect(platformOf(solution, FUNCTION_ID, [picked])).toBe("Vimeo");
    const open = workProduct({ setupSlotKey: slot.key, setupToolIdentity: null, businessFunctionId: FUNCTION_ID });
    expect(platformOf(solution, FUNCTION_ID, [open])).toBe("YouTube");
  });
});
```

    The file already has a builder for a work product and a solution. Use those names, and the function id it
    uses. Give the fixture slot `kind: "video-hosting", suggested: "youtube"`.
  - In `apps/web/src/components/connectors/connectors-page.test.tsx:40`, the link name stays "Connect YouTube": it
    is the suggested tool of the fixture slot. Change the requested task in lines 48 and 56 to carry
    `setupSlotKey: slot.key`.

- [ ] **Step 2: Run them.** Expected: FAIL. The shared test fails on `"options" in slot`. The server tests fail on
  the title. The web tests fail on `setupSlotKey`.

- [ ] **Step 3: Write the shared code.**
  - In `solutions.ts`, delete `SolutionConnectionOption` (lines 595-611). In `SolutionConnection`, delete `options`
    and make `kind: ConnectorKindKey` required. Rewrite the doc comment: "A tool the function reads from, by kind.
    It becomes a task owed to a person. The task lists every tool of the kind."
  - Delete each `options: [...]` from the 17 entries. A slot with `suggested: null` stays so.
  - In `connection-work.ts`, rewrite the doc comment and the function:

```ts
import { findKind } from "../connectors/kinds";
import type { SolutionConnection } from "../api/solutions";

/**
 * The title of the connect task one slot files: "Connect web analytics".
 *
 * The title names the kind, so it stays right whichever tool of the kind the person connects. A screen finds the
 * task by its slot key (`tasks.setup_slot_key`), not by this title.
 */
export function connectionWorkTitle(connection: Pick<SolutionConnection, "kind">): string {
  return `Connect ${findKind(connection.kind)?.phrase ?? connection.kind}`;
}
```

  - In `packages/shared/src/api/tasks.ts`, after `movesMeasureId` in `taskShape`:

```ts
  /** The catalog slot a connect task came from. Null for every other task. */
  setupSlotKey: z.string().nullable(),
  /** The tool the person picked for that slot, by catalogue identity. Null until the person picks one. */
  setupToolIdentity: z.string().nullable(),
```

- [ ] **Step 4: Write the server code.**
  - `repos/tasks.ts` `toTask`: add `setupSlotKey: row.setupSlotKey, setupToolIdentity: row.setupToolIdentity`.
  - `services/tasks.ts` `createWithin`: add `setupSlotKey?: string` to the `extra` argument, and
    `setupSlotKey: extra.setupSlotKey ?? null,` to the insert, beside `movesMeasureId`.
  - `services/solutions.ts`:
    - Remove `SolutionConnectionOption` from the import at line 32. Import `findKind` and `kindToolName` from
      `@hindsight-os/shared`. Import the catalogue as `connectors.ts:1` does, to read a tool's `signInUrl`:

```ts
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };

/** The sign-in page of a tool, by identity. Read once from the catalogue. */
const SIGN_IN_URLS = new Map((catalogue as { connectors: { identity: string; signInUrl?: string | null }[] }).connectors.flatMap((entry) => (entry.signInUrl ? [[entry.identity, entry.signInUrl] as const] : [])));
```

    - Delete `chosenTool` (lines 139-149).
    - Replace `instructionFor` and `originOfSlot` (lines 151-173):

```ts
/**
 * What a connect task tells the person to do: connect a tool of the slot's kind. The task lists the tools and the
 * ways to connect each one, so the sentence names the kind and the suggested tool only.
 */
export function instructionFor(connection: SolutionConnection): string {
  const phrase = findKind(connection.kind)?.phrase ?? connection.kind;
  const suggested = connection.suggested ? kindToolName(connection.suggested) : null;
  return [`Connect a tool for ${phrase}.`, ...(suggested ? [`The team suggests ${suggested}.`] : []), connection.purpose].join(" ");
}

/** The origin a saved login is matched on: the suggested tool's sign-in page. Null with no suggestion or no page. */
export function originOfSlot(connection: SolutionConnection): string | null {
  const url = connection.suggested ? SIGN_IN_URLS.get(connection.suggested) : undefined;
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
```

    - In `startingWork` (lines 418-431), delete the `tool` and `where` lines and write:

```ts
    for (const connection of connections) {
      // "Connect web analytics". The screen finds the task again by its slot key, not by this title.
      const title = connectionWorkTitle(connection);
      const phrase = findKind(connection.kind)?.phrase ?? connection.kind;
      items.push({
        title,
        description: `${connection.purpose} Connect a tool for ${phrase}. The task lists the tools and the ways to connect each one.`,
        ask: { verb: "do", instruction: instructionFor(connection), confirmLabel: "I connected it", inWords: false },
        connection,
      });
    }
```

    - In the loop at line 753, pass the slot key: add `...(connection ? { setupSlotKey: connection.key } : {})` to
      the `extra` object of `deps.tasks.createWithin`. Line 767 keeps `originOfSlot(connection)` with no second
      argument.
  - Run `git grep -n "chosenTool\|instructionFor(\|originOfSlot(" apps packages`. Fix every caller and test that
    passed `picks`.

- [ ] **Step 5: Write the web code.**
  - `team-work.ts`: rewrite `connectionStates` and `platformOf`:

```ts
/**
 * Each read slot of a function, read from the task that slot made at install.
 *
 * The task carries the slot's key in `setupSlotKey`. A task with no key is one the migration could not match: the
 * screen shows that slot as not connected, as it shows a missing task. A declined connection closes its task with
 * a resolution that starts "Skipped.".
 */
export function connectionStates(solution: Solution | undefined, functionId: string, items: readonly Task[]): ConnectionState[] {
  return (solution?.startingWork.connections ?? []).map((slot) => {
    const item = items.find((candidate) => candidate.businessFunctionId === functionId && candidate.setupSlotKey === slot.key) ?? null;
    const done = item !== null && item.status === "done";
    const skipped = done && isSkippedResolution(item.resolution);
    return { slot, skippedAt: skipped ? (item.completedAt ?? item.updatedAt) : null, connected: done && !skipped, task: item };
  });
}

/** The tool a slot is filled by: the one the person picked, else the suggested one. Null when neither is known. */
export function toolOfSlot(state: ConnectionState): string | null {
  const identity = state.task?.setupToolIdentity ?? state.slot.suggested;
  return identity ? kindToolName(identity) : null;
}

/**
 * The platform a function publishes through: the tool of its first read slot.
 *
 * An optional first slot gets no chip. A slot the person skipped gets no chip: nothing went out on it.
 */
export function platformOf(solution: Solution | undefined, functionId: string, items: readonly Task[]): string | null {
  const state = connectionStates(solution, functionId, items)[0];
  return state && state.slot.required && state.skippedAt === null ? toolOfSlot(state) : null;
}
```

    Import `kindToolName` from `@hindsight-os/shared`. Remove `connectionWorkTitle` from the import at line 5 if
    nothing else in the file reads it.
  - `requested-connections.tsx`: replace line 40 with
    `const tool = toolOfSlot(state) ?? findKind(state.slot.kind)?.label ?? state.slot.label;`, and lines 54-56 with
    a link to `/c/${slug}/connectors?section=browse&q=${encodeURIComponent(tool)}` whose text is
    `t("connect", { tool })`. Delete the `find` string from `en.json` if nothing else reads it
    (`git grep -n "requested.find\|t(\"find\")" apps/web/src`).
  - Fixtures: replace each `options: [...]` with `kind` and `suggested` (`airtable` → `kind: "docs-and-wiki",
    suggested: null`; `video-builder` → `kind: "video-hosting", suggested: null`; `bank` → `kind: "bank", suggested:
    null`; `youtube` → `kind: "video-hosting", suggested: "youtube"`). Add `setupSlotKey: null, setupToolIdentity:
    null` to the task builder in `apps/web/src/test/fixtures.ts`.
  - Fix the tests that build a skipped task by title (`business-function-page.test.tsx:249`,
    `connectors-page.test.tsx:48,56`, `published-work-page.test.tsx:41`): give each `setupSlotKey: slot.key`.

- [ ] **Step 6: Run** the shared tests, the server `solutions.test.ts`, `catalog-plan.test.ts`,
  `routes/setup-answers.test.ts` and `routes/openapi.test.ts`, and the web tests
  `src/lib/team-work.test.ts src/components/connectors src/components/business-functions src/components/teams`.
  Then `pnpm typecheck` and `pnpm lint:words`. Expected: PASS and exit 0.

- [ ] **Step 7: Commit.** `feat(shared): every slot names a kind, and a connect task carries its slot key`

---

## Task 24: The ways to connect a tool

**Files:**
- Modify: `packages/shared/src/api/connectors.ts` (after `ConnectorConnectResult`, line 263)
- Create: `apps/server/src/services/ways-to-connect.ts`
- Create: `apps/server/src/services/ways-to-connect.test.ts`
- Create: `apps/server/src/routes/connector-ways.ts`
- Modify: `apps/server/src/app.ts:459-460` (the service) and `:873` (the route)
- Modify: `apps/server/src/routes/openapi.test.ts` (the paths and the component names)

`waysToConnect(companyId, identity)` lists every way, best first. It hides none.

1. `connected`: the organization has the tool, by any way. Three facts say so:
   - an enabled `tool_connections` row whose `connectorIdentity(name)` is the identity (the read in
     `services/connectors.ts:48-52`);
   - a `connector_app_snapshots` row of the organization with status `connected` whose toolkit is one of the tool's
     toolkits. The snapshot is per person. Any person of the organization counts;
   - a saved login (`browser_identities`) of the organization with an origin equal to the origin of the tool's
     `signInUrl`.
2. `aggregator`: one entry per key of the tool's `toolkits` that is `composio` or `arcade`, with `held` true when
   the organization's `aggregator_accounts` row for that provider has status `connected`.
3. `direct`: one entry per catalogue `methods[]` item.
4. `browser`: the tool's `signInUrl`.

- [ ] **Step 1: Write the shared shapes.** In `connectors.ts`:

```ts
/** The aggregators a catalogue tool can be reached through. */
export const ConnectAggregator = z.enum(["composio", "arcade"]);
export type ConnectAggregator = z.infer<typeof ConnectAggregator>;

/** One way to connect one tool. `waysToConnect` lists them best first. */
export const ConnectWay = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("connected"), through: z.enum(["composio", "arcade", "direct", "browser"]), connectionId: Id.nullable() }),
    z.object({ kind: z.literal("aggregator"), provider: ConnectAggregator, held: z.boolean() }),
    z.object({ kind: z.literal("direct"), methodKey: z.string().min(1).max(64), label: z.string().min(1).max(200), auth: ConnectorAuthKind }),
    z.object({ kind: z.literal("browser"), signInUrl: z.url() }),
  ])
  .meta({ id: "ConnectWay" });
export type ConnectWay = z.infer<typeof ConnectWay>;

/** One tool and its ways. `connected` is true when the first way is `connected`. */
export const ToolWays = z
  .object({ identity: z.string().min(1).max(120), name: z.string().min(1).max(120), logo: z.string().nullable(), connected: z.boolean(), ways: z.array(ConnectWay) })
  .meta({ id: "ToolWays" });
export type ToolWays = z.infer<typeof ToolWays>;

/** The tools of one kind: connected first, then the suggested one, then the rest by name. */
export const KindTools = z
  .object({ kind: ConnectorKindKey, label: z.string(), tools: z.array(ToolWays) })
  .meta({ id: "KindTools" });
export type KindTools = z.infer<typeof KindTools>;
```

  Import `Id` from `../domain/slug` and `ConnectorKindKey` from `../connectors/kinds`.

- [ ] **Step 2: Write the failing tests.** Create `apps/server/src/services/ways-to-connect.test.ts`. Use the test
  harness the way `solutions.test.ts` does (its own database suffix `ways`).

```ts
import { aggregatorAccounts, browserIdentities, connectorAppSnapshots, toolApplications, toolConnections } from "@hindsight-os/db";
import { newId } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "ways" }); }, 120_000);
beforeEach(async () => { await ctx.reset(); companyId = (await createCompany(ctx)).id; });
afterAll(() => ctx.close());

const ways = (identity: string) => ctx.services.waysToConnect.waysFor(companyId, identity);
const holdComposio = () =>
  ctx.db.insert(aggregatorAccounts).values({ id: newId(), companyId, provider: "composio", secretKey: "COMPOSIO_API_KEY", status: "connected", authKind: "api_key" });

describe("waysToConnect", () => {
  it("lists a tool the organization has as connected, first", async () => {
    const app = { id: newId(), companyId, key: "slack", name: "Slack", description: "", type: "mcp_http" as const, status: "active" as const };
    await ctx.db.insert(toolApplications).values(app);
    const connectionId = newId();
    await ctx.db.insert(toolConnections).values({ id: connectionId, companyId, applicationId: app.id, name: "Slack", transport: "mcp_http", status: "active", enabled: true });
    expect((await ways("slack")).ways[0]).toEqual({ kind: "connected", through: "direct", connectionId });
    expect((await ways("slack")).connected).toBe(true);
  });

  it("lists Composio as held when the organization holds it", async () => {
    await holdComposio();
    expect((await ways("googleanalytics")).ways).toContainEqual({ kind: "aggregator", provider: "composio", held: true });
  });

  it("lists Composio as not held, and still lists it, when the organization does not hold it", async () => {
    expect((await ways("googleanalytics")).ways).toEqual([
      { kind: "aggregator", provider: "composio", held: false },
      { kind: "browser", signInUrl: "https://analytics.google.com" },
    ]);
  });

  it("lists a built-in method as direct when no aggregator has the tool", async () => {
    const found = await ways("mondaycom");
    expect(found.ways.every((way) => way.kind === "direct")).toBe(true);
    expect(found.ways.length).toBeGreaterThan(0);
  });

  it("lists only the browser for a tool with a sign-in page and nothing else", async () => {
    expect((await ways("chatgpt")).ways).toEqual([{ kind: "browser", signInUrl: "https://chatgpt.com" }]);
  });

  it("ranks connected, then aggregator, then direct, then browser", async () => {
    await holdComposio();
    // GitHub has Composio, Arcade, two direct methods and a sign-in page.
    const order = (await ways("github")).ways.map((way) => way.kind);
    expect(order).toEqual(["aggregator", "aggregator", "direct", "direct", "browser"]);
  });

  it("reads a tool authorized inside Composio as connected through Composio", async () => {
    // Insert the Composio tool connection and one connector_app_snapshots row with toolkit "google_analytics" and
    // status "connected". Read connector-apps.test.ts for how it writes a snapshot row, and copy that.
    // Expect ways[0] to be { kind: "connected", through: "composio", connectionId: <the Composio connection id> }.
  });

  it("reads a saved login on the tool's sign-in page as connected through the browser", async () => {
    // Insert a browser connection and a browser_identities row with origins ["https://chatgpt.com"]. Read
    // access-requests.test.ts for the browser connection fixture.
    // Expect ways("chatgpt").ways[0] to be { kind: "connected", through: "browser", connectionId: <its connection> }.
  });

  it("orders the tools of a kind: connected, then the suggested one, then the rest by name", async () => {
    await holdComposio();
    // Connect Plausible Analytics through a snapshot as above.
    const kind = await ctx.services.waysToConnect.toolsOfKind(companyId, "web-analytics", "googleanalytics");
    expect(kind.tools.map((tool) => tool.identity)).toEqual(["plausibleanalytics", "googleanalytics", "posthog", "simpleanalytics"]);
  });
});
```

  Write the three bodies that are comments in full, with the pattern of the tests above them.

- [ ] **Step 3: Run it.** `pnpm --filter @hindsight-os/server test src/services/ways-to-connect.test.ts`. Expected:
  FAIL, `ctx.services.waysToConnect` is undefined.

- [ ] **Step 4: Write the service.** Create `apps/server/src/services/ways-to-connect.ts`:

```ts
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { aggregatorAccounts, browserIdentities, connectorAppSnapshots, toolApplications, toolConnections, type Executor } from "@hindsight-os/db";
import { connectorIdentity, findKind, type ConnectAggregator, type ConnectorDefinition, type ConnectWay, type KindTools, type ToolWays } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;
const BY_IDENTITY = new Map(ALL.map((entry) => [entry.identity, entry]));
const AGGREGATORS: readonly ConnectAggregator[] = ["composio", "arcade"];

const originOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/** What the organization already holds, read once for a list of tools. */
interface Held {
  direct: Map<string, string>;
  toolkits: Map<string, { connectionId: string; provider: string }>;
  logins: Map<string, string>;
  aggregators: Set<string>;
}

async function heldBy(db: Executor, companyId: string): Promise<Held> {
  const [direct, snapshots, logins, accounts] = await Promise.all([
    db.select({ id: toolConnections.id, name: toolConnections.name }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.enabled, true))),
    db
      .select({ toolkit: connectorAppSnapshots.toolkit, connectionId: connectorAppSnapshots.connectionId, provider: toolApplications.key })
      .from(connectorAppSnapshots)
      .innerJoin(toolConnections, eq(toolConnections.id, connectorAppSnapshots.connectionId))
      .innerJoin(toolApplications, eq(toolApplications.id, toolConnections.applicationId))
      .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.status, "connected"))),
    db.select({ origins: browserIdentities.origins, connectionId: browserIdentities.connectionId }).from(browserIdentities).where(eq(browserIdentities.companyId, companyId)),
    db.select({ provider: aggregatorAccounts.provider }).from(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.status, "connected"))),
  ]);
  return {
    direct: new Map(direct.map((row) => [connectorIdentity(row.name), row.id])),
    toolkits: new Map(snapshots.map((row) => [row.toolkit.toLowerCase(), { connectionId: row.connectionId, provider: row.provider }])),
    logins: new Map(logins.flatMap((row) => row.origins.map((origin) => [originOf(origin) ?? origin, row.connectionId] as const))),
    aggregators: new Set(accounts.map((row) => row.provider)),
  };
}

function waysOf(entry: ConnectorDefinition, held: Held): ToolWays {
  const ways: ConnectWay[] = [];
  const direct = held.direct.get(entry.identity);
  if (direct) ways.push({ kind: "connected", through: "direct", connectionId: direct });
  for (const toolkit of Object.values(entry.toolkits)) {
    const found = held.toolkits.get(toolkit.toLowerCase());
    if (found && (found.provider === "composio" || found.provider === "arcade")) ways.push({ kind: "connected", through: found.provider, connectionId: found.connectionId });
  }
  const login = held.logins.get(originOf(entry.signInUrl) ?? "");
  if (login) ways.push({ kind: "connected", through: "browser", connectionId: login });
  for (const provider of AGGREGATORS) if (entry.toolkits[provider]) ways.push({ kind: "aggregator", provider, held: held.aggregators.has(provider) });
  for (const method of entry.methods) ways.push({ kind: "direct", methodKey: method.key, label: method.label, auth: method.auth });
  if (entry.signInUrl) ways.push({ kind: "browser", signInUrl: entry.signInUrl });
  return { identity: entry.identity, name: entry.name, logo: entry.branding.logo ?? null, connected: ways[0]?.kind === "connected", ways };
}

export function createWaysToConnectService(deps: { db: Executor }) {
  const entryOf = (identity: string): ConnectorDefinition => {
    const entry = BY_IDENTITY.get(identity);
    if (!entry) throw new NotFoundError("No such tool in the catalogue", { identity });
    return entry;
  };
  return {
    /** Every way to connect one tool in one organization, best first. No way is hidden. */
    async waysFor(companyId: string, identity: string): Promise<ToolWays> {
      return waysOf(entryOf(identity), await heldBy(deps.db, companyId));
    },

    /** The tools of a kind: connected, then the suggested one, then the rest by name. */
    async toolsOfKind(companyId: string, kindKey: string, suggested: string | null): Promise<KindTools> {
      const kind = findKind(kindKey);
      if (!kind) throw new NotFoundError("No such kind of tool", { kind: kindKey });
      const held = await heldBy(deps.db, companyId);
      const tools = kind.tools.map((tool) => ({ ...waysOf(entryOf(tool.identity), held), name: tool.name }));
      const rank = (tool: ToolWays) => (tool.connected ? 0 : tool.identity === suggested ? 1 : 2);
      tools.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
      return { kind: kind.key, label: kind.label, tools };
    },
  };
}

export type WaysToConnectService = ReturnType<typeof createWaysToConnectService>;
```

  Wire it in `app.ts` beside `connectors` (line 459) as `waysToConnect`, and add it to the services object at
  line 752.

- [ ] **Step 5: Write the routes.** Create `apps/server/src/routes/connector-ways.ts`, in the shape of
  `routes/connectors.ts`:
  - `GET /api/v1/companies/{companyId}/connectors/{identity}/ways` answers `ToolWays`.
  - `GET /api/v1/companies/{companyId}/connector-kinds/{kind}/tools?suggested=<identity>` answers `KindTools`.

  Mount it in `app.ts` after line 873. Add both paths and `ConnectWay`, `ToolWays`, `KindTools`,
  `ConnectAggregator` to the exact lists in `openapi.test.ts`. Add a route test to `ways-to-connect.test.ts` that
  calls each path through `ctx.request` and reads a 200 and a 404 for an unknown identity.

- [ ] **Step 6: Run** the new test file and `src/routes/openapi.test.ts`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 7: Commit.** `feat(server): the ways to connect a tool, best first`

---

## Task 25: The connect task lists its tools, takes a pick, and closes when the tool connects

**Files:**
- Create: `apps/server/src/services/connect-tasks.ts`
- Create: `apps/server/src/services/connect-tasks.test.ts`
- Modify: `apps/server/src/routes/connector-ways.ts` (two routes)
- Modify: `apps/server/src/routes/connectors.ts:112-118` (the connect route closes the task)
- Modify: `packages/shared/src/api/connectors.ts` (`ConnectTaskView`, `ConnectTaskPick`)
- Modify: `apps/server/src/app.ts`, `apps/server/src/routes/openapi.test.ts`

The connect task reads its slot from its function's entry: `tasks.business_function_id` → `business_functions
.solution_key` → `findSolution(key).startingWork.connections` → the slot whose key is `tasks.setup_slot_key`.

§4.3: "A connector way closes when the server reads the connection as connected." So the connect route, on a
`connected` answer, closes every open connect task whose slot kind lists that tool, through the same
`setup.signInDecidedWithin` (`setup.ts:351`) that a saved login uses. A task whose person picked another tool of the
kind stays open.

- [ ] **Step 1: Write the shared shapes.**

```ts
/** A connect task, as its page reads it: the slot, the tool the person picked, and the tools of the kind. */
export const ConnectTaskView = z
  .object({ taskId: Id, slotKey: z.string(), label: z.string(), purpose: z.string(), picked: z.string().nullable(), suggested: z.string().nullable(), tools: KindTools })
  .meta({ id: "ConnectTaskView" });
export type ConnectTaskView = z.infer<typeof ConnectTaskView>;

export const ConnectTaskPick = z.object({ identity: z.string().min(1).max(120) }).meta({ id: "ConnectTaskPick" });
export type ConnectTaskPick = z.infer<typeof ConnectTaskPick>;
```

- [ ] **Step 2: Write the failing tests** in `connect-tasks.test.ts`. Install `publish-long-form-content` with the
  helper `pick` pattern of `solutions.test.ts`, and find its connect task by `setupSlotKey: "google-analytics"`.

```ts
it("lists the tools of the slot's kind, the suggested one first when none is connected", async () => {
  const view = await ctx.services.connectTasks.view(companyId, task.id);
  expect(view).toMatchObject({ slotKey: "google-analytics", picked: null, suggested: "googleanalytics" });
  expect(view.tools.tools[0]?.identity).toBe("googleanalytics");
});

it("stores the tool the person picks, and refuses a tool of another kind", async () => {
  await ctx.services.connectTasks.pick(companyId, task.id, { identity: "plausibleanalytics" }, actor);
  expect((await ctx.services.connectTasks.view(companyId, task.id)).picked).toBe("plausibleanalytics");
  await expect(ctx.services.connectTasks.pick(companyId, task.id, { identity: "gmail" }, actor)).rejects.toMatchObject({ details: { field: "identity" } });
});

it("refuses a task that is not a connect task, and a task of another organization", async () => {
  // A plan task has no setupSlotKey: view answers NotFoundError. A second company's task id: NotFoundError.
});

it("closes the connect task when its tool connects through a connector", async () => {
  await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "googleanalytics", actor);
  const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
  expect(row?.status).toBe("done");
});

it("leaves the task open when the person picked another tool of the kind", async () => {
  await ctx.services.connectTasks.pick(companyId, task.id, { identity: "plausibleanalytics" }, actor);
  await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "googleanalytics", actor);
  const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
  expect(row?.status).not.toBe("done");
});
```

  `actor` is `{ kind: "user", id: operatorId }`. Write the third body in full.

- [ ] **Step 3: Run it.** Expected: FAIL, `ctx.services.connectTasks` is undefined.

- [ ] **Step 4: Write the service.** `connect-tasks.ts` exports `createConnectTasksService({ db, waysToConnect,
  setup })`:
  - `slotOf(executor, companyId, taskId)`: reads the task and its function, returns `{ task, slot }`. It throws
    `NotFoundError("This task connects no tool", { taskId })` for a task with no slot key, a task of another
    organization, or a slot key the entry no longer has.
  - `view(companyId, taskId)`: `slotOf`, then `waysToConnect.toolsOfKind(companyId, slot.kind,
    task.setupToolIdentity ?? slot.suggested)`.
  - `pick(companyId, taskId, input, actor)`: `slotOf`. When `findKind(slot.kind)` does not list the identity, throw
    `ValidationError("Pick a tool that does this job", { field: "identity" })`. Else update
    `tasks.setup_tool_identity`. Record nothing else: the pick is not an answer.
  - `connectedWithin(executor, companyId, identity, by)`: select the organization's open tasks (`status` not
    `done` or `cancelled`) with a `setup_slot_key`. For each, read its slot. Close it with
    `deps.setup.signInDecidedWithin(executor, companyId, task.id, \`Connected ${name}.\`, true, by)` when the slot's
    kind lists the identity and `setupToolIdentity` is null or equal to it. `name` is `kindToolName(identity)`.
  - Wire it in `app.ts`. Pass `setup` as `Pick<SetupService, "signInDecidedWithin">`.

- [ ] **Step 5: Write the routes.** In `connector-ways.ts`:
  - `GET /api/v1/companies/{companyId}/tasks/{taskId}/connect` answers `ConnectTaskView`.
  - `PUT /api/v1/companies/{companyId}/tasks/{taskId}/connect` takes `ConnectTaskPick` and answers
    `ConnectTaskView`.
  - In `routes/connectors.ts`, after the connect at line 116 answers `status: "connected"`, call
    `deps.connectTasks.connectedWithin(deps.db, companyId, identity, { kind: "user", id: user.id })`. Do the same for
    the direct path at line 117. Add `connectTasks` and `db` to the route's deps and to the call at `app.ts:873`.
  - Add a route test: `POST .../connectors/{identity}/connect` with the fake aggregator answering connected closes
    the task. Read `services/connector-connect.test.ts` for how it fakes a connected answer.
  - Add the paths and the two component names to `openapi.test.ts`.

- [ ] **Step 6: Run** `connect-tasks.test.ts`, `services/connector-connect.test.ts`, `routes/openapi.test.ts`. Expected:
  PASS. Run `pnpm typecheck`.

- [ ] **Step 7: Commit.** `feat(server): the connect task lists the tools of its kind, and closes when one connects`

---

## Task 26: A connect waits for its aggregator, and resumes

**Files:**
- Create: `apps/server/src/services/pending-connects.ts`
- Create: `apps/server/src/services/pending-connects.test.ts`
- Modify: `packages/shared/src/api/connectors.ts` (`PendingConnectCreate`, `PendingConnect`)
- Modify: `packages/shared/src/api/aggregators.ts:87` (`AggregatorOAuthStart.pendingId`)
- Modify: `apps/server/src/services/aggregators.ts:317-336` (`startOAuth`)
- Modify: `apps/server/src/routes/aggregators.ts:94-120` (the callback), `:128` (the start)
- Modify: `apps/server/src/routes/connector-ways.ts` (three routes)
- Modify: `apps/server/src/app.ts`, `apps/server/src/routes/openapi.test.ts`

The flow (§4.2), as the code runs it:

1. The page posts `{ provider, identity, returnPath }` to `POST /pending-connects`. The server saves the row with
   the person's id and answers its id.
2. The page opens `/c/<slug>/connectors?pending=<id>`. The Connectors page holds the aggregator setup (it draws
   `AggregatorAccounts` at `connectors-page.tsx:73`).
3. On the OAuth way (Arcade only, see the facts at the top): the dialog posts `oauth/start` with `pendingId`.
   `startOAuth` mints the state as today and writes it to the pending row too.
4. The callback (`routes/aggregators.ts:94`) finishes the aggregator sign-in. Then it finds the pending row by the
   state. With one, it starts the tool's connect (`connectorConnect.connect`) as the person who clicked:
   - `authorization_required`: it redirects the browser to `authorizationUrl`. `connector-connect.ts:216` checked
     that link (`safeLink`) before it became `authorizationUrl`, so the callback redirects to nothing else.
   - `connected`: it deletes the row, closes the connect tasks (Task 25) and redirects to the row's `returnPath`.
     The return path is a path on the same origin, and the database refuses any value that does not start with one
     `/`.
   - Any other answer, or an error: it deletes the row and shows the page it shows today.
   With no pending row, the callback is the page it is today, with no link.
5. On the API key way there is no callback. The dialog saves the key, then posts `POST /pending-connects/{id}/finish`
   in the same tab. The answer is the `ConnectorConnectResult`. The page follows `authorizationUrl`, or goes to the
   return path.
6. A row older than 1 hour is deleted on every read of the table, and a read of it answers 404.
7. The tab that started the connect polls `GET /pending-connects/{id}`. The answer carries the tool's status from
   `connectorConnect.status`. When the status is `connected`, the server deletes the row, and the page goes to the
   return path.

- [ ] **Step 1: Write the shared shapes.**

```ts
/** A connect through an aggregator, saved while the organization sets the aggregator up. */
export const PendingConnectCreate = z
  .object({
    provider: ConnectAggregator,
    identity: z.string().min(1).max(120),
    /** A path in this app, such as `/c/acme/tasks/ACME-3`. A full URL is refused. */
    returnPath: z.string().max(500).regex(/^\/[^/]/, "A path in this app"),
  })
  .meta({ id: "PendingConnectCreate" });
export type PendingConnectCreate = z.infer<typeof PendingConnectCreate>;

export const PendingConnect = PendingConnectCreate.extend({
  id: Id,
  /** The tool's status in the aggregator, read now. `connected` means the row is gone and the page may return. */
  status: ConnectorSetupStatus,
}).meta({ id: "PendingConnect" });
export type PendingConnect = z.infer<typeof PendingConnect>;
```

  In `aggregators.ts:87`: `AggregatorOAuthStart = z.object({ url: z.url().max(2048).optional(), pendingId: Id.optional() })`.

- [ ] **Step 2: Write the failing tests** in `pending-connects.test.ts`. Use the fake aggregator that
  `services/connector-connect.test.ts` uses, and the fake authorization server that `services/aggregators.test.ts`
  uses.

```ts
describe("a pending connect", () => {
  it("saves the tool and the page to return to, for this organization only", async () => {
    const made = await create({ provider: "arcade", identity: "googleanalytics", returnPath: "/c/acme/tasks/ACME-3" });
    expect(made.status).toBe(201);
    const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/pending-connects/${(await made.json()).id}`)).status).toBe(404);
  });

  it("refuses a return path that leaves the app", async () => {
    expect((await create({ provider: "arcade", identity: "googleanalytics", returnPath: "https://evil.example/x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "googleanalytics", returnPath: "//evil.example/x" })).status).toBe(400);
  });

  it("on the OAuth way, writes the state on the row and resumes from the callback with a redirect to the tool's authorization link", async () => {
    // create, then POST /aggregators/arcade/oauth/start with { url, pendingId }. Read the state from the row.
    // Make the fake authorization server sign in, and the fake Arcade gateway answer the toolkit's "add" with an
    // authorization link, in the shape connector-connect.test.ts gives Arcade.
    // GET /api/v1/oauth/callback?state=<state>&code=c. Expect 302 and that link as the location.
    // The row stays: the tool is not connected yet.
  });

  it("on the OAuth way, redirects to the return path and deletes the row when the tool is already connected", async () => {
    // As above with the fake answering connected. Expect 302, location /c/acme/tasks/ACME-3, and no row.
  });

  it("on the API key way, finishes by its id in the same tab", async () => {
    // create, PUT /aggregators/composio with a key, POST /pending-connects/<id>/finish.
    // Expect 200 with the ConnectorConnectResult, and no row when its status is connected.
  });

  it("deletes a row that is 1 hour old, and answers 404 for it", async () => {
    // create, then update created_at to now() - interval '61 minutes'. GET answers 404. The row is gone.
  });

  it("keeps the callback a page with no link when no pending connect has the state", async () => {
    // Today's aggregator OAuth with no pendingId. The callback answers 200 HTML with "Signed in" and no <a and no
    // Location header.
  });
});
```

  Write each body in full. Read `services/aggregators.test.ts` for how it drives the OAuth start, and
  `routes/connector-direct.test.ts:113` for how a test calls the callback with `ctx.app.request`.

- [ ] **Step 3: Run it.** Expected: FAIL, 404 on `POST /pending-connects`.

- [ ] **Step 4: Write the service.** `pending-connects.ts` exports `createPendingConnectsService({ db, log,
  connectorConnect, connectTasks })`:

```ts
/** A pending connect lives one hour. */
export const PENDING_CONNECT_TTL_MS = 60 * 60 * 1000;

const expire = (db: Executor) => db.delete(pendingConnects).where(lt(pendingConnects.createdAt, new Date(Date.now() - PENDING_CONNECT_TTL_MS)));
```

  - `create(companyId, userId, input)`: `expire`, then insert with `newId()`. The identity must be in the
    catalogue and list the provider in `toolkits`, else `ValidationError("That tool is not offered through this
    aggregator", { field: "identity" })`.
  - `attachState(companyId, id, state)`: `expire`, then update `oauth_state` where `id` and `company_id` match.
    No row: `NotFoundError`.
  - `findByState(state)`: `expire`, then select by `oauth_state`. Null when none.
  - `finish(companyId, id)`: `expire`, then find the row in this organization (else `NotFoundError`). Call
    `connectorConnect.connect(companyId, row.userId, row.identity, row.provider)`. On `connected`, close the tasks
    with `connectTasks.connectedWithin` and delete the row. On `authorization_required`, keep the row. On any other
    status, delete the row. Return the result. On a thrown error, delete the row and throw it again.
  - `read(companyId, id)`: `expire`, find the row, call `connectorConnect.status(...)`. On `connected`, close the
    tasks and delete the row. Return `PendingConnect`.

  In `aggregators.ts` `startOAuth`, take a fourth argument `pendingId: string | undefined` and a dependency
  `pendingConnects: Pick<PendingConnectsService, "attachState">` made optional in `AggregatorsServiceDeps` (the
  pending service needs `connectorConnect`, which `app.ts` builds after `aggregators`, so pass a late-bound
  function). After the insert at line 333, `if (pendingId) await deps.pendingConnects?.attachState(companyId,
  pendingId, state)`.

- [ ] **Step 5: Write the routes.**
  - In `connector-ways.ts`: `POST /api/v1/companies/{companyId}/pending-connects` (201, `PendingConnect`, the user
    from `currentUser`), `GET .../pending-connects/{id}` (200 or 404), `POST .../pending-connects/{id}/finish`
    (200, `ConnectorConnectResult`).
  - In `routes/aggregators.ts` line 128: pass `c.req.valid("json")?.pendingId`.
  - In the callback, after `completeOAuth` succeeds at line 104:

```ts
        const pending = await deps.pendingConnects?.findByState(state);
        if (pending) {
          try {
            const result = await deps.pendingConnects!.finish(pending.companyId, pending.id);
            if (result.status === "authorization_required" && result.authorizationUrl) return c.redirect(result.authorizationUrl, 302);
            if (result.status === "connected") return c.redirect(pending.returnPath, 302);
          } catch {
            // The aggregator is signed in. The tool did not connect. The page says the first and stops.
          }
        }
```

  Keep the page it returns today below this block. Add `pendingConnects` to `aggregatorRoutes` deps and to its call
  in `app.ts`. Add the three paths and the two component names to `openapi.test.ts`.

- [ ] **Step 6: Run** `pending-connects.test.ts`, `services/aggregators.test.ts`, `services/connector-connect.test.ts`,
  `routes/connector-direct.test.ts`, `routes/openapi.test.ts`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 7: Commit.** `feat(server): a connect waits while the organization sets up the aggregator, then resumes`

---

## Task 27: request_access names a tool or a kind, and lists the ways

**Files:**
- Modify: `packages/shared/src/api/access-requests.ts:25-51` (`AccessRequest`, `AccessRequestCreate`)
- Modify: `packages/shared/src/api/access-requests.test.ts`
- Modify: `apps/server/src/repos/access-requests.ts` (`toAccessRequest`, the insert)
- Modify: `apps/server/src/services/access-requests.ts:115-135` (`insertWithin`), `:209` (`view`), and a new
  `useSavedLogin`
- Modify: `apps/server/src/routes/access-requests.ts` (one route)
- Modify: `packages/agent-mcp/src/catalog.ts:146` (`request_access`)
- Modify: `packages/agent-mcp/src/catalog.test.ts:237-260`
- Test: `apps/server/src/routes/access-requests.test.ts`

Two answers are added to a request:

- `ways`: with `identity`, the `ToolWays` of that tool. With `kind` and no identity, the `KindTools` of that kind.
  Without either, null, and the request works as today.
- `sameLogin`: an agent asks for a site, and a saved login of the organization already covers another site of the
  same account. The person sees one question: "Use your <saved login> sign-in for <account> too?". The product
  does not infer that one sign-in covers a site. The match only offers the question: a saved login whose origins
  share the last two labels of the host (`calendar.google.com` and `accounts.google.com` share `google.com`), and
  that does not already hold the asked origin. Yes adds the asked origins to that saved login and marks the request
  connected. No declines the request, with the existing decide route.

- [ ] **Step 1: Write the failing tests.**
  - `access-requests.test.ts` (shared):

```ts
it("takes an identity and a kind, both optional", () => {
  expect(AccessRequestCreate.parse({ account: "Google Calendar", purpose: "Book the interview.", identity: "googlecalendar" })).toMatchObject({ identity: "googlecalendar", kind: null });
  expect(AccessRequestCreate.parse({ account: "a calendar", purpose: "Book the interview.", kind: "calendar" }).kind).toBe("calendar");
  expect(AccessRequestCreate.safeParse({ account: "x", purpose: "y", kind: "no-such-kind" }).success).toBe(false);
  expect(AccessRequestCreate.parse({ account: "x", purpose: "y" })).toMatchObject({ identity: null, kind: null });
});
```

  - `routes/access-requests.test.ts` (server), with the `ask` and `list` helpers at lines 27-28:

```ts
it("lists the ways to connect the tool the agent named", async () => {
  await ask(agent.apiKey.token, { account: "Google Analytics", purpose: "Read the visits.", identity: "googleanalytics" });
  const [request] = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items;
  expect(request.ways).toMatchObject({ identity: "googleanalytics", ways: [{ kind: "aggregator", provider: "composio" }, { kind: "browser" }] });
});

it("lists the tools of the kind the agent named", async () => {
  await ask(agent.apiKey.token, { account: "web analytics", purpose: "Read the visits.", kind: "web-analytics" });
  const [request] = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items;
  expect(request.ways.kind).toBe("web-analytics");
});

it("works as today without an identity or a kind", async () => {
  await ask(agent.apiKey.token, STUDIO);
  const [request] = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`)).json()).items;
  expect(request).toMatchObject({ identity: null, kind: null, ways: null, sameLogin: null });
});

it("asks once whether a saved login of the same account covers the new site, and adds it on yes", async () => {
  // Make the browser connection and a saved login "Google" with origins ["https://accounts.google.com"].
  // ask { account: "Google Calendar", purpose: "...", origins: ["https://calendar.google.com"] }.
  // The listed request has sameLogin { identityId, name: "Google" }.
  // POST /access-requests/<id>/use-saved-login { identityId }. Expect 200, status connected, and the saved login's
  // origins to contain both sites.
});

it("offers no saved login of another account", async () => {
  // A saved login with origins ["https://app.hubspot.com"]. ask for https://calendar.google.com. sameLogin is null.
});
```

  - `catalog.test.ts:243`: change the expected keys to `["account", "identity", "kind", "origins", "purpose"]`. Add:

```ts
    expect(ask.description).not.toMatch(/YouTube|Stripe|Studio/);
    expect(ask.description).toMatch(/identity/);
    expect(ask.description).toMatch(/kind/);
```

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `AccessRequestCreate` gains `identity: z.string().min(1).max(120).nullable().default(null)` and
    `kind: ConnectorKindKey.nullable().default(null)`. `AccessRequest` gains `identity`, `kind`,
    `ways: z.union([ToolWays, KindTools]).nullable()` and `sameLogin: z.object({ identityId: Id, name: z.string()
    }).nullable()`. Add `AccessRequestUseSavedLogin = z.object({ identityId: Id })`.
  - The repo writes and reads the two columns. `toAccessRequest` sets `ways: null, sameLogin: null`. The service
    fills both in `list` and `view`, and the agent door's `mine` keeps `ways: null` and `sameLogin: null`, because
    neither door is the agent's to walk through (`packages/shared/src/api/access-requests.ts:110-116` says why).
  - The service gets `waysToConnect` and `browsers.patchIdentity` in its deps. `useSavedLogin(companyId, id,
    identityId, by)`: in one transaction, check the saved login is the one `sameLogin` names, patch its origins to
    the union, and decide the request `connected` with the browser connection's id. Then call
    `setup.signInDecidedWithin` when the request names a task, as `allowWeb` does.
  - Route: `POST /api/v1/companies/{companyId}/access-requests/{id}/use-saved-login`, claim `tools:configure` in
    `apps/server/src/auth/capability-table.ts` beside line 38.
  - `request_access` in `catalog.ts:146`:

```ts
  define({ name: "request_access", title: "Ask for access to an account", description: "Ask the person to connect an account the team needs. Name the account as the team names it. Say in one sentence what the work reads from it, and what goes unmeasured without it. Give identity when you know the tool: list_connections names each tool by its identity. Give kind when any tool of a kind will do. The person then sees every way to connect it. For a sign-in in a browser, give the sign-in page in origins. An ask with no origin makes the person type the address. To use another site of an account the person already signed in to, ask with that site's page. The person is asked once whether the same sign-in covers it. You are told when it is done. A credential value never travels through the conversation, and never through this call. Use `request_credential` for a key or a token.", input: { account: z.string().min(1).max(80), purpose: z.string().min(1).max(600), origins: z.array(z.string().url().max(2048)).max(10).default([]), identity: z.string().min(1).max(120).optional(), kind: z.enum(CONNECTOR_KIND_KEYS).optional() }, claims: ["tools:request"], sideEffect: "write", call: (a, api) => api("POST", "/api/v1/agents/me/access-requests", { account: a.account, purpose: a.purpose, origins: a.origins, ...(a.identity ? { identity: a.identity } : {}), ...(a.kind ? { kind: a.kind } : {}) }) }),
```

    Import `CONNECTOR_KIND_KEYS` from `@hindsight-os/shared`. Read the catalog test at line 245 onward: it checks
    the body the call sends. Extend it for `identity`.
  - Add the new path and `AccessRequestUseSavedLogin` to `openapi.test.ts`.

- [ ] **Step 4: Run** the shared access request tests, the server `routes/access-requests.test.ts`,
  `services/inbox-decisions.test.ts` and `routes/openapi.test.ts`, and the agent tools `src/catalog.test.ts`.
  Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 5: Commit.** `feat(server): request_access names a tool or a kind, and the person sees every way to connect it`

---

## Task 28: An agent reaches only the tools in its scope

**Files:**
- Create: `apps/server/src/services/connection-reach.ts`
- Create: `apps/server/src/services/connection-reach.test.ts`
- Modify: `packages/shared/src/domain/tool-policy.ts:13-18` (`TOOL_DECISION_REASONS`)
- Modify: `apps/server/src/services/connector-connect.ts:149` (export `toolkitKey`)
- Modify: `apps/server/src/services/tool-policies.ts:66-74` (`ToolDecisionContext`), `:137-171` (`snapshotFor`),
  `:373-379` (`decide`)
- Modify: `apps/server/src/services/tool-profiles.ts:334-351` (`effectiveTools`)
- Modify: `apps/server/src/services/tool-invocations.ts:284-297` (`listForAgent`), `:358-359` (the Composio
  check), `:398-401` (the deny sentence)
- Modify: `apps/server/src/services/sentences.ts:30`
- Modify: `apps/web/src/messages/en.json:1501-1513` (`reason`)

§5.3: `connection_grants` are stored, but no decision reads them (`tool-gateways.ts:44-47`). This task does not use
grants and does not change `decideToolAccess`.

The scope is per tool: a connection and a catalogue identity. The identity of a tool:

| Connection | Identity |
| --- | --- |
| direct (any application key but `composio` and `arcade`) | `connectorIdentity(applicationKey)`: the connection's own application |
| Arcade | the prefix of the upstream tool name before the first `_` or `.` (`connector-connect.ts:89` says Arcade names a tool `<Toolkit>_<Action>` or `<Toolkit>.<Action>`), matched with `toolkitKey` against each catalogue entry's `toolkits.arcade` |
| Composio | none on the entry. Composio exposes fixed meta-tools. The identities come from the tool slugs in the call's arguments |

An agent reaches a tool when:
- no `connector_scopes` row names the connection and identity, or the row's scope is `organization`, or the agent's
  team (`agents.team_id`) is in `connector_scope_teams` for them; and
- no row of `connector_agent_off` names the agent, the connection and the identity.

An agent with no team reaches only tools with scope `organization`.

Where it is read:
- `decide` denies a direct or Arcade tool out of scope with `connection_out_of_scope`, before `decideToolAccess`.
- `invoke` denies a Composio meta-tool call when one slug in its arguments names a tool out of scope. The check runs
  after `decide` and before the call.
- `effectiveTools`, and so `listForAgent`, drop each direct or Arcade tool out of scope. The Composio meta-tools stay
  listed: one meta-tool serves every Composio tool.

**The Composio slug parser is untested against live Composio.** The repository names only two Composio meta-tools,
`COMPOSIO_MANAGE_CONNECTIONS` (`connector-connect.ts:86`) and `COMPOSIO_SEARCH_TOOLS` (`connector-connect.test.ts:13`).
The argument shape of the execute meta-tool is not in the repository. So the parser reads every string under a key
named `tool_slug`, `toolSlug` or `slug`, at any depth, in any meta-tool's arguments. A slug maps to the catalogue
entry whose `toolkits.composio`, upper-cased, is the longest prefix of the slug followed by `_`
(`GOOGLE_ANALYTICS_RUN_REPORT` → `google_analytics` → `googleanalytics`). The longest prefix is needed because a
toolkit slug can hold an underscore. The prefix `COMPOSIO` names the meta-tools themselves and is skipped. A slug no
toolkit matches maps to `connectorIdentity` of its part before the first `_`.

- [ ] **Step 1: Write the failing tests.** Create `connection-reach.test.ts` with the fixtures of
  `apps/server/src/test/fixtures.ts`:

```ts
import { eq } from "drizzle-orm";
import { agents, connectorAgentOff, connectorScopeTeams, connectorScopes } from "@hindsight-os/db";
import { aGrantedCatalog, createTeam, type AGrantedCatalogOptions } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { composioIdentitiesOf, connectorReach, identityOfTool } from "./connection-reach";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "reach" }); }, 120_000);
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** One connection with its tools, an agent on a team that may call them, and a second team. */
async function world(tools: string[] = ["search_pages"], over: AGrantedCatalogOptions = {}) {
  const base = await aGrantedCatalog(ctx, tools, { defaultAction: "allow", connectionName: "Notion", ...over });
  const mine = (await createTeam(ctx, base.company.id, { name: "Marketing team", slug: "marketing-team" })) as { id: string };
  const theirs = (await createTeam(ctx, base.company.id, { name: "Sales team", slug: "sales-team" })) as { id: string };
  await ctx.db.update(agents).set({ teamId: mine.id }).where(eq(agents.id, base.agent.id));
  const decide = async (tool = tools[0]!) =>
    (await (await ctx.request("POST", `/api/v1/companies/${base.company.id}/tool-policies/test`, { agentId: base.agent.id, catalogEntryId: base.entries[tool]!.id })).json()) as { decision: string; reason: string };
  const listed = async () => ((await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, base.key)).json()) as { items: { name: string }[] }).items.map((item) => item.name);
  const effective = async () => ((await (await ctx.request("GET", `/api/v1/companies/${base.company.id}/tool-profiles/effective/agents/${base.agent.id}`)).json()) as { items: unknown[] }).items.length;
  const call = async (tool: string, args: Record<string, unknown>) =>
    (await (await ctx.request("POST", `/api/v1/agents/me/tools/${base.entries[tool]!.name}/call`, { arguments: args }, base.key)).json()) as { status: string; message: string };
  const scope = async (value: "organization" | "teams", teamIds: string[] = [], identity = "notion") => {
    await ctx.db.insert(connectorScopes).values({ companyId: base.company.id, connectionId: base.connection.id, identity, scope: value });
    for (const teamId of teamIds) await ctx.db.insert(connectorScopeTeams).values({ companyId: base.company.id, connectionId: base.connection.id, identity, teamId });
  };
  const off = (identity = "notion") => ctx.db.insert(connectorAgentOff).values({ companyId: base.company.id, connectionId: base.connection.id, identity, agentId: base.agent.id });
  return { ...base, mine, theirs, decide, listed, effective, call, scope, off };
}

describe("who can use a direct tool", () => {
  it("lets every agent use a tool with no scope row", async () => {
    const w = await world();
    expect((await connectorReach(ctx.db, w.company.id, w.agent.id)).reaches(w.connection.id, "notion")).toBe(true);
    expect((await w.decide()).decision).toBe("allow");
    expect(await w.listed()).toHaveLength(1);
    expect(await w.effective()).toBe(1);
  });

  it("lets the agents of a team in the list use it", async () => {
    const w = await world();
    await w.scope("teams", [w.mine.id]);
    expect((await w.decide()).decision).toBe("allow");
    expect(await w.listed()).toHaveLength(1);
  });

  it("refuses the agents of a team that is not in the list, on the call and on the list", async () => {
    const w = await world();
    await w.scope("teams", [w.theirs.id]);
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
    expect(await w.effective()).toBe(0);
    expect((await w.call("search_pages", {})).message).toContain("cannot use");
  });

  it("refuses one agent that the person turned off, and leaves the scope as it was", async () => {
    const w = await world();
    await w.off();
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
    expect(await ctx.db.select().from(connectorScopes)).toEqual([]);
  });

  it("lets an agent with no team reach only tools with scope organization", async () => {
    const w = await world();
    await ctx.db.update(agents).set({ teamId: null }).where(eq(agents.id, w.agent.id));
    expect((await w.decide()).decision).toBe("allow");
    await w.scope("teams", [w.mine.id]);
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
  });
});

describe("who can use an Arcade tool", () => {
  it("scopes each Arcade tool by its toolkit, on the call and on the list", async () => {
    const w = await world(["Slack_SendMessage", "Gmail_SendEmail"], { applicationKey: "arcade", connectionName: "Arcade" });
    await w.scope("teams", [w.theirs.id], "slack");
    expect(await w.decide("Slack_SendMessage")).toMatchObject({ reason: "connection_out_of_scope" });
    expect((await w.decide("Gmail_SendEmail")).decision).toBe("allow");
    expect(await w.listed()).toEqual([w.entries.Gmail_SendEmail!.name]);
  });
});

describe("who can use a Composio tool", () => {
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";

  it("keeps the meta-tools listed, and denies a call whose slug names a tool out of scope", async () => {
    const w = await world([EXECUTE, "COMPOSIO_SEARCH_TOOLS"], { applicationKey: "composio", connectionName: "Composio" });
    await w.scope("teams", [w.theirs.id], "googleanalytics");
    expect(await w.listed()).toHaveLength(2);
    expect((await w.decide(EXECUTE)).decision).toBe("allow");
    expect(await w.call(EXECUTE, { tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT", arguments: {} }] })).toMatchObject({ status: "denied" });
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }] })).status).not.toBe("denied");
  });

  it("denies a call when the person turned the agent off for the tool the slug names", async () => {
    const w = await world([EXECUTE], { applicationKey: "composio", connectionName: "Composio" });
    await w.off("gmail");
    expect((await w.call(EXECUTE, { toolSlug: "GMAIL_SEND_EMAIL" })).status).toBe("denied");
  });
});

describe("the identity of a tool", () => {
  it("reads every slug field at any depth, by the longest toolkit prefix", () => {
    expect(composioIdentitiesOf({ tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).toEqual(["googleanalytics"]);
    expect(composioIdentitiesOf({ a: { b: [{ toolSlug: "GMAIL_SEND_EMAIL" }] }, slug: "SLACK_SEND_MESSAGE" }).sort()).toEqual(["gmail", "slack"]);
    expect(composioIdentitiesOf({ slug: "COMPOSIO_SEARCH_TOOLS" })).toEqual([]);
    expect(composioIdentitiesOf({ query: "send an email" })).toEqual([]);
    expect(composioIdentitiesOf({ tool_slug: "NOSUCHKIT_DO_IT" })).toEqual(["nosuchkit"]);
  });

  it("names a direct tool by its application, an Arcade tool by its toolkit, and a Composio meta-tool by none", () => {
    expect(identityOfTool("notion", "search_pages")).toBe("notion");
    expect(identityOfTool("arcade", "Slack_SendMessage")).toBe("slack");
    expect(identityOfTool("arcade", "Gmail.SendEmail")).toBe("gmail");
    expect(identityOfTool("composio", "COMPOSIO_MULTI_EXECUTE_TOOL")).toBeNull();
  });
});
```

  `COMPOSIO_MULTI_EXECUTE_TOOL` is a name for this test only. The check reads the arguments of any Composio
  meta-tool, so the test does not depend on the live name. Check the shape `createTeam` answers
  (`test/fixtures.ts:24`) and what `aGrantedCatalog` returns. Adjust the casts to match. The fake MCP serves the
  tools by name, so a Composio call that is not denied reaches the fake.

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/server test src/services/connection-reach.test.ts`. Expected:
  FAIL, cannot find `./connection-reach`.

- [ ] **Step 3: Write the code.**
  - `TOOL_DECISION_REASONS`: after `"rule_hold"`:

```ts
  // The agent is not in the tool's scope, or the person turned the agent off for it. `decide` gives it for a direct
  // or Arcade tool, before `decideToolAccess`. The invocation path gives it for a Composio call.
  "connection_out_of_scope",
```

  - `connector-connect.ts:149`: `export const toolkitKey = ...`.
  - `connection-reach.ts`:

```ts
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq } from "drizzle-orm";
import { agents, connectorAgentOff, connectorScopeTeams, connectorScopes, type Executor } from "@hindsight-os/db";
import { connectorIdentity, type ConnectorDefinition } from "@hindsight-os/shared";
import { toolkitKey } from "./connector-connect";

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;
/** Arcade's toolkit, by its loose key, to the catalogue identity. */
const ARCADE = new Map(ALL.flatMap((entry) => (entry.toolkits.arcade ? [[toolkitKey(entry.toolkits.arcade), entry.identity] as const] : [])));
/** Composio's toolkit slugs, upper-cased, longest first, with their identities. */
const COMPOSIO = ALL.flatMap((entry) => (entry.toolkits.composio ? [{ prefix: `${entry.toolkits.composio.toUpperCase()}_`, identity: entry.identity }] : [])).sort((a, b) => b.prefix.length - a.prefix.length);
const SLUG_KEYS = new Set(["tool_slug", "toolSlug", "slug"]);

/**
 * The catalogue identity of one tool entry. A direct connection has its application's. An Arcade tool has its
 * toolkit's. A Composio meta-tool has none: the call names the tools it reaches.
 */
export function identityOfTool(applicationKey: string, toolName: string): string | null {
  if (applicationKey === "composio") return null;
  if (applicationKey === "arcade") {
    const prefix = toolName.split(/[._]/u)[0] ?? toolName;
    return ARCADE.get(toolkitKey(prefix)) ?? connectorIdentity(prefix);
  }
  return connectorIdentity(applicationKey);
}

/**
 * The identities a Composio call reaches, read from the tool slugs in its arguments.
 *
 * Untested against live Composio: the shape of its execute meta-tool is not in this repository. So every string
 * under a key named tool_slug, toolSlug or slug counts, at any depth.
 */
export function composioIdentitiesOf(args: unknown): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (value === null || typeof value !== "object") return;
    for (const [key, inner] of Object.entries(value)) {
      if (SLUG_KEYS.has(key) && typeof inner === "string") {
        const slug = inner.toUpperCase();
        if (slug.startsWith("COMPOSIO_")) continue;
        found.add(COMPOSIO.find((toolkit) => slug.startsWith(toolkit.prefix))?.identity ?? connectorIdentity(slug.split("_")[0] ?? slug));
      } else visit(inner);
    }
  };
  visit(args);
  return [...found];
}

export interface Reach {
  /** True when the agent can use this tool of this connection. */
  reaches(connectionId: string, identity: string): boolean;
}

/**
 * Which tools one agent can reach.
 *
 * No `connector_scopes` row, or the scope `organization`: every agent. The scope `teams`: the agents of the teams in
 * `connector_scope_teams`. A row of `connector_agent_off` turns one agent off for one tool. An agent with no team
 * reaches only tools with scope `organization`.
 */
export async function connectorReach(db: Executor, companyId: string, agentId: string): Promise<Reach> {
  const [agent] = await db.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  const [scopes, teams, off] = await Promise.all([
    db.select().from(connectorScopes).where(eq(connectorScopes.companyId, companyId)),
    agent?.teamId ? db.select().from(connectorScopeTeams).where(and(eq(connectorScopeTeams.companyId, companyId), eq(connectorScopeTeams.teamId, agent.teamId))) : Promise.resolve([]),
    db.select().from(connectorAgentOff).where(and(eq(connectorAgentOff.companyId, companyId), eq(connectorAgentOff.agentId, agentId))),
  ]);
  const key = (connectionId: string, identity: string) => `${connectionId}:${identity}`;
  const scopeOf = new Map(scopes.map((row) => [key(row.connectionId, row.identity), row.scope]));
  const ofTeam = new Set(teams.map((row) => key(row.connectionId, row.identity)));
  const turnedOff = new Set(off.map((row) => key(row.connectionId, row.identity)));
  return {
    reaches(connectionId, identity) {
      const at = key(connectionId, identity);
      if (turnedOff.has(at)) return false;
      return (scopeOf.get(at) ?? "organization") === "organization" || ofTeam.has(at);
    },
  };
}
```

  - `tool-policies.ts`: add `reachable: boolean` to `ToolDecisionContext`. In `snapshotFor`:
    `const identity = identityOfTool(found.applicationKey, found.row.toolName);` and
    `reachable: identity === null || (await connectorReach(db, companyId, input.agentId)).reaches(found.row.connectionId, identity)`.
    In `decide`:

```ts
      const context = await snapshotFor(companyId, input);
      // §5.3: a tool out of the agent's scope is refused before any profile or policy is read.
      if (!context.reachable) return { ...context, decision: { decision: "deny", reason: "connection_out_of_scope", policyIds: [], profileIds: [] } };
      return { ...context, decision: decideToolAccess(context.snapshot) };
```

  - `tool-invocations.ts`, at line 359, replace `const policyDecision = context.decision;` with:

```ts
      // §5.3: a Composio meta-tool serves every Composio tool, so its call is checked by the tools its slugs name.
      const outOfScope =
        found.applicationKey === "composio" && context.decision.decision !== "deny"
          ? await (async () => {
              const reach = await connectorReach(db, input.companyId, input.agentId);
              return composioIdentitiesOf(input.arguments).some((identity) => !reach.reaches(found.row.connectionId, identity));
            })()
          : false;
      const policyDecision = outOfScope ? { decision: "deny" as const, reason: "connection_out_of_scope" as const, policyIds: [], profileIds: [] } : context.decision;
```

    The rest of the path records the denial as it records any other.
  - `tool-invocations.ts:401`: pick the sentence by reason. Add to `sentences.ts`:
    `connectionOutOfScope: (tool: string) => \`${tool} reaches a tool you cannot use. Ask the person to let your team use it.\``.
  - `tool-profiles.ts` `effectiveTools`: read `connectorReach` beside the catalog. Keep an item when
    `identityOfTool(item.applicationKey, item.entry.toolName)` is null or reachable on `item.entry.connectionId`.
  - `tool-invocations.ts` `listForAgent`: it builds on `effectiveTools`, so it drops the same entries. Add a one-line
    comment there that says so.
  - `en.json` `reason`: `"connection_out_of_scope": "This agent cannot use this tool."`.

- [ ] **Step 4: Run** `connection-reach.test.ts`, `routes/tool-policies.test.ts`, `routes/tool-profiles.test.ts`,
  `routes/agent-tools.test.ts`, `routes/mcp-gateway.test.ts`, `services/connector-connect.test.ts`. Expected: PASS.
  Run `pnpm typecheck` and `pnpm lint:words`.

- [ ] **Step 5: Commit.** `feat(server): an agent reaches only the tools in its scope, Composio calls by their slugs`

---

## Task 29: The person sets each tool's scope and turns one agent off

**Files:**
- Modify: `packages/shared/src/api/tool-access.ts` (new `ToolScope`, `ToolScopeList`, `ToolScopePut`,
  `AgentToolSwitch`, `AgentToolSwitchList`, `AgentToolSwitchPut`)
- Modify: `apps/server/src/services/connection-reach.ts` (`toolsOfConnection`, the writes)
- Create: `apps/server/src/routes/connection-reach.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/routes/openapi.test.ts`, `apps/server/src/auth/capability-table.ts`
- Test: `apps/server/src/services/connection-reach.test.ts`

The tools a connection holds (`toolsOfConnection(db, companyId, connectionId)`):
- direct: one, `connectorIdentity(applicationKey)`;
- Arcade: the distinct `identityOfTool` of its active catalog entries;
- Composio: one per `connector_app_snapshots` row of the connection with status `connected`, the toolkit mapped to
  the catalogue identity whose `toolkits.composio` equals it.

Each tool carries its name from the catalogue (`connectorIdentity` of the name when the catalogue has none).

- [ ] **Step 1: Write the shared shapes.**

```ts
export const ConnectionScope = z.enum(["organization", "teams"]);
export type ConnectionScope = z.infer<typeof ConnectionScope>;

/** Who can use one tool of a connection. `teamIds` is empty unless the scope is `teams`. */
export const ToolScope = z.object({ identity: z.string(), name: z.string(), scope: ConnectionScope, teamIds: z.array(Id) }).meta({ id: "ToolScope" });
export const ToolScopeList = z.object({ items: z.array(ToolScope) }).meta({ id: "ToolScopeList" });
export const ToolScopePut = z
  .object({ scope: ConnectionScope, teamIds: z.array(Id).max(50).default([]) })
  .refine((put) => put.scope === "organization" || put.teamIds.length > 0, { path: ["teamIds"], message: "Pick at least one team" })
  .meta({ id: "ToolScopePut" });
export type ToolScopePut = z.infer<typeof ToolScopePut>;

/** One tool an agent's scope reaches, and whether the person left the agent on for it. */
export const AgentToolSwitch = z.object({ connectionId: Id, connectionName: z.string(), identity: z.string(), name: z.string(), on: z.boolean() }).meta({ id: "AgentToolSwitch" });
export const AgentToolSwitchList = z.object({ items: z.array(AgentToolSwitch) }).meta({ id: "AgentToolSwitchList" });
export const AgentToolSwitchPut = z.object({ on: z.boolean() }).meta({ id: "AgentToolSwitchPut" });
```

- [ ] **Step 2: Write the failing tests.** Add to `connection-reach.test.ts`:

```ts
describe("the person's settings", () => {
  it("sets one tool's scope to two teams, and back to the organization", async () => {
    const w = await world();
    const base = `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/scopes`;
    expect(await (await ctx.request("GET", base)).json()).toEqual({ items: [{ identity: "notion", name: "Notion", scope: "organization", teamIds: [] }] });
    expect(await (await ctx.request("PUT", `${base}/notion`, { scope: "teams", teamIds: [w.mine.id, w.theirs.id] })).json()).toMatchObject({ scope: "teams", teamIds: expect.arrayContaining([w.mine.id, w.theirs.id]) });
    expect(await (await ctx.request("PUT", `${base}/notion`, { scope: "organization" })).json()).toMatchObject({ scope: "organization", teamIds: [] });
    expect((await ctx.request("PUT", `${base}/notion`, { scope: "teams", teamIds: [] })).status).toBe(400);
  });

  it("refuses a tool the connection does not hold, and a team of another organization", async () => {
    // PUT .../scopes/gmail on the Notion connection: 404. Make a second company with a team, PUT scope teams with
    // that team's id: 400, field teamIds.
  });

  it("scopes one Composio tool apart from the others", async () => {
    // world([EXECUTE], { applicationKey: "composio", connectionName: "Composio" }). Insert two connector_app_snapshots
    // rows of the connection, toolkits "gmail" and "google_analytics", status connected (copy the insert of
    // connector-apps.test.ts). GET .../scopes lists gmail and googleanalytics. PUT googleanalytics to teams [theirs].
    // A call with slug GOOGLE_ANALYTICS_RUN_REPORT is denied. A call with GMAIL_SEND_EMAIL is not.
  });

  it("lists the agent's tools with a switch, and the switch turns only that agent off", async () => {
    const w = await world();
    const path = `/api/v1/companies/${w.company.id}/agents/${w.agent.id}/tool-switches`;
    const one = (on: boolean) => ({ items: [{ connectionId: w.connection.id, connectionName: "Notion", identity: "notion", name: "Notion", on }] });
    expect(await (await ctx.request("GET", path)).json()).toEqual(one(true));
    await ctx.request("PUT", `${path}/${w.connection.id}/notion`, { on: false });
    expect(await (await ctx.request("GET", path)).json()).toEqual(one(false));
    expect(await w.decide()).toMatchObject({ reason: "connection_out_of_scope" });
    await ctx.request("PUT", `${path}/${w.connection.id}/notion`, { on: true });
    expect((await w.decide()).decision).toBe("allow");
  });

  it("does not list a tool out of the agent's scope on its page", async () => {
    const w = await world();
    await w.scope("teams", [w.theirs.id]);
    expect(await (await ctx.request("GET", `/api/v1/companies/${w.company.id}/agents/${w.agent.id}/tool-switches`)).json()).toEqual({ items: [] });
  });
});
```

  Write the bodies that are comments in full.

- [ ] **Step 3: Run it.** Expected: FAIL, 404 on the new paths.

- [ ] **Step 4: Write the code.** In `connection-reach.ts`, add `toolsOfConnection` and
  `createConnectionReachService({ db })`:
  - `scopes(companyId, connectionId)`: one `ToolScope` per tool of the connection.
  - `setScope(companyId, connectionId, identity, put)`: one transaction. The identity must be a tool of the
    connection (`NotFoundError`). Each team must belong to the organization (`ValidationError("Pick teams of this
    organization", { field: "teamIds" })`). Upsert the `connector_scopes` row. Replace the tool's
    `connector_scope_teams` rows when the scope is `teams`, and delete them when it is `organization`.
  - `agentSwitches(companyId, agentId)`: every tool of every enabled connection that the scope reaches, ignoring
    the agent switch, with `on` false where a `connector_agent_off` row exists. Order by connection name, then
    tool name.
  - `setAgentSwitch(companyId, agentId, connectionId, identity, on)`: insert or delete the `connector_agent_off`
    row.
  - Routes in `routes/connection-reach.ts`: `GET .../tool-connections/{id}/scopes` (`ToolScopeList`), `PUT
    .../tool-connections/{id}/scopes/{identity}` (`ToolScope`), `GET .../agents/{agentId}/tool-switches`
    (`AgentToolSwitchList`), `PUT .../agents/{agentId}/tool-switches/{connectionId}/{identity}` (`AgentToolSwitch`).
    Mount them in `app.ts`. Add the paths and the component names to `openapi.test.ts`.
  - Add the two PUT routes to `apps/server/src/auth/capability-table.ts` with the claim the table gives
    `PATCH tool-connections/{id}` today (read the table and use the same claim).

- [ ] **Step 5: Run** `connection-reach.test.ts`, `routes/tool-connections.test.ts`, `routes/openapi.test.ts`.
  Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 6: Commit.** `feat(server): the person sets who can use each tool of a connection, and turns one agent off`

---

## Task 30: The lead lists the organization's connections

**Files:**
- Create: `packages/shared/src/api/agent-connections.ts`; export it from `packages/shared/src/index.ts`
- Modify: `apps/server/src/services/connection-reach.ts` (`listForAgent`)
- Modify: `apps/server/src/routes/agent-tools.ts` (one route)
- Modify: `packages/agent-mcp/src/catalog.ts` (after `request_access`, line 146)
- Modify: `packages/agent-mcp/src/catalog.test.ts:18-37` (the name list)
- Test: `apps/server/src/services/connection-reach.test.ts`, `packages/agent-mcp/src/catalog.test.ts`

§6.1: the tool returns the connections the calling agent can reach, each with its tool, its kinds and its way.
With `kind`, it also returns every tool of that kind with whether it is connected and the ways the organization
could connect it. It ranks nothing.

How a connection names its tools: `toolsOfConnection` from Task 29. The browser connection adds one tool per
catalogue entry whose `signInUrl` origin is in a saved login's origins.

The list is per tool. A tool the agent cannot reach (`connectorReach`, Task 28) is left out. A connection with no
reachable tool is left out.

- [ ] **Step 1: Write the shared shapes.**

```ts
import { z } from "zod";
import { Id } from "../domain/slug";
import { ConnectorKindKey } from "../connectors/kinds";
import { KindTools } from "./connectors";

/** One tool a connection holds, with the kinds that list it. */
export const ReachedTool = z.object({ identity: z.string(), name: z.string(), kinds: z.array(ConnectorKindKey) }).meta({ id: "ReachedTool" });

/** One connection the agent can reach, and how the organization connected it. */
export const ReachedConnection = z
  .object({ connectionId: Id, name: z.string(), through: z.enum(["composio", "arcade", "direct", "browser"]), tools: z.array(ReachedTool) })
  .meta({ id: "ReachedConnection" });

/** What `list_connections` answers. `kind` is null unless the agent named a kind. */
export const AgentConnections = z.object({ connections: z.array(ReachedConnection), kind: KindTools.nullable() }).meta({ id: "AgentConnections" });
export type AgentConnections = z.infer<typeof AgentConnections>;
```

- [ ] **Step 2: Write the failing tests.**
  - Server, in `connection-reach.test.ts`:

```ts
describe("list_connections", () => {
  it("lists what an agent in a team can reach, and not the connection of another team", async () => {
    const w = await world();
    const read = async () => (await (await ctx.request("GET", "/api/v1/agents/me/connections", undefined, w.key)).json()) as AgentConnections;
    expect((await read()).connections.map((c) => c.connectionId)).toEqual([w.connection.id]);
    expect((await read()).connections[0]).toMatchObject({ through: "direct", tools: [{ identity: "notion", kinds: ["docs-and-wiki"] }] });
    await w.scope("teams", [w.theirs.id]);
    expect((await read()).connections).toEqual([]);
  });

  it("lists only the Composio tools the agent can reach", async () => {
    // world(["COMPOSIO_SEARCH_TOOLS"], { applicationKey: "composio", connectionName: "Composio" }), with two
    // connector_app_snapshots rows, gmail and google_analytics, connected. Scope googleanalytics to teams [theirs].
    // The Composio connection lists one tool: gmail, through "composio".
  });

  it("with a kind, lists the tools of the kind that are not connected, with their ways", async () => {
    const w = await world();
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/connections?kind=team-chat", undefined, w.key)).json()) as AgentConnections;
    expect(body.kind?.tools.map((tool) => tool.identity)).toEqual(expect.arrayContaining(["slack", "teams"]));
    expect(body.kind?.tools.every((tool) => tool.connected === false)).toBe(true);
  });
});
```

    `world()` from Task 28 names the connection "Notion", and the application key `notion` gives the identity.
    Write the Composio body in full.
  - Agent tools, in `catalog.test.ts`: add `"list_connections"` after `"request_access"` in the name list at line 21.
    Add:

```ts
  it("list_connections reads what the agent can reach, and names a kind when one is given", async () => {
    const tool = CATALOG.find((t) => t.name === "list_connections")!;
    expect(tool.sideEffect).toBe("read");
    expect(tool.claims).toEqual(["tools:read"]);
    expect(tool.description).not.toMatch(/YouTube|Stripe|Slack|Notion/);
    const calls: { method: string; path: string }[] = [];
    const api = (async (method: string, path: string) => {
      calls.push({ method, path });
      return { connections: [], kind: null };
    }) as Parameters<typeof tool.call>[1];
    const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };
    await tool.call({ kind: "crm" }, api, env);
    await tool.call({}, api, env);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/agents/me/connections?kind=crm" }, { method: "GET", path: "/api/v1/agents/me/connections" }]);
  });
```

- [ ] **Step 3: Run them.** Expected: FAIL.

- [ ] **Step 4: Write the code.**
  - `connection-reach.ts`: `listForAgent(companyId, agentId, kind)`. Read the reach, the reachable connections with
    their application keys, the snapshots and the saved logins. Build `ReachedConnection` by the three rules above.
    With a kind, add `waysToConnect.toolsOfKind(companyId, kind, null)`.
  - `routes/agent-tools.ts`: `GET /api/v1/agents/me/connections`, query `kind: ConnectorKindKey.optional()`,
    claim `tools:read`. The prefix entry `ALL /api/v1/agents/me/*` in `auth/agent-surface.ts` already admits it.
  - `catalog.ts`, after `request_access`:

```ts
  /**
   * §6.1: the connections the calling agent can reach. With a kind, also every tool of that kind and the ways the
   * organization could connect it. It ranks nothing. The agent picks.
   */
  define({ name: "list_connections", title: "List connections", description: "List the connections you can use. Each one names its tools, the kinds of job each tool does, and how the organization connected it. Give kind to also list every tool of that kind, whether the organization connects it, and the ways it could connect it. Use it to pick where the work is delivered. Use request_access with a tool's identity to ask the person to connect one.", input: { kind: z.enum(CONNECTOR_KIND_KEYS).optional() }, claims: ["tools:read"], sideEffect: "read", call: (a, api) => api("GET", a.kind ? `/api/v1/agents/me/connections?kind=${a.kind}` : "/api/v1/agents/me/connections") }),
```

  - Add the path and the three component names to `openapi.test.ts`.

- [ ] **Step 5: Run** `connection-reach.test.ts`, `routes/openapi.test.ts`, the agent tools `src/catalog.test.ts` and
  `auth/agent-surface.test.ts`. Expected: PASS. Run `pnpm typecheck`.

- [ ] **Step 6: Commit.** `feat(agent-mcp): list_connections names what the agent can reach, and the tools of a kind`

---

## Task 31: The plan's seventh heading, "Where the work is delivered"

**Files:**
- Modify: `packages/shared/src/api/solutions.ts:425` (comment), `:430-437` (`PLAN_HEADINGS`), `:445`, `:476`,
  `:965-968` (comments), `:993-1007` (`draftPlanOf`)
- Modify: `packages/shared/src/api/plans.ts:14` (comment)
- Modify: `apps/server/src/services/plans.ts:27-30` (`missingHeadingsSentence`), `:42` (comment)
- Modify: `apps/server/src/services/setup.ts:45-58` (`planTaskDescription`)
- Modify: `apps/server/src/runtime/prompt.ts:537`
- Modify: `apps/server/src/routes/plans.ts:38`
- Modify: `apps/server/src/routes/agent-me.ts:169` (comment)
- Modify: `packages/agent-mcp/src/catalog.ts:188` (comment), `:195` (`write_plan`)
- Create: `packages/db/migrations/0038_plan_delivery_heading.sql` (custom)
- Test: `apps/server/src/services/plans.test.ts:92`, `:131`; `packages/shared/src/api/solutions.test.ts`;
  `packages/db/src/migrate.test.ts`

A plan document is a `documents` row with `owner_kind = 'pipeline'`, `owner_id = business_functions.pipeline_id`
and `key = 'plan'` (`plans.ts:116-119`). Its text is in `document_revisions`, one row per revision, and
`documents.current_revision_id` names the current one. A plan saved before this change has six headings, so
`assertPlanWrite` (`plans.ts:44`) would refuse the lead's next write. The migration appends the heading as a new
revision, written by the system, with the reason "Added the heading Where the work is delivered.". It does not
touch `business_functions.plan_accepted_at`, so a plan keeps its accepted state.

- [ ] **Step 1: Write the failing tests.**
  - `solutions.test.ts` (shared):

```ts
describe("the seventh heading", () => {
  it("ends the plan with Where the work is delivered", () => {
    expect(PLAN_HEADINGS).toHaveLength(7);
    expect(PLAN_HEADINGS.at(-1)).toBe("Where the work is delivered");
  });

  it("writes the seventh heading empty in a draft plan", () => {
    const draft = draftPlanOf(WATCH_COMPETITORS);
    expect(draft.trimEnd().endsWith("## Where the work is delivered")).toBe(true);
    expect(missingPlanHeadings(draft)).toEqual([]);
    expect(emptyPlanSections(draft)).toEqual(["Where the work is delivered"]);
  });
});
```

  - `plans.test.ts:92`: the message reads `The plan needs all seven headings. Add: "${PLAN_HEADINGS[4]}".`.
  - `plans.test.ts`, beside line 131:

```ts
    expect(planTask.description).toContain("Use the seven headings");
    expect(planTask.description).toContain('"Where the work is delivered"');
```

    And for an entry with deliveries (install `watch-competitors` in that test's way):

```ts
    expect(planTask.description).toContain("Where sellers read (kind team-chat): Publish the card where the people who sell will see it.");
```

  - `migrate.test.ts`:

```ts
describe("0038 the plan's seventh heading", () => {
  async function aPlan(body: string) {
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const documentId = newId();
    const revisionId = newId();
    await t.sql`insert into hindsight_os.documents (id, company_id, owner_kind, owner_id, key, title) values (${documentId}, ${c.id}, 'pipeline', ${newId()}, 'plan', 'Plan')`;
    await t.sql`insert into hindsight_os.document_revisions (id, company_id, document_id, revision_number, body) values (${revisionId}, ${c.id}, ${documentId}, 1, ${body})`;
    await t.sql`update hindsight_os.documents set current_revision_id = ${revisionId} where id = ${documentId}`;
    return documentId;
  }
  const SIX = ["# Plan", "", ...PLAN_HEADINGS.slice(0, 6).flatMap((heading) => [`## ${heading}`, "", "Text.", ""])].join("\n");

  it("0038 adds the heading to a six-heading plan once, as a system revision with the reason", async () => {
    await t.reset();
    const six = await aPlan(SIX);
    const seven = await aPlan(`${SIX}\n## Where the work is delivered\n\nThe card store.\n`);
    const statements = await customStatements("0038_plan_delivery_heading.sql");
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const revisions = await t.sql<{ document_id: string; revision_number: number; body: string; author_kind: string | null; author_id: string | null; summary: string | null }[]>`
      select document_id, revision_number, body, author_kind, author_id, summary from hindsight_os.document_revisions order by document_id, revision_number`;
    const ofSix = revisions.filter((row) => row.document_id === six);
    expect(ofSix.map((row) => row.revision_number)).toEqual([1, 2]);
    expect(ofSix[1]).toMatchObject({ author_kind: "system", author_id: "00000000-0000-0000-0000-000000000000", summary: "Added the heading Where the work is delivered." });
    expect(ofSix[1]!.body.endsWith("## Where the work is delivered\n")).toBe(true);
    expect(missingPlanHeadings(ofSix[1]!.body)).toEqual([]);
    const [doc] = await t.sql<{ current_revision_id: string }[]>`select current_revision_id from hindsight_os.documents where id = ${six}`;
    const [current] = await t.sql<{ revision_number: number }[]>`select revision_number from hindsight_os.document_revisions where id = ${doc!.current_revision_id}`;
    expect(current?.revision_number).toBe(2);
    expect(revisions.filter((row) => row.document_id === seven)).toHaveLength(1);
  });
});
```

    `customStatements(file)` reads the file, splits on `--> statement-breakpoint`, drops comment lines and empty
    parts. Import `PLAN_HEADINGS` and `missingPlanHeadings` from `@hindsight-os/shared`.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the shared code.**
  - Add `"Where the work is delivered",` as the last item of `PLAN_HEADINGS`.
  - `draftPlanOf`: destructure `const [achieve, measures, process, teamHeading, unknown, good, delivered] =
    PLAN_HEADINGS;` and add `...section(delivered, []),` after the `good` section. The lead writes it.
  - Change "six" to "seven" in the comments at lines 425, 445, 476, 965 and 968, and in `api/plans.ts:14`.

- [ ] **Step 4: Write the server code.**
  - `plans.ts:28-30`: `The plan needs all seven headings. Add: ...`. The comment at line 42: "seven headings".
  - `setup.ts:50`: "Use the seven headings: ...". `planTaskDescription` takes the entry's deliveries. After the
    headings line, when there are deliveries, add:

```ts
    ...(deliveries.length > 0
      ? [`Name where the work is delivered, one home for each of these. Call list_connections with each kind:\n\n${deliveries.map((delivery) => `- ${delivery.label} (kind ${delivery.kind}): ${delivery.purpose}`).join("\n")}`]
      : []),
```

    The caller of `planTaskDescription` reads the function's `solution_key` with `findSolution` and passes
    `solution?.deliveries ?? []`.
  - `prompt.ts:537`: "under the seven headings".
  - `routes/plans.ts:38`: "under its seven headings".
  - `agent-me.ts:169`: "under its seven headings".
  - `catalog.ts:188`: "under seven headings". `catalog.ts:195`: "the whole plan under its seven headings, in
    order: ..., \"What good looks like\", \"Where the work is delivered\"."
  - Run `git grep -n -i "six headings\|six sections\|the six" apps/server/src packages/shared/src packages/agent-mcp/src`
    and change each one that is about the plan.

- [ ] **Step 5: Write the migration.** `pnpm --filter @hindsight-os/db exec drizzle-kit generate --custom --name
  plan_delivery_heading`. It writes an empty `0038_plan_delivery_heading.sql` and its journal entry. Write:

```sql
-- A plan saved with six headings gets the seventh, empty, as a new revision by the system.
INSERT INTO "hindsight_os"."document_revisions" ("id", "company_id", "document_id", "revision_number", "body", "author_kind", "author_id", "summary")
SELECT gen_random_uuid(), d."company_id", d."id",
  (SELECT max(x."revision_number") FROM "hindsight_os"."document_revisions" AS x WHERE x."document_id" = d."id") + 1,
  rtrim(r."body", E'\n') || E'\n\n## Where the work is delivered\n',
  'system', '00000000-0000-0000-0000-000000000000', 'Added the heading Where the work is delivered.'
FROM "hindsight_os"."documents" AS d
JOIN "hindsight_os"."document_revisions" AS r ON r."id" = d."current_revision_id"
WHERE d."owner_kind" = 'pipeline' AND d."key" = 'plan'
  AND r."body" !~* '(^|\n) {0,3}#{1,6}\s+where the work is delivered\s*#*\s*(\n|$)';
--> statement-breakpoint
-- The new revision is the current one.
UPDATE "hindsight_os"."documents" AS d SET "current_revision_id" = r."id", "updated_at" = now()
FROM "hindsight_os"."document_revisions" AS r
WHERE r."document_id" = d."id" AND d."owner_kind" = 'pipeline' AND d."key" = 'plan'
  AND r."author_kind" = 'system' AND r."summary" = 'Added the heading Where the work is delivered.'
  AND r."revision_number" = (SELECT max(x."revision_number") FROM "hindsight_os"."document_revisions" AS x WHERE x."document_id" = d."id")
  AND d."current_revision_id" IS DISTINCT FROM r."id";
```

  `gen_random_uuid()` is built into Postgres 13 and later. Check the dev database with `select version()`. The
  application writes ids with `newId()`, and nothing orders revisions by id: every read orders by
  `revision_number`.

- [ ] **Step 6: Run** the shared tests, `plans.test.ts`, `runtime/prompt.test.ts`, `routes/agent-me.test.ts`,
  `routes/setup-answers.test.ts`, the agent tools tests, the DB tests and the web plan tests
  (`cd apps/web && pnpm jest src/components/business-functions/plan.test.tsx`). Expected: PASS. Apply the migration
  with `pnpm --filter @hindsight-os/db migrate`. Read one saved plan back and check it ends with the heading. Run
  `pnpm typecheck`.

- [ ] **Step 7: Commit.** `feat(shared): the plan gets a seventh heading, and every saved plan gets it`

---

## Task 32: writing-a-plan teaches where the work is delivered

**Files:**
- Modify: `packages/skills-catalog/skills/writing-a-plan/SKILL.md` (front matter `version`, line 15, the heading
  list, a new section 7, sections 7 to 9 become 8 to 10)
- Modify: `packages/skills-catalog/src/catalog.test.ts:150`, `:152`, `:202`

- [ ] **Step 1: Write the failing test.** In `catalog.test.ts`:
  - Lines 150 and 202: `expect(String(skill.frontmatter.version)).toBe("6");`.
  - Line 152: the step list becomes `"## 1. Find the measure", ..., "## 6. Say what good looks like", "## 7. Say where
    the work is delivered", "## 8. Propose the rules", "## 9. Ask the person to accept the plan", "## 10. Open the
    work"`.
  - Line 153: add `"list_connections"` and `"request_access"` to the tool list.
  - Add:

```ts
  it("teach the lead to pick a home for each work product from the organization's connections", () => {
    const body = shippedSkills().find((candidate) => candidate.slug === "writing-a-plan")!.files[0]!.body;
    expect(body).toContain("The plan has seven sections");
    expect(body).toContain("- Where the work is delivered");
    expect(body).toContain("Prefer a tool the organization already connects");
    expect(body).toMatch(/If no tool fits, name a tool and say what connecting it needs/);
  });
```

- [ ] **Step 2: Run it.** `pnpm --filter @hindsight-os/skills-catalog test src/catalog.test.ts`. Expected: FAIL.

- [ ] **Step 3: Write the skill.** Set `version: 6`. Line 15: "The plan has seven sections, in this order." Add
  "- Where the work is delivered" at the end of the heading list. After section 6, add:

```markdown
## 7. Say where the work is delivered

Each work product goes to a place where people read it. Name that place for each product.

1. Name each work product the processes make. Name who reads each one.
2. Find where those people already read. Your plan task names the kind of each home your function needs. Call `list_connections` with each kind. It lists the tools of that kind, whether the organization connects each one, and the ways to connect it.
3. Prefer a tool the organization already connects.
4. Name one home for each work product. Give the reason in one sentence.
5. If no tool fits, name a tool and say what connecting it needs.

After the person accepts the plan, call `request_access` with the identity of each home that is not connected. When the home connects, file the first task that delivers there.
```

  Renumber "## 7. Propose the rules" to 8, "## 8. Ask the person to accept the plan" to 9, "## 9. Open the work" to
  10. Read the whole file for a reference to a section by number, and change it.

- [ ] **Step 4: Run** the skills catalog tests. Expected: PASS. Read the new section as the lead reads it: it
  names no product, no domain, and holds no output to copy.

- [ ] **Step 5: Commit.** `feat(skills): writing-a-plan teaches the lead to pick where the work is delivered`

---

## Task 33: The setup page lists each read slot by kind, and each delivery

**Files:**
- Create: `apps/web/src/lib/api/connector-ways.ts`
- Create: `apps/web/src/components/connectors/ways-list.tsx`
- Modify: `apps/web/src/lib/api/keys.ts` (the query keys)
- Modify: `apps/web/src/components/catalog/solution-detail.tsx:83-89`, `:211-214`, and a new section above the
  `TeamChoice` section at line 198
- Modify: `apps/web/src/messages/en.json` (`catalog` namespace at line 3650; `connectors` namespace at line 1121)
- Modify: `apps/web/src/components/catalog/test-fixtures.ts` (`catalogRoutes`: the tools of a kind)
- Test: `apps/web/src/components/catalog/solution-detail.test.tsx`, `apps/web/src/components/connectors/ways-list.test.tsx`

§7: the count counts read slots only. A second line says how many delivery homes the lead picks. Each read slot is
listed by kind, with the tools of the kind and each tool's ways. A tool through Composio shows the Composio mark,
whether the organization holds Composio or not. Each delivery reads "The lead picks this in the plan", with the
kind.

- [ ] **Step 1: Write the hooks.** `connector-ways.ts`, in the shape of `lib/api/access-requests.ts`:
  - `useKindTools(companyId, kind, suggested)` reads `GET /companies/{companyId}/connector-kinds/{kind}/tools?suggested=`
    with the schema `KindTools`.
  - `useToolWays(companyId, identity)` reads `GET .../connectors/{identity}/ways` with `ToolWays`.
  - `useConnectTask(companyId, taskId)` and `usePickConnectTool(companyId, taskId)` for Task 34.
  - `useCreatePendingConnect(companyId)`, `usePendingConnect(companyId, id, { poll })` and
    `useFinishPendingConnect(companyId)` for Task 37.
  - Add the keys to `keys.ts`.

- [ ] **Step 2: Write the failing tests.**
  - `ways-list.test.tsx`:

```tsx
const tool = (ways: ToolWays["ways"]): ToolWays => ({ identity: "googleanalytics", name: "Google Analytics", logo: null, connected: ways[0]?.kind === "connected", ways });

it("names each way in the order the server gives", () => {
  renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }, { kind: "browser", signInUrl: "https://analytics.google.com" }])} onConnect={() => {}} />, { company: company() });
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringContaining("Through Composio"), expect.stringContaining("Sign in at analytics.google.com")]);
});

it("shows the Composio mark and says the organization does not hold Composio yet", () => {
  renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }])} onConnect={() => {}} />, { company: company() });
  expect(screen.getByRole("img", { name: "Composio" })).toBeInTheDocument();
  expect(screen.getByText("Set up Composio first")).toBeInTheDocument();
});

it("says a connected tool is connected, and offers no button for it", () => {
  renderWithProviders(<WaysList tool={tool([{ kind: "connected", through: "composio", connectionId: null }])} onConnect={() => {}} />, { company: company() });
  expect(screen.getByText("Connected through Composio")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});
```

  - `solution-detail.test.tsx`. Give `catalogRoutes` a route for `connector-kinds/*/tools` that answers a
    `KindTools` with Google Analytics (Composio, not held) and Plausible Analytics. Give the video fixture one read
    slot `{ key: "analytics", kind: "web-analytics", suggested: "googleanalytics" }` and one delivery `{ key:
    "pages", kind: "website", label: "Where your pages are published", purpose: "Publish the page." }`.

```tsx
it("counts the read slots only, and says how many homes the lead picks", async () => {
  render();
  expect(await screen.findByText(/1 account to connect/)).toBeInTheDocument();
  expect(screen.getByText("The lead picks 1 home for the work in the plan.")).toBeInTheDocument();
});

it("lists a read slot by kind, with the tools of the kind and the Composio mark without Composio", async () => {
  render();
  const slot = await screen.findByTestId("read-slot-analytics");
  expect(within(slot).getByText("Web analytics")).toBeInTheDocument();
  expect(within(slot).getByText("Google Analytics")).toBeInTheDocument();
  expect(within(slot).getByText("Plausible Analytics")).toBeInTheDocument();
  expect(within(slot).getByRole("img", { name: "Composio" })).toBeInTheDocument();
});

it("lists a delivery as one the lead picks in the plan, with its kind", async () => {
  render();
  const home = await screen.findByTestId("delivery-pages");
  expect(within(home).getByText("Where your pages are published")).toBeInTheDocument();
  expect(within(home).getByText("Website and CMS. The lead picks this in the plan.")).toBeInTheDocument();
});
```

- [ ] **Step 3: Run them.** `cd apps/web && pnpm jest src/components/catalog/solution-detail.test.tsx
  src/components/connectors/ways-list.test.tsx`. Expected: FAIL.

- [ ] **Step 4: Write the code.**
  - `WaysList({ tool, onConnect })` draws one `<li>` per way, in the server's order:
    - `connected`: "Connected through {through}" and no button.
    - `aggregator`: the aggregator's mark (`ConnectorLogo` with slug `composio` or `arcade`; it falls back to the
      name for Arcade, which has no file in `public/brands`), "Through {provider}", and a button "Connect". When
      `held` is false, the line under it reads "Set up {provider} first". The button calls `onConnect(way)`.
    - `direct`: the method's label and a button "Connect".
    - `browser`: "Sign in at {host}" and a button "Sign in".
  - `solution-detail.tsx`:
    - Line 89 stays `const connections = tally.connections.length;`. `tally.connections` is the read slots, so the
      count already counts read slots only. Add `const homes = entry.deliveries.length;`.
    - Under the line at 213, add `{homes > 0 ? <p ...>{t("homesLine", { homes })}</p> : null}`.
    - Add a section "What the team connects" above the `TeamChoice` section. It draws, for each slot of
      `tally.connections`, a `ReadSlot` (`data-testid="read-slot-<key>"`) with the kind's label, the slot's purpose,
      and the tools from `useKindTools(organization.id, slot.kind, slot.suggested)`, each with its name and a
      `WaysList`. On this page the Connect buttons do nothing: nothing is installed yet. Pass `onConnect={undefined}`
      and let `WaysList` draw no buttons when `onConnect` is undefined.
    - Then, for each delivery, a row (`data-testid="delivery-<key>"`) with its label and
      `t("deliveryLine", { kind: findKind(delivery.kind)!.label })`.
    - With no organization yet, skip the tool lists and show the kind labels only.
  - §4.1 says the connector page reads the same function. In `connector-browse.tsx`, the dialog of one connector
    (the one whose heading the test at `connector-browse.test.tsx:156` finds) draws `WaysList` from `useToolWays`
    above its methods. Add one test there: the dialog of Google Analytics lists "Through Composio".
  - `en.json`:
    - `catalog.homesLine`: `"{homes, plural, one {The lead picks 1 home for the work in the plan.} other {The lead picks # homes for the work in the plan.}}"`
    - `catalog.connectsHeading`: `"What the team connects"`
    - `catalog.deliveryLine`: `"{kind}. The lead picks this in the plan."`
    - `connectors.ways.connected`: `"Connected through {through, select, composio {Composio} arcade {Arcade} direct {its own connection} other {the browser}}"`
    - `connectors.ways.through`: `"Through {provider, select, composio {Composio} other {Arcade}}"`
    - `connectors.ways.setUpFirst`: `"Set up {provider, select, composio {Composio} other {Arcade}} first"`
    - `connectors.ways.signIn`: `"Sign in at {host}"`
    - `connectors.ways.connect`: `"Connect"`, `connectors.ways.signInButton`: `"Sign in"`
  - Use the page's own `SectionLabel`, `Badge` and spacing. Take no colour from a mock.

- [ ] **Step 5: Run** the catalog and connectors tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS,
  exit 0.

- [ ] **Step 6: Commit.** `feat(web): the setup page lists each read slot by kind, and the homes the lead picks`

---

## Task 34: The connect task shows the tools of its kind, and the ways of the one picked

**Files:**
- Create: `apps/web/src/components/tasks/connect-panel.tsx`
- Create: `apps/web/src/components/tasks/connect-panel.test.tsx`
- Modify: `apps/web/src/components/tasks/task-page.tsx` (draw the panel in `TaskPageContent`, line 97)
- Modify: `apps/web/src/components/tasks/task-requests.tsx:26` and `interaction-card.tsx:42` (`hideAccept`)
- Modify: `apps/web/src/messages/en.json` (`task` namespace)

§4.3 and §7: the connect task shows the tools of the kind. Picking one shows its ways, best first. The "I connected
it" button stays only beside the browser way. A connector way closes the task when the server reads the tool as
connected (Task 25).

- [ ] **Step 1: Write the failing tests** in `connect-panel.test.tsx`. Mock `GET .../tasks/<id>/connect` with a
  `ConnectTaskView` of web analytics, Google Analytics suggested, Plausible Analytics second.

```tsx
it("lists the tools of the kind, the suggested one first and open", async () => {
  renderPanel();
  expect(await screen.findByRole("radio", { name: "Google Analytics" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Plausible Analytics" })).not.toBeChecked();
  expect(screen.getByText("Through Composio")).toBeInTheDocument();
});

it("stores the pick, and shows the ways of the tool picked", async () => {
  const { calls } = renderPanel();
  await userEvent.click(await screen.findByRole("radio", { name: "Plausible Analytics" }));
  expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ identity: "plausibleanalytics" });
});

it("offers I connected it only beside the browser way", async () => {
  renderPanel();
  const browser = await screen.findByTestId("way-browser");
  expect(within(browser).getByRole("button", { name: "I connected it" })).toBeInTheDocument();
  expect(within(screen.getByTestId("way-aggregator-composio")).queryByRole("button", { name: "I connected it" })).toBeNull();
});

it("saves a pending connect and opens the aggregator setup when Composio is not held", async () => {
  const { calls } = renderPanel();
  await userEvent.click(within(await screen.findByTestId("way-aggregator-composio")).getByRole("button", { name: "Connect" }));
  expect(calls.find((call) => call.path.endsWith("/pending-connects"))?.body).toEqual({ provider: "composio", identity: "googleanalytics", returnPath: "/c/acme/tasks/ACME-3" });
  expect(useRouter().push).toHaveBeenCalledWith(expect.stringMatching(/^\/c\/acme\/connectors\?pending=/));
});
```

  In `task-page.test.tsx`, add one test: a task with `setupSlotKey` draws the panel, and the request's own "I
  connected it" button at the foot of the card is gone (the existing test at line 402 shows where it is).

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `ConnectPanel({ companyId, slug, task })`: reads `useConnectTask`. Draws the kind's label and the slot's purpose,
    a radio group of tools, and the `WaysList` of the picked tool (`view.picked ?? view.suggested ?? tools[0]`).
    `onConnect(way)`:
    - `aggregator` with `held` true: `POST .../connectors/{identity}/connect` with `{ provider }`. Follow
      `authorizationUrl` with `window.open(url, "_blank", "noopener,noreferrer")`.
    - `aggregator` with `held` false: create the pending connect with `returnPath` `/c/{slug}/tasks/{identifier}`,
      then `router.push(\`/c/${slug}/connectors?pending=${id}\`)`.
    - `direct`: open the connector's own dialog on the browse section, as `requested-connections.tsx` links to it.
    - `browser`: draw the "I connected it" button. It accepts the task's pending setup request, with the mutation
      `InteractionCard` uses for its accept button.
  - `InteractionCard` takes `hideAccept?: boolean`. With it, the accept button at line 299 is not drawn. The decline
    button stays. `task-requests.tsx` passes `hideAccept={task.setupSlotKey !== null}`. Read how `task-requests.tsx`
    gets the task and pass it down.
  - In `TaskPageContent`, draw `ConnectPanel` above the requests when `task.setupSlotKey !== null`.
  - `en.json` `task.connect`: `heading` ("Pick the tool"), `waysHeading` ("Ways to connect {tool}"),
    `connectedIt` ("I connected it").

- [ ] **Step 4: Run** the tasks tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the connect task lists the tools of its kind and the ways to connect each one`

---

## Task 35: The connection page sets who can use each tool

**Files:**
- Create: `apps/web/src/components/connectors/connection-scope.tsx`
- Create: `apps/web/src/components/connectors/connection-scope.test.tsx`
- Modify: `apps/web/src/components/connectors/connection-detail.tsx` (draw it beside `ConnectionGrants`)
- Modify: `apps/web/src/lib/api/tool-access.ts` (`useToolScopes`, `usePutToolScope`)
- Modify: `apps/web/src/messages/en.json` (`connectors` namespace)

The scope is per tool (§5.3). A direct connection lists one tool. A Composio or Arcade connection lists each tool
it holds, each with its own checkbox.

- [ ] **Step 1: Write the failing tests.** Mock `GET .../tool-connections/<id>/scopes`.

```tsx
it("checks Available to every agent in the organization by default for each tool, and lists no teams", async () => {
  renderScope([{ identity: "gmail", name: "Gmail", scope: "organization", teamIds: [] }, { identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] }]);
  for (const name of ["Gmail", "Google Analytics"]) {
    const row = await screen.findByTestId(`tool-scope-${name}`);
    expect(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" })).toBeChecked();
  }
  expect(screen.queryByRole("checkbox", { name: "Marketing team" })).toBeNull();
});

it("lists the teams for one tool when the person unchecks it, and sends that tool's teams", async () => {
  const { calls } = renderScope([{ identity: "googleanalytics", name: "Google Analytics", scope: "organization", teamIds: [] }]);
  const row = await screen.findByTestId("tool-scope-Google Analytics");
  await userEvent.click(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" }));
  await userEvent.click(within(row).getByRole("checkbox", { name: "Marketing team" }));
  await userEvent.click(within(row).getByRole("button", { name: "Save" }));
  expect(calls.find((call) => call.method === "PUT")).toMatchObject({ path: expect.stringContaining("/scopes/googleanalytics"), body: { scope: "teams", teamIds: [MARKETING_ID] } });
});

it("waits for one team before it saves a scope of teams", async () => {
  renderScope([{ identity: "notion", name: "Notion", scope: "organization", teamIds: [] }]);
  const row = await screen.findByTestId("tool-scope-Notion");
  await userEvent.click(within(row).getByRole("checkbox", { name: "Available to every agent in the organization" }));
  expect(within(row).getByRole("button", { name: "Save" })).toBeDisabled();
});
```

  `renderScope` renders `ConnectionScope` for one connection and mocks the scopes route and the teams route that
  `useTeams` reads.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.** `ConnectionScope({ companyId, connectionId })` reads `useToolScopes` and draws one
  row per tool (`data-testid="tool-scope-<name>"`): the tool's name, the checkbox, the team checkboxes while it is
  off, and a Save button that sends `PUT .../tool-connections/{id}/scopes/{identity}`. A connection with one tool
  shows no tool name above its row. Copy into `en.json`: `connectors.scope.everyAgent` ("Available to every agent
  in the organization"), `connectors.scope.teamsHint` ("Only the agents of these teams can use it."),
  `connectors.scope.save` ("Save"), `connectors.scope.saved` ("Saved. {name} is available to {count, plural, one {1
  team} other {# teams}}.").

- [ ] **Step 4: Run** the connectors tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the connection page says who can use each tool`

---

## Task 36: The agent page turns one tool off for that agent

**Files:**
- Create: `apps/web/src/components/agents/agent-connections.tsx`
- Modify: `apps/web/src/components/agents/tools-tab.tsx:23-38` (draw it above the tool list)
- Modify: `apps/web/src/lib/api/tool-access.ts` (`useAgentToolSwitches`, `usePutAgentToolSwitch`)
- Modify: `apps/web/src/messages/en.json` (`tools` namespace)
- Test: `apps/web/src/components/agents/tools-tab.test.tsx`

§5.2: the agent's page lists the tools it can reach, by connection, each with a switch, on by default. The switch
turns that agent off for that tool and does not change the tool's scope.

- [ ] **Step 1: Write the failing tests** in `tools-tab.test.tsx`. Mock `GET .../agents/<id>/tool-switches`.

```tsx
const GMAIL = { connectionId: C1, connectionName: "Composio", identity: "gmail", name: "Gmail", on: true };
const ANALYTICS = { connectionId: C1, connectionName: "Composio", identity: "googleanalytics", name: "Google Analytics", on: true };

it("lists each tool the agent can reach under its connection, with a switch on by default", async () => {
  render({ switches: [GMAIL, ANALYTICS] });
  expect(await screen.findByText("Composio")).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: "Gmail" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "Google Analytics" })).toBeChecked();
});

it("turns one tool off for this agent only", async () => {
  const { calls } = render({ switches: [GMAIL, ANALYTICS] });
  await userEvent.click(await screen.findByRole("switch", { name: "Google Analytics" }));
  expect(calls.find((call) => call.method === "PUT")).toMatchObject({ path: expect.stringContaining(`/tool-switches/${C1}/googleanalytics`), body: { on: false } });
});
```

  Keep the existing tests of the file. The switches draw even when the agent has no tool on its list, because a
  tool switched off is not on the list.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.** `AgentConnections({ companyId, agentId })`: a `SectionLabel` "Connectors", one group
  per connection with its name, and one row per tool with its name and a `Switch` (`aria-label` the tool's name).
  The switch invalidates the agent's tool list query, so the list below it updates. Copy: `tools.connectorsHeading`
  ("Connectors"), `tools.connectorsHint` ("Turn one off and this agent stops using it. Other agents keep it.").

- [ ] **Step 4: Run** the agents tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the agent page turns a tool off for that agent`

---

## Task 37: The Connectors page resumes a pending connect

**Files:**
- Modify: `apps/web/src/components/connectors/connectors-page.tsx:37-48` (read `?pending=`)
- Modify: `apps/web/src/components/connectors/aggregator-accounts.tsx` (`AggregatorAccounts`, `ConnectDialog`
  at line 136, the submit at line 188, the OAuth start at line 225)
- Modify: `apps/web/src/messages/en.json` (`connectors.accounts`)
- Test: `apps/web/src/components/connectors/aggregator-accounts.test.tsx`

- [ ] **Step 1: Write the failing tests.**

```tsx
it("opens the provider's dialog for a pending connect, and names the tool it returns to", async () => {
  renderAccounts({ pending: { id: P1, provider: "composio", identity: "googleanalytics", returnPath: "/c/acme/tasks/ACME-3", status: "not_connected" } });
  expect(await screen.findByRole("dialog")).toHaveTextContent("Then Google Analytics connects.");
});

it("on the key way, saves the key, then finishes the pending connect in the same tab and returns to the task", async () => {
  const { calls } = renderAccounts({ pending: PENDING, finish: { status: "connected", authorizationUrl: null } });
  await userEvent.type(await screen.findByLabelText(/API key/), "key");
  await userEvent.click(screen.getByRole("button", { name: /Connect/ }));
  await waitFor(() => expect(calls.some((call) => call.path.endsWith(`/pending-connects/${P1}/finish`))).toBe(true));
  expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks/ACME-3");
});

it("on the sign-in way, sends the pending id with the start, and returns when the pending connect reads connected", async () => {
  // Arcade, supportsOAuth true. Click sign in. The start body carries { pendingId: P1 }.
  // The next poll of GET /pending-connects/P1 answers status connected. The router goes to the return path.
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.**
  - `ConnectorsPage` reads `pending` from the search params and passes it to `AggregatorAccounts`.
  - `AggregatorAccounts` reads `usePendingConnect(companyId, pending, { poll: true })` every 3 s while the row
    exists. It opens the dialog of the row's provider. When the row reads `connected`, it calls
    `router.push(row.returnPath)`. A 404 (the row expired or finished) stops the poll and shows nothing.
  - `ConnectDialog` takes `pending`. Its description adds `t("thenTool", { tool })` ("Then {tool} connects."). On
    the key way, `onSuccess` of the save calls `finish`. Its answer: follow `authorizationUrl` with
    `window.location.assign(url)`, or `router.push(returnPath)` when connected. On the sign-in way, the start
    mutation sends `{ provider, url, pendingId }`.

- [ ] **Step 4: Run** the connectors tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the aggregator setup resumes the connect that sent the person there`

---

## Task 38: The Connectors page lists what the agents asked for, with the ways

**Files:**
- Create: `apps/web/src/components/connectors/access-requests-list.tsx`
- Create: `apps/web/src/components/connectors/access-requests-list.test.tsx`
- Modify: `apps/web/src/components/connectors/connectors-page.tsx:66-69` (after `RequestedConnections`)
- Modify: `apps/web/src/lib/api/access-requests.ts` (`useUseSavedLogin`)
- Modify: `apps/web/src/messages/en.json` (`connectors.asked`)

No screen renders an agent's access request today (see the facts at the top). This task draws the pending ones
under "What your teams asked for", with the ways from §4 and the saved login question from §4.3.

- [ ] **Step 1: Write the failing tests.**

```tsx
it("lists a pending request with the ways of the tool the agent named", async () => {
  renderList([request({ account: "Google Analytics", identity: "googleanalytics", ways: { identity: "googleanalytics", name: "Google Analytics", logo: null, connected: false, ways: [{ kind: "aggregator", provider: "composio", held: true }] } })]);
  expect(await screen.findByText("Google Analytics")).toBeInTheDocument();
  expect(screen.getByText("Through Composio")).toBeInTheDocument();
});

it("asks once whether the same sign-in covers the new site, and adds it on yes", async () => {
  const { calls } = renderList([request({ account: "Google Calendar", sameLogin: { identityId: L1, name: "Google" } })]);
  expect(await screen.findByText("Use your Google sign-in for Google Calendar too?")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Yes" }));
  expect(calls.find((call) => call.path.endsWith("/use-saved-login"))?.body).toEqual({ identityId: L1 });
});

it("declines the request on no", async () => {
  const { calls } = renderList([request({ account: "Google Calendar", sameLogin: { identityId: L1, name: "Google" } })]);
  await userEvent.click(await screen.findByRole("button", { name: "No" }));
  expect(calls.find((call) => call.path.endsWith("/decide"))?.body).toMatchObject({ status: "declined" });
});

it("draws a request with no tool and no kind as today: the account and the purpose", async () => {
  renderList([request({ account: "YouTube Studio", ways: null, sameLogin: null })]);
  expect(await screen.findByText("YouTube Studio")).toBeInTheDocument();
});
```

  The `request()` builder extends the access request fixture in `apps/web/src/test/fixtures.ts`. Give that fixture
  `identity: null, kind: null, ways: null, sameLogin: null`.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Write the code.** `AccessRequestsList({ companyId, slug })` reads `useAccessRequests`, keeps the
  pending items, and draws for each: the account, the purpose, and then one of:
  - the question `t("sameLogin", { login, account })` with Yes and No, when `sameLogin` is set;
  - one `WaysList` for a `ToolWays`, or a tool list for a `KindTools`, when `ways` is set;
  - the existing door when neither is set: a link to the browse section filtered to the account.
  Copy: `connectors.asked.title` ("What your agents asked for"), `connectors.asked.sameLogin` ("Use your {login}
  sign-in for {account} too?"), `connectors.asked.yes` ("Yes"), `connectors.asked.no` ("No").

- [ ] **Step 4: Run** the connectors tests, `pnpm typecheck` and `pnpm lint:words`. Expected: PASS, exit 0.

- [ ] **Step 5: Commit.** `feat(web): the Connectors page lists what the agents asked for, with the ways to connect`

---

## Task 39: Check it end to end

- [ ] **Step 1: Run every suite.**
  - `pnpm typecheck` (read the exit code)
  - `pnpm lint:words`
  - `pnpm --filter @hindsight-os/shared test`
  - `pnpm --filter @hindsight-os/skills-catalog test`
  - `pnpm --filter @hindsight-os/agent-mcp test`
  - `pnpm --filter @hindsight-os/db test`
  - `pnpm --filter @hindsight-os/server test`
  - `cd apps/web && pnpm jest`

  Write down the counts of each.
- [ ] **Step 2: Apply the migrations** to the dev database, if Tasks 21, 22 and 31 did not. Read back:
  - one existing connect task: `setup_slot_key` is set;
  - one existing plan: its current revision ends with "## Where the work is delivered" and its author is the system;
  - `connector_scopes` is empty: every tool reads the scope `organization`.
- [ ] **Step 3: Check in Chrome** at `http://localhost:3200`, on a new local organization. Do not change an existing
  organization.
  1. Open "Publish long-form content". The setup page lists "Web analytics" with Google Analytics and the Composio
     mark, and says the lead picks 2 homes in the plan. Start it.
  2. Open the task "Connect web analytics". Pick Google Analytics. The ways read Composio first, then the browser.
  3. Click Connect on Composio. The Connectors page opens the Composio dialog and names Google Analytics. Save a key.
     The page returns to the task.
  4. On the connection page of the Composio connection, uncheck "Available to every agent in the organization" for
     Google Analytics only, and pick another team. Check that an agent of this team cannot call a Google Analytics
     slug, and can still call a Gmail slug. On an agent's page, turn one tool off, and check that its call is
     denied.
  5. Act as the person. Answer every setup request, accept the plan, and answer every access request the lead files
     for its homes. Leave nothing waiting on the person.
  6. Take a screenshot of the connect task and of the plan's seventh section.
- [ ] **Step 4: Say what was not done.** List each spec point the run did not reach, with the reason.
