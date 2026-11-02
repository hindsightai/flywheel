# Functional teams, and one entry per business function: the design

Date: 2026-11-02. The person approved this design in chat on 2026-11-02.

## 1. Why

Each catalog entry now makes one business function. The entry also made its own team, named after the function.
So a person who installs four marketing entries gets four teams, and no team says "marketing". The strategy that
connects the four is not visible.

The first catalog mock of 2026-10-28 (`specs/mocks/catalog.html`) drew one entry, "Grow organic traffic", with
four strategies. The code never built them. Those four strategies are the business functions this design turns
into entries.

## 2. The catalog

"Grow organic traffic" leaves the catalog. Four entries replace it.

| Key | Card title | Function name | Category | What it makes |
| --- | --- | --- | --- | --- |
| `automate-seo-strategy` | Automate SEO strategy | SEO content | marketing | Search articles, from the keyword gap to the publish. |
| `get-recommended-in-ai-tools` | Get recommended in AI tools | AI optimization | marketing | Source pages written to win tracked buyer questions. The lead reads the citations in each AI tool as numbers. |
| `publish-long-form-content` | Publish long-form content | Content marketing | marketing | Long-form pieces, each an article or an explainer video, built from the SEO research. |
| `distribute-content-on-social` | Distribute content on social | Social distribution | marketing | A channel version of each published asset, scheduled and posted. |

- `automate-seo-strategy` takes the roles, steps, rules, numbers, plan and skills of `grow-organic-traffic`. Only
  its key, title and function name change.
- The three other entries are new. Each one declares what every entry declares today: identity, the tracked and
  produced types, the preset, the steps, the promise, the numbers, the rules, the roles, the skills, the setup
  questions, the connections, the plan and the memory. The checks in `the-twelve.test.ts` apply to them.
- "Distribute content on social" posts only versions of work the organization already published. "Run social
  media" plans its own calendar and answers replies. The two entries stay separate.
- The other fourteen entries do not change.
- A migration sets `solution_key = 'automate-seo-strategy'` on every function with `grow-organic-traffic`. The
  catalog page and the setup page compare the stored key with the entry's key, so an alias in `findSolution`
  would not show the old function as running.
- The entry's own skills move from `packages/skills-catalog/solutions/grow-organic-traffic/` to
  `packages/skills-catalog/solutions/automate-seo-strategy/`. The new entries ship their own skill folders only
  when they declare a skill that teaches a trade.

### 2.1 Every entry, its function and its team

The whole catalog after this change, in the order the catalog screen shows it. "Function name" is the name of
the business function the install makes. "Default team" is the name of the new team, or the existing team the
setup page selects.

| Entry (card title) | Key | Function name | Default team |
| --- | --- | --- | --- |
| Run a YouTube channel | `run-a-youtube-channel` | YouTube channel | Marketing team |
| Automate SEO strategy | `automate-seo-strategy` | SEO content | Marketing team |
| Get recommended in AI tools | `get-recommended-in-ai-tools` | AI optimization | Marketing team |
| Publish long-form content | `publish-long-form-content` | Content marketing | Marketing team |
| Distribute content on social | `distribute-content-on-social` | Social distribution | Marketing team |
| Run social media | `run-social-media` | Social media | Marketing team |
| Write and send the newsletter | `write-and-send-the-newsletter` | Newsletter | Marketing team |
| Turn visitors into customers | `turn-visitors-into-customers` | Website conversion | Sales team |
| Book qualified meetings | `book-qualified-meetings` | Outbound sales | Sales team |
| Watch competitors and keep battlecards current | `watch-competitors` | Battlecards | Sales team |
| Answer support tickets | `answer-support-tickets` | Customer support | Support team |
| Keep documentation up to date | `keep-documentation-up-to-date` | Documentation | Support team |
| Process vendor invoices | `process-vendor-invoices` | Accounts payable | Finance team |
| Send invoices and collect payment | `order-to-cash` | Accounts receivable | Finance team |
| Screen and schedule job applicants | `screen-and-schedule-job-applicants` | Recruiting | People team |
| Onboard new employees | `onboard-new-employees` | Employee onboarding | People team |
| Look for investment opportunities | `look-for-investment-opportunities` | Investment research | Research team |
| Build your own | `start-from-nothing` | New team, then the plan's name | New team, then the plan's name |

