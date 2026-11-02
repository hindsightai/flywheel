# Connector kinds, ways to connect, and where the work is delivered

Date: 2026-11-02. A design. The person approved it in conversation on 2026-11-02.

## 1. The problem

Open `/c/new-company-2/tasks/NEWCOM-3`. The task reads "Connect Google Analytics". It offers one way to connect: sign
in at analytics.google.com in the browser the product opens. The catalogue lists Google Analytics through Composio
(`toolkits.composio = "google_analytics"`). The task does not say so.

Four faults cause this:

1. A catalog slot names one product. `SolutionConnectionOption` holds `provider`, `label` and `signInUrl`. The
   setup task is written from `signInUrl` alone, so every connect task says "sign in, in the browser".
2. A slot cannot offer the other tools that do the same job. "Web analytics" could be Google Analytics, PostHog,
   Amplitude or Plausible.
3. Some slots say where the work is delivered, and they hard-code a product. `watch-competitors.ts` names Slack for
   "Where sellers read" and Notion for "Card store". `look-for-investment-opportunities.ts` names Notion for memos.
   The lead cannot choose Confluence when the organization uses Confluence.
4. The lead cannot see the organization's connections. No agent tool lists them.

## 2. What we build

1. **Connector kinds.** A curated list of kinds, such as Web analytics and Docs and wiki. Each kind lists its tools.
   A catalog slot names a kind.
2. **Ways to connect.** The server lists, for one tool in one organization, every way to connect it, best first.
3. **Delivery homes.** A catalog entry stops naming where the work goes. The lead picks the tool in its plan from
   the organization's connections.
4. **Who can use a connector.** The organization, a team, or one agent.
5. **Composio and Arcade tools everywhere.** They show whether the organization holds the aggregator or not. To
   configure one without the aggregator, the person sets up the aggregator first and then returns to that tool.

## 3. Connector kinds

### 3.1 The list

`packages/shared/src/connectors/kinds.ts` holds the kinds. Each kind has a key, a label, one sentence on the job,
and its tools by catalogue identity. The first list:

| Key | Label |
| --- | --- |
| `web-analytics` | Web analytics |
| `product-analytics` | Product analytics |
| `search-performance` | Search performance |
| `website` | Website and CMS |
| `docs-and-wiki` | Docs and wiki |
| `file-storage` | File storage |
| `team-chat` | Team chat |
| `email` | Email |
| `email-marketing` | Email marketing |
| `calendar` | Calendar |
| `scheduling` | Scheduling |
| `crm` | CRM |
| `help-desk` | Help desk |
| `accounting` | Accounting |
| `bank` | Bank |
| `payments` | Payments |
| `code` | Code |
| `issue-tracking` | Issue tracking |
| `social-networks` | Social networks |
| `video-hosting` | Video hosting |
| `applicant-tracking` | Applicant tracking |
| `market-data` | Market data |
| `ai-assistants` | AI assistants |

A kind lists its tools by catalogue `identity` (for example `googleanalytics`), not by `slug`
(`google-analytics`). A tool can be in two kinds. A tool in no kind is in "Other". We assign the tools that matter,
a few hundred. We do not assign all 1,622.

Kinds do not replace the catalogue's `categories` (8 broad values). The connector browse filter keeps reading
`categories`. Kinds serve the setup task, the agent tool and the plan.

Some slots need a tool that the catalogue does not have: ChatGPT and Google Search Console. ChatGPT is a new
identity, `chatgpt`, with the sign-in page `https://chatgpt.com`. It is the assistant a person asks. The existing
`openai` entry is the API, and it stays apart. Each gets a definition
in `packages/shared/src/connectors/builtin.json`, so it has an identity. `scripts/ingest-connectors.mjs` then
writes it into `catalogue.json` as it writes every built-in tool.

A test fails when a kind names an identity that is not in `catalogue.json`.

### 3.2 A slot names a kind

`SolutionConnection` changes:

- `kind`: the key of a connector kind. Required.
- `suggested`: an identity in that kind, or null. The setup task lists it first unless another tool of the kind is
  already connected.
- `options` is removed. The server derives the tools from the kind.
- `signInUrl` moves from the slot to the tool. It is written in `builtin.json` and carried into `catalogue.json` by
  `ingest-connectors.mjs`, beside `docsUrl`. The value is the page where the person signs in, which can be an
  account page: YouTube keeps `https://accounts.google.com`.
