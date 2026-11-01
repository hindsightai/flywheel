# People in the open-source product and in the cloud

Date: 2026-11-01. Section 7 holds the person's answers.

## 1. The goal

Hotsauce is open source first. In open source, a person installs it and uses it with no sign-in, as open-source
Hindsight works today. Later, Hotsauce joins the Hindsight Cloud stack and uses the cloud's organizations, users and
billing. This note says how to keep the open-source product minimal now and leave the places where the cloud plugs in
later.

The person model itself (what an agent learns about a person, and who may read it) is a separate discussion. This note
covers only identity: who is calling, which organization they act in, and who pays.

Sources: open-source Hindsight at `/Users/christopher/repos/hindsight` and Hindsight Cloud at
`/Users/christopher/repos/hindsight-deployment`, both read on 2026-11-01.

## 2. How Hindsight does it

### 2.1 Open source

- **No person, no organization.** A request carries a `RequestContext`: an API key, a tenant id, and flags. Nothing
  stores a user.
- **Slots.** Five environment variables each name one class by import path:
  `HINDSIGHT_API_{TENANT|OPERATION_VALIDATOR|HTTP|MCP|MEMORY_DEFENSE}_EXTENSION=module:Class`
  (`hindsight-api-slim/hindsight_api/extensions/loader.py`). Every other `HINDSIGHT_API_<SLOT>_*` variable becomes
  that class's config. With nothing set, the server runs as one tenant with no check.
- **The tenant slot** answers "who is this and which data may they touch": `authenticate(context) → TenantContext`
  (a Postgres schema), `list_tenants()`, per-tenant config.
- **The validator slot** answers "may they do this, and what did it cost": a `precheck` before the body is read (402
  when credits run out), `validate_*` before each operation, `on_*_complete` after it, with token counts.
- **The HTTP and MCP slots** add routes and tools.
- **The control plane UI** is open with no key set, or behind one shared operator key.

### 2.2 Cloud

- The cloud repository holds open source as a git submodule (`hindsight/hindsight-core`), depends on it as a path
  package, and builds its image `FROM` the open-source image. It sets the five variables to its own classes.
- **Identity:** Zitadel holds the people. The cloud's control database holds organizations, members with roles
  (owner, admin, member), invites, API keys with capabilities, SSO and feature flags. The cloud tenant class maps an API
  key or a JWT to the organization's schema `tenant_<org_id>`.
- **Billing:** Stripe, with prepaid credits. The cloud validator class pre-checks credits, records usage per
  organization and per operation, and debits the balance.
- **UI:** a separate Next.js app with NextAuth, an organization switcher and the team pages.
- **A second product already shares all of this:** the Inference API. Its keys live in the same `api_keys` table and
  must carry the capability `inference:invoke`. It writes its own `operation_type` into `usage_records` and debits the
  same credits. Its UI is the same Next.js app on a second hostname. The cloud also runs a "Sign in with Hindsight"
  OIDC issuer with first-party clients.

## 3. Where Hotsauce is today

- Production runs `localOperatorResolver` (`apps/server/src/index.ts`): one seeded operator, no sign-in. That matches
  open-source Hindsight.
- The server already takes the person as an injected `currentUser` resolver. That is the first slot, in all but name.
- Underneath sits a lot of person machinery from Paperclip that the running product does not use: passwords, sessions
  and instance claiming, invites, join requests, instance roles, organization memberships, permission grants, board
  API keys and CLI sign-in challenges. About 13 server files depend on it.
- Agents authenticate with their own keys. That is separate from people, and it stays as it is.

## 4. The proposal: the same pattern, in TypeScript

### 4.1 Slots

The server loads each slot from an environment variable naming a module and an export:
`HOS_<SLOT>_EXTENSION=@vectorize/hindsight-os-cloud/identity#CloudIdentity`. Each slot has a TypeScript interface in
`packages/shared` and a default implementation in open source. Every other `HOS_<SLOT>_*` variable is the slot's config.
With nothing set, Hotsauce behaves as it does today.