- 18 entries: 14 that stay, and 4 that replace "Grow organic traffic".
- The function names of the 14 entries that stay do not change. Each one is the `functionName` the entry declares
  today.
- Seven entries share the Marketing team, three the Sales team, and two each the Support, Finance and People
  teams. A person who installs all seven marketing entries with the defaults gets one Marketing team with seven
  functions and seven leads. The first lead is the team's lead.

## 3. The team

### 3.1 The default name

Each category gives the default name of a new team.

| Category | Default team name |
| --- | --- |
| marketing | Marketing team |
| sales | Sales team |
| support | Support team |
| finance | Finance team |
| people | People team |
| research | Research team |
| any work ("Build your own") | New team |

The names live in `packages/shared`, beside `SolutionCategory`, so the server and the setup page read one list.

### 3.2 The choice on the setup page

The entry's setup page (`solution-detail.tsx`) has a "Team" field above the start button. It has two choices.

- **Add to an existing team.** The person picks one of the organization's teams.
- **New team.** A name field holds the category's default. The person can change it.

The page selects the existing team whose name equals the default, when one exists. Otherwise it selects "New
team". An organization with no teams shows only the name field.

"Build your own" always selects "New team". The person can still pick an existing team.

### 3.3 The install input

`SolutionInstantiate` gets one field:

```
team: { kind: "new", name: string } | { kind: "existing", teamId: uuid } | null
```

Null takes the default: the existing team with the default name, else a new team with that name. For "Build your
own", null always makes a new team. `name` keeps its meaning: the name of the function. Empty takes the entry's
function name.

- A new team takes its slug from its own name: `marketing-team`, then `marketing-team-2`. Today the team slug
  comes from the function slug.
- An existing team that is not in the organization stops the install with a validation error that names the field.
- The function's slug and name do not change. They still come from the function name.
- `SolutionInstantiated.teamSlug` is the slug of the team the install used. Today it is `teamSlugFor(slug)`
  (`solutions.ts:730`), and the setup page goes to that address (`solution-detail.tsx:90`).
- `{{team_name}}` keeps the function's name. The entries write "the {{team_name}} team" 62 times, so the team's
  own name would read "the Marketing team team".

### 3.4 The name when the plan is accepted

`services/plans.ts` renames the team on acceptance only while the team still has the function's name. A
functional team has another name, so it keeps it. "Build your own" starts as "New team" for both, so its team
still takes the plan's name. The rule changes in two ways:

- The rename applies only while the team holds one function. A team with two functions keeps its name.
- The team's name may be the function's name or "New team". A second "Build your own" makes "New team 2" for both,
  and a function the person names on the setup page differs from its team's "New team". Both still rename.

A functional team, such as "Marketing team", never matches. Tests hold each rule.

Existing teams keep their names and slugs.

## 4. Several functions in one team

### 4.1 Each function has a lead, and each agent has a function

Today the code reads `teams.lead_agent_id` as the lead of the team's one function, and it finds an agent's
function through the agent's team. A team with several functions needs both links on the rows.

- `business_functions` gets `lead_agent_id` (nullable, references `agents`, `onDelete: "set null"`, the same as
  `teams.lead_agent_id`).
- `agents` gets `business_function_id` (nullable, references `business_functions`, `onDelete: "set null"`). An
  agent with no function, such as an agent a person hired by hand, keeps today's behaviour through its team.
- A migration fills both. A function's lead is its team's lead. An agent's function is the one function of its
  team. The migration leaves the column null for an agent whose team has two or more functions, and logs it.
- In a new team, the install sets the function's lead and the team's lead to the same agent.
- When an entry joins an existing team, the install hires the entry's lead. That lead reports to the team's lead
  (`reports_to_agent_id`) and leads only the new function. The team's lead does not change.
- Every agent the install or `hire_agent` makes gets the function's id.

### 4.2 The roster

`company-teams.ts:86-92` (`setRosterWithin`) replaces the team's lead and takes every other agent off the team
(`repos/teams.ts:56-60`). The install calls it at `solutions.ts:543`. On an existing team, the install adds its
agents to the roster and keeps the team's lead. A new team keeps today's call.