- A slot that today names a job with no product (`cms`, `crm`, `bank`, `accounting`, `market-data`,
  `applicant-tracking`, `social-network`, `video-host`, `docs-site`) gets the matching kind and no suggestion.

The setup task "Connect Google Analytics" becomes "Connect web analytics". It lists the tools of the kind in this
order: connected tools, then the suggested tool, then the rest by name.

**The task carries its slot.** Today the screen finds a connect task by its title (`connectionStates` in
`apps/web/src/lib/team-work.ts:262`, through `connectionWorkTitle`). A new title would lose every existing task.
So a connect task gets a slot key: a new nullable column `tasks.setup_slot_key`. `connectionStates` matches on it.
The migration fills it for existing connect tasks from a fixed map of today's titles to slot keys, one map per
entry. A task the map does not match keeps no key and shows as not connected, as a missing task does today.

**The tool the person picked.** When the person connects a tool of the kind, the task stores its identity in a new
nullable column `tasks.setup_tool_identity`. Until then the slot's tool is the suggested one.

**What replaces each reader of `options`:**

| Reader | Today | After |
| --- | --- | --- |
| `chosenTool` (`apps/server/src/services/solutions.ts:145`) | the option the `picks` map names, else the only option | removed, with the unused `picks` argument |
| `instructionFor` (:158) | "Sign in to the tool" from `options[0]` | a sentence from the kind and the suggested tool |
| `originOfSlot` (:166) | the origin of `options[0].signInUrl` | the origin of the suggested tool's `signInUrl`, or null |
| the task description (:424) | `Sign in at <signInUrl>` | the purpose and the kind. The ways show on the task, from §4 |
| `connectionWorkTitle` | "Connect <tool>" or "Pick <label>" | "Connect <kind label>" |
| `requested-connections.tsx:40,55` | `slot.options[0]` | the picked tool, else the suggested tool, else the kind label |
| `platformOf` (`team-work.ts:283`) | the label of the first slot | the picked tool's name of the first read slot |

A measure keeps its `from`. When the person connects a different tool, the measure reads from that tool. The
measure's `source` does not change. The agent decides how it reads the number.

### 3.3 Read slots and delivery homes

A catalog entry has two kinds of slot:

- **A read slot** feeds a measure or the work: Google Analytics, Search Console, Calendly, Intercom. It stays at
  setup, as a connection with a kind.
- **A delivery home** is where the team puts its work for people to read: the card store, the channel sellers
  read, the memo store. It moves to a new field, `deliveries`, with a key, a kind, a label and a purpose. A
  delivery has no product and makes no setup task.

The audit in §8 says which slot of each entry is which.

## 4. Ways to connect

### 4.1 The function

`waysToConnect(companyId, identity)` in `apps/server/src/services/ways-to-connect.ts` returns a list, best first:

1. `connected`: the organization already has this tool, by any way.
2. `aggregator`: Composio or Arcade lists the tool. Each entry says whether the organization holds that
   aggregator.
3. `direct`: the catalogue has a built-in method (OAuth or API key).
4. `browser`: a sign-in page, from the tool's `signInUrl`.

The function ranks the ways. It does not hide one. A way through an aggregator the organization does not hold is
still listed.

The setup task, the connector page and the access-request inbox all read this one function.

### 4.2 Configuring a tool through an aggregator the organization does not hold

1. The person clicks Connect on "Google Analytics, through Composio".
2. The server saves a pending connect: organization, aggregator, identity, and the page to return to.
3. The page opens the Composio setup from Settings, with the same API key or OAuth choice it has today.
4. Composio connects:
   - On the OAuth way, the callback reads the pending connect. It starts the Google Analytics connect at once and
     sends the browser to the authorization link Composio returns. When the tool connects, the browser returns to
     the saved page.
   - On the API key way, the Settings dialog saves the key, then starts the pending connect in the same tab.
5. The pending connect is deleted when it finishes, fails, or is 1 hour old.

**How a pending connect is found.**

1. The click saves a row in a new table, `pending_connects`: id, organization, aggregator, identity, return path,
   the person who clicked, the time, and an empty `oauth_state`.
2. The page opens Settings with the row's id in the URL (`?pending=<id>`).
3. On the OAuth way, Settings starts the aggregator sign-in with that id. The server mints the state there
   (`newOAuthState()` in `apps/server/src/services/aggregators.ts:323`) and writes it to the row's `oauth_state`.
