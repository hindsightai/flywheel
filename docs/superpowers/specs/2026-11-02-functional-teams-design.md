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
| `get-recommended-in-ai-tools` | Get recommended in AI tools | AI answers | marketing | A tracked set of buyer questions, a monthly citation report, and source pages written to win a question. |
| `publish-long-form-content` | Publish long-form content | Content marketing | marketing | Long-form articles and explainer videos, built from the SEO research. |
| `distribute-content-on-social` | Distribute content on social | Social distribution | marketing | A channel version of each published asset, scheduled and posted. |

- `automate-seo-strategy` takes the roles, steps, rules, numbers, plan and skills of `grow-organic-traffic`. Only
  its key, title and function name change.
- The three other entries are new. Each one declares what every entry declares today: identity, the tracked and
  produced types, the preset, the steps, the promise, the numbers, the rules, the roles, the skills, the setup
  questions, the connections, the plan and the memory. The checks in `the-twelve.test.ts` apply to them.
- "Distribute content on social" posts only versions of work the organization already published. "Run social
  media" plans its own calendar and answers replies. The two entries stay separate.
- The other fourteen entries do not change.
- `findSolution("grow-organic-traffic")` returns `automate-seo-strategy`. A function installed before this change
  keeps its `solution_key`, and its lead can still hire. The catalog list does not show the old key.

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

### 3.3 The install input

`SolutionInstantiate` gets one field:

```
team: { kind: "new", name: string } | { kind: "existing", teamId: uuid } | null
```

Null takes the default: the existing team with the default name, else a new team with that name. `name` keeps its
meaning: the name of the function. Empty takes the entry's function name.

- A new team takes its slug from its own name: `marketing-team`, then `marketing-team-2`. Today the team slug
  comes from the function slug.
- An existing team that is not in the organization stops the install with a validation error that names the field.
- The function's slug and name do not change. They still come from the function name.

### 3.4 The name when the plan is accepted

`services/plans.ts` renames the team on acceptance only while the team still has the function's name. A
functional team has another name, so it keeps it. "Build your own" starts as "New team" for both, so its team
still takes the plan's name. No code change is needed here. A test holds the rule for a functional team.

Existing teams keep their names and slugs.

## 4. Several functions in one team

### 4.1 Each function has a lead

Today the code reads `teams.lead_agent_id` as the lead of the team's one function. A team with several functions
needs one lead for each function.

- `business_functions` gets `lead_agent_id` (nullable, references `agents`).
- A migration fills it from the team's `lead_agent_id` for every function that exists.
- In a new team, the install sets the function's lead and the team's lead to the same agent.
- When an entry joins an existing team, the install hires the entry's lead. That lead reports to the team's lead
  (`reports_to_agent_id`). It leads only the new function. The team's lead does not change. The install adds the
  new agents to the team's roster.

### 4.2 What reads the function's lead

These read the function's lead, not the team's lead:

- `services/plans.ts`: who writes the plan and gets its request.
- `services/team-lead.ts`: who may act as the lead of a function.
- `services/setup.ts`: who gets the plan task when setup is done.
- `repos/function-of-task.ts`: the lead of a task's function, and the function an agent leads.
- `services/tasks.ts`, the two checks at lines 815 and 908: the lead of the task's function may hand work on.
- `services/solutions.ts`, `prepareRoleHire`: the hirer's function is the function the hirer leads. Only that
  function's plan suggests roles. Today it reads every function in the team.
- `apps/web/src/components/teams/why-nothing-runs.tsx`: the lead of each function.

The team's lead keeps its own uses: the head of the team on the team page and in the team menu.

### 4.3 What does not change

- The memory bank stays one per organization. Each function keeps its `fn:<slug>` tag.
- The team page already draws one function card per function.

## 5. Tests

- **Shared.** The catalog has the four new keys and not `grow-organic-traffic`. Each new entry passes the
  checks every entry passes. `findSolution("grow-organic-traffic")` returns `automate-seo-strategy`. Every
  category has a default team name.
- **Server.**
  - An install with no `team` makes "Marketing team" with the slug `marketing-team`.
  - A second marketing install with no `team` joins that team. Its lead reports to the team's lead. The team's
    lead does not change.
  - An install with `{ kind: "new", name: "Growth" }` makes a team called Growth.
  - An install with a team from another organization fails, and writes nothing.
  - The migration fills `lead_agent_id` from the team's lead.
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