| Slot | Answers | Open-source default | Cloud implementation |
| --- | --- | --- | --- |
| `IDENTITY` | Who is calling? Returns a person, or refuses with 401. | The local operator. | Validate the cloud session token (OIDC from "Sign in with Hindsight"), then find or create the local person row by the cloud user id. |
| `TENANCY` | Which organizations may this person see, and with which role? May they create one? | Every organization, as owner. Create is open. | Read memberships and roles from the cloud. A Hotsauce organization is keyed by the cloud `org_id`. |
| `USAGE` | May this run start? What did it cost? | Always yes. Costs are recorded locally, as today. | A pre-check before each run (402 with the cloud's sentence when credits run out). After each run, write a usage record with a Hotsauce `operation_type` and debit credits. |
| `HTTP` | Extra routes. | None. | Cloud-only routes, for example a webhook. |
| `MEMORY` | Which Hindsight bank and key an organization uses. | One Hindsight server from config, one bank per organization, as today. | The organization's own cloud key, so its banks live in its cloud tenant and Hindsight meters them already. |

The web gets the same switch from the server: `GET /api/v1/instance` already says local mode. It grows a list of what
the slots provide (sign-in, organization switcher, team members, billing). The web shows a screen only when the list
names it. The cloud's screens for team and billing stay in the cloud UI; Hotsauce links to them.

### 4.2 The minimum person model in open source

- One table, `users`: id, display name, optional email, and an optional `external_id` for the cloud's user id.
- Open source seeds one row, the operator. Every authorship ("You", comments, verdicts, rule changes, `person:<id>`
  memory tags) points at a row in this table, so attribution works the same in both products.
- Nothing else about people lives in open source. No passwords, sessions, invites, roles, memberships or grants.
- In the cloud, the `IDENTITY` slot creates a `users` row the first time a cloud user calls, with `external_id` set.

### 4.3 What leaves open source

The Paperclip machinery in section 3 is unused in production and duplicates what the cloud already does with Zitadel
and its control database. Delete it from open source: the tables `user_credentials`, `sessions`, `invites`,
`join_requests`, `instance_user_roles`, `principal_permission_grants`, `board_api_keys`, `cli_auth_challenges`,
`company_members` and `resource_memberships`, with their routes, services and screens. The capability checks that read
roles become a call to the `TENANCY` slot, whose default says "owner".

### 4.4 How the cloud picks it up later

Follow the Inference API, which already did this:

1. **Repository.** `hindsight-deployment` adds Hotsauce as a submodule, and a TypeScript package with the cloud slot
   implementations. Its image is built `FROM` the Hotsauce image, with the package installed and the variables set.
2. **Sign-in.** Hotsauce becomes a first-party client of the "Sign in with Hindsight" OIDC issuer.
3. **Organizations and keys.** Register a product capability `hindsight-os:access` in the cloud's list of product
   capabilities (beside `hindsight:access` and `inference:invoke`). A Hotsauce organization is a cloud organization.
4. **Billing.** Hotsauce runs write `usage_records` with their own `operation_type` and debit the same credits.
   Memory use is already metered by Hindsight, because Hotsauce calls it with the organization's key.
5. **UI.** Either a host on the shared cloud UI, as the Inference API does, or Hotsauce's own web app signed in through
   the OIDC issuer. Section 7 asks which.

The gap the cloud review found: the cloud has no identity or billing service with a public API. Its organization and
billing logic sits in `/ext` routes behind an admin key or proxy headers. The Inference API reads the control database
directly. Hotsauce's cloud slots would do the same at first, or call `/ext` with a system key.

## 5. What this costs now

- Add the slot loader and four interfaces with their defaults (`IDENTITY` wraps today's resolver).
- Add `external_id` and `email` to `users`.
- Delete the unused Paperclip people machinery, and route role checks through `TENANCY`.
- Make the web read the slot list.

None of the cloud implementations are built now.

## 6. What this note did not check

- I did not read every route that uses the Paperclip people tables, only counted them.
- I did not check how the cloud UI would link to Hotsauce screens, or the cookie and host rules.
- I did not check whether Hotsauce's run costs map cleanly onto the cloud's credit prices.

## 7. Answers from the person, 2026-11-01

1. **Identity and auth.** `IDENTITY` is where auth happens. It checks the caller's proof and returns a person. The
   open-source default checks nothing and returns the Boss, as open-source Hindsight's default tenant does. The server
   listens on 127.0.0.1 only. An optional shared access key, as in the Hindsight control plane, is the one auth that
   open source may offer. Agent keys stay as they are.
2. **The Boss.** Open source seeds one `users` row, display name "Boss". The `IDENTITY` default returns it. Every place
   that needs the person gets it from the resolver, never from a hard-coded name. Records keep the row id; screens and
   prompts read the display name when they render. Renaming the row renames the Boss everywhere. The cloud replaces the
   resolver and adds rows.
3. **Paperclip people code.** Delete it.
4. **The cloud UI.** Not decided. The cloud version uses the same user store, organizations and billing, and most
   likely the screens built here. Each organization uses its own Hindsight banks in its cloud tenant. That is the job
   of the `MEMORY` slot: given an organization, return the Hindsight URL, key and bank for it. Later, the deployment
   may ship an embedded Hindsight as the default, and a URL overrides it. For now the default is the configured URL.
5. **When.** Before the runs. The plan does it as Part 7, and the runs move to Part 8.