4. The callback finds the row by `oauth_state`.
5. On the API key way there is no callback. Settings saves the key, then finishes the row by its id.

A row belongs to one organization. The server refuses a row of another organization.

The callback page stays a page with no link back when there is no pending connect. With one, it redirects only to
a link the aggregator returned, checked as `connector-connect.ts` checks links today.

### 4.3 Browser sign-ins

A saved login covers the sites the person signed in to and nothing more. The product does not infer that a Google
sign-in covers Calendar.

`request_access` gets two optional fields: `identity` (a catalogue identity) and `kind`. With either one, the
access request lists the ways from §4. Without them it works as today. Its description stops naming products: it
now names YouTube Studio and Stripe.

An agent that needs another site of the same account calls `request_access` with that site. The person sees one
question: "Use your Google sign-in for Google Calendar too?" Yes adds the site to the saved login. No declines the
request.

A browser sign-in closes when the saved-login check passes. The "I connected it" button stays only on this way.
A connector way closes when the server reads the connection as connected.

## 5. Who can use a connector

### 5.1 The setting

Each tool of each connection has one of these scopes. A tool through an aggregator has its own:

- **The organization**: every agent can use it. This is the default.
- **Teams**: the agents of the teams the person picks.

The connection's page shows, for each tool it holds, a checkbox, "Available to every agent in the organization", on
by default. With it off, the page lists the teams with a checkbox each.

### 5.2 One agent

Each agent's page lists the tools it can reach, by connection. Each has a switch, on by default. The switch turns
that agent off for that tool without changing the tool's scope.

### 5.3 How it is stored

Connection grants (`connection_grants`) are stored but no access decision reads them
(`apps/server/src/services/tool-gateways.ts:44-47`). `decideToolAccess` reads the tool entry, the agent, policies
and profiles. So this design does not use grants, and it does not change `decideToolAccess`.

The scope is per tool, also for a tool through an aggregator. Every Composio tool runs under the one Composio
connection, so a scope on the connection alone cannot set one tool apart. So every row names a connection and a
catalogue identity:

- `connector_scopes`: connection, identity, and the scope, `organization` or `teams`. No row means `organization`.
- `connector_scope_teams`: connection, identity and team. Read only when the scope is `teams`.
- `connector_agent_off`: connection, identity and agent. One row turns that agent off for that tool.

The identity of a tool:

- A direct connection: the identity of the connection's own application (`connectorIdentity(application key)`).
- An Arcade tool: Arcade names a tool `<Toolkit>_<Action>` or `<Toolkit>.<Action>`. The prefix maps to the
  catalogue identity whose `toolkits.arcade` names that toolkit.
- A Composio tool: Composio exposes fixed meta-tools, not a tool per service. The identity comes from the call.
  The tool slugs that the call's arguments name map to the catalogue identity whose `toolkits.composio` is the
  longest prefix of the slug.

An agent belongs to one team (`agents.team_id`). One function, `connectorReach(db, companyId, agentId)`, answers
whether an agent can reach one connection and identity. Three places read it:

- **The call.** `snapshotFor` in `apps/server/src/services/tool-policies.ts:137` reads it for a direct or Arcade
  tool. When the tool is not reachable, `decide` denies with a new reason, `connection_out_of_scope`. The reason
  joins `TOOL_DECISION_REASONS` (`packages/shared/src/domain/tool-policy.ts:13`). `decide` returns the denial before
  it calls `decideToolAccess`. A call by name (`tool-invocations.ts:333` then `:358`) and the "what would happen"
  page both go through `decide`, so both see the denial.
- **The Composio call.** In `tool-invocations.ts`, after the decision and before the call runs, a call of a
  Composio meta-tool reads the tool slugs in its arguments. It denies with `connection_out_of_scope` when the agent
  cannot reach the identity of one of them. The argument shape of Composio's execute meta-tool is not in the
  repository. The parser reads any field named `tool_slug`, `toolSlug` or `slug`, at any depth. It is untested
  against live Composio.
- **The list.** The agent's tool list (`tool-invocations.ts:285`) and the person's view of an agent's tools
  (`effectiveTools`, `tool-profiles.ts:334`) drop each direct or Arcade tool the agent cannot reach. The Composio
  meta-tools stay on both lists, because one meta-tool serves every Composio tool.

The agent can reach a tool when:

- its scope is `organization`, or its team is in `connector_scope_teams` for that tool, and
- no row in `connector_agent_off` names it for that tool.

An agent with no team reaches only tools with scope `organization`.

A test covers each case: organization on, team on, team off, agent off, and an agent with no team. Each case is
tested on the call through `decide`, on the list, and on a Composio call whose slug names the tool.

## 6. The lead picks where the work is delivered

### 6.1 The tool `list_connections`

A new agent tool in `packages/agent-mcp/src/catalog.ts`. It returns:

- the connections the calling agent can reach, each with its tool, its kinds and its way, and
- with a `kind` argument: every tool of that kind, and for each one whether it is connected, and the ways the
  organization could connect it.

It ranks nothing. The agent picks.

### 6.2 The plan

`PLAN_HEADINGS` gets a seventh heading: "Where the work is delivered". The plan task names it.

`assertPlanWrite` (`apps/server/src/services/plans.ts:49`) rejects a plan without every heading. A plan saved before
this change has six. So the migration that adds the heading also adds "## Where the work is delivered", with an
empty body, to the end of every saved plan that lacks it. It writes a new revision with the system as the author
and the reason "Added the heading Where the work is delivered.". The lead's next write then passes. A plan the
person has not accepted yet keeps that state. Every place that says "six" changes to "seven": `draftPlan`
(`solutions.ts:993`, which writes the new heading empty), `runtime/prompt.ts:537`, `plans.ts:28-30`,
`routes/plans.ts:38`, `agent-me.ts:169` and `writing-a-plan/SKILL.md:15`.

`writing-a-plan` gets a method for that section:

1. Name each work product, and who reads it.
2. Find where those people already read. Call `list_connections` with the kind of each delivery of the entry.
3. Prefer a tool the organization already connects.
4. Name one home for each product and give the reason.
5. If nothing fits, name a tool and say what connecting it needs.

The skill names no product and no domain.

### 6.3 After the person accepts the plan

The lead calls `request_access` for each home that is not connected. The request lists the ways from §4. When the
home connects, the lead files the first task that delivers there.

## 7. The setup screens

The setup page is `apps/web/src/components/catalog/solution-detail.tsx`. Today it shows a count of connections
(line 89, from `tally.connections`).

- The count counts read slots only. A second line says how many delivery homes the lead picks.
- The setup page lists each read slot by kind, with the tools of the kind and each tool's ways. A tool through
  Composio shows its Composio mark, whether the organization holds Composio or not.
- The setup page lists each delivery as "The lead picks this in the plan", with the kind.
- The connect task shows the tools of the kind. Picking one shows its ways, best first.

## 8. The audit of the 18 entries

Each slot in `packages/shared/src/solutions/*.ts` gets a kind, and a delivery moves to `deliveries`. The plan does
this in one task per entry. The rule:

- A slot whose purpose reads, counts or watches is a read slot.
- A slot whose purpose publishes, holds or sends work for people to read is a delivery.
- A slot that does both, such as Mailchimp ("Send the issue to the list and read the open rate"), is a read slot.
  The team cannot measure without it.

## 9. Tests

- `kinds.ts`: every identity is in the catalogue. Every slot and delivery of every entry names a kind that exists.
- `waysToConnect`: connected; aggregator held; aggregator not held; direct only; browser only; ranked order.
- The pending connect: OAuth way resumes and redirects; API key way resumes; an expired one is deleted; the
  callback with no pending connect stays a page with no link.
- Access: organization on, team on, team off, agent off, an agent with no team. Each through `decide`, the list,
  and a Composio call.
- The slot key: a new connect task stores it; the migration fills it from today's titles; `connectionStates`
  matches on it.
- `request_access` with an identity lists the ways. Without one it works as today.
- The migration adds the heading to a saved six-heading plan, once. A second run changes nothing. `draftPlan` writes
  seven.
- `list_connections`: what an agent in a team can reach; a kind lists tools that are not connected.
- The plan task names "Where the work is delivered".
- No entry's delivery names a product.
- Web: the setup page lists a kind's tools and the Composio mark without Composio connected. The connection page's
  checkbox. The agent page's switch.

## 10. Not in this design

- Connecting Composio or Arcade stays in Settings. The setup page links to it.
- Kinds for all 1,622 tools. Only the curated tools get a kind.
- Inferring which sites a sign-in covers.
- The migration of existing organizations' setup tasks. Existing tasks keep their text. New installs use kinds.