### 4.3 What reads the function's lead

These read the function's lead in place of the team's lead:

- `services/plans.ts:29-34`: who writes the plan and gets its request.
- `services/plans.ts:62-70`, `assertMayHire`: it checks only the hirer's function. Today it stops every hire in
  the team while any function has no accepted plan, so a second function would stop hiring in the first.
- `services/team-lead.ts`: who may act as the lead of a function.
- `services/setup.ts:253-272`: who gets the plan task when setup is done.
- `repos/function-of-task.ts:251-256`: the lead of a task's function.
- `services/tasks.ts:815` and `:908`: the lead of the task's function or the team's lead may hand work on.
- `services/solutions.ts`, `prepareRoleHire`:
  - The hirer's function is the hirer's `business_function_id`. Only that function's plan suggests roles. Today
    it reads every function in the team.
  - The instance count at `:770` counts agents of that function, not of the team.
  - The harness at `:757` and `:777` comes from the function's lead.
- `runtime/executor.ts:259` and `:416`, and `runtime/prompt.ts:348`: they already find the agent through
  `leadOfPipeline`. The text changes from "You lead the team" to "You lead {function name}".
- `apps/web/src/components/teams/why-nothing-runs.tsx:46`: it reads the lead of each function. The
  `BusinessFunction` API (`packages/shared/src/api/business-functions.ts`) gets `leadAgentId` for this and for the
  function page.

### 4.4 What reads the agent's function

- `repos/function-of-task.ts:204-207`, `scopeOfCall`: a run with no task takes the agent's own function. Today it
  finds no single function in a team with two, so the run shows no plan (`executor.ts:382`), keeps no learned
  memory for a function (`:384`) and gets the rules of both functions.
- `filesTypeOfItsTeam` (`function-of-task.ts:281-284`) and `deliverableTypesOfTeam`: they match role keys inside
  the agent's function. Two functions in one team may use the same role key, such as "writer".

### 4.5 What stays a team-level use

- `repos/function-of-task.ts:260`, `leadsATeam`: it guards the organization's mission (`agent-me.ts:176`,
  `executor.ts:267`). Only the team's lead passes, as today.
- `company-teams.ts`: the team's head on the team page and in the team menu.

### 4.6 What does not change

- The memory bank stays one per organization. Each function keeps its `fn:<slug>` tag.
- The team page already draws one function card per function.
- Waking the parent task (`tasks.ts:271-282`) wakes the parent's assignee, so it works with two leads.

## 5. Tests

- **Shared.** The catalog has the four new keys and not `grow-organic-traffic`. Each new entry passes the
  checks every entry passes. Every category has a default team name. `catalog.test.ts:315,320` reads the moved
  skills folder.
- **Server.**
  - An install with no `team` makes "Marketing team" with the slug `marketing-team`.
  - A second marketing install with no `team` joins that team. Its lead reports to the team's lead. The team's
    lead does not change.
  - An install with `{ kind: "new", name: "Growth" }` makes a team called Growth.
  - An install with a team from another organization fails, and writes nothing.
  - The migration fills both new columns, and moves `grow-organic-traffic` to `automate-seo-strategy`.
  - The install answers with the slug of the team it used.
  - A second "Build your own" with no `team` makes a second team.
  - Accepting a plan in a team with two functions keeps the team's name.
  - Adding a function to a team keeps the team's lead and every agent already on it.
  - The first function can still hire while the second function's plan waits.
  - A run with no task, by the second function's lead, gets only the second function's plan and rules.
  - In a team with two functions, `hire_agent` by the second function's lead hires a role of the second function.
  - Each function's plan goes to its own lead.
  - Accepting a plan in "Marketing team" keeps the team's name.
- **Web.** The setup page selects the existing team with the default name, else "New team" with the default name.
  It sends the choice in `team`.
- **Chrome.** On a local organization, add "Automate SEO strategy", then "Get recommended in AI tools" to the same
  Marketing team. The team page shows two function cards, each with its own lead.

## 6. Not in scope

- Renaming the teams that exist today.
- Changing `specs/mocks/catalog.html`.
- Splitting any entry other than "Grow organic traffic".
- Moving a function from one team to another after the install.
