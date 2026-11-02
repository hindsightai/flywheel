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

A tool can be in two kinds. A tool in no kind is in "Other". We assign the tools that matter, a few hundred. We do
not assign all 1,622.

A test fails when a kind names an identity that is not in `catalogue.json`.

### 3.2 A slot names a kind

`SolutionConnection` changes:

- `kind`: the key of a connector kind. Required.
- `suggested`: an identity in that kind, or null. The setup task lists it first unless another tool of the kind is
  already connected.
- `options` is removed. The server derives the tools from the kind.
- `signInUrl` moves from the slot to the catalogue entry of the tool, as `signInUrl` beside `docsUrl`.

The setup task "Connect Google Analytics" becomes "Connect web analytics". It lists the tools of the kind in this
order: connected tools, then the suggested tool, then the rest by name.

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

The callback page stays a page with no link back when there is no pending connect. With one, it redirects only to
a link the aggregator returned, checked as `connector-connect.ts` checks links today.

### 4.3 Browser sign-ins

A saved login covers the sites the person signed in to and nothing more. The product does not infer that a Google
sign-in covers Calendar.

An agent that needs another site of the same account calls `request_access` with that site. The person sees one
question: "Use your Google sign-in for Google Calendar too?" Yes adds the site to the saved login. No declines the
request.

A browser sign-in closes when the saved-login check passes. The "I connected it" button stays only on this way.
A connector way closes when the server reads the connection as connected.

## 5. Who can use a connector

### 5.1 The setting

Each connection has one of these scopes:

- **The organization**: every agent can use it. This is the default.
- **Teams**: the agents of the teams the person picks.

The connection's page shows a checkbox, "Available to every agent in the organization", on by default. With it
off, the page lists the teams with a checkbox each.

### 5.2 One agent

Each agent's page lists the connectors it can reach. Each has a switch, on by default. The switch turns that agent
off without changing the connection's scope.

### 5.3 How it is stored

The profile and grant layer in `tool-access.ts` already binds to `company`, `agent` and `project`. We add `team`
as a target of `ToolProfileBinding` and as a kind of `ConnectionGrant`. An agent reaches a connection when:

- a grant of its organization, or of a team it belongs to, is active, and
- no agent-level switch turns it off.

`decideToolAccess` gets the agent's team. A test covers each of the four cases: organization on, team on, team
off, and agent off.

## 6. The lead picks where the work is delivered

### 6.1 The tool `list_connections`

A new agent tool in `packages/agent-mcp/src/catalog.ts`. It returns:

- the connections the calling agent can reach, each with its tool, its kinds and its way, and
- with a `kind` argument: every tool of that kind, and for each one whether it is connected, and the ways the
  organization could connect it.

It ranks nothing. The agent picks.

### 6.2 The plan

`PLAN_HEADINGS` gets a seventh heading: "Where the work is delivered". The plan task names it.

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
- Access: organization on, team on, team off, agent off.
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
