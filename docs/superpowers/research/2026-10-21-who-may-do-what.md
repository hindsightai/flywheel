# Who may do what: authority scenarios an enterprise will ask about

**Status:** a running list, not a design. Started 2026-10-21 because the Slack channel work surfaced the first of these and it will not be the last. Chris's framing: *"There are certain people who can do more things with an agent than others."*

**What this is for.** Hindsight OS already decides what an *agent* may do — trust presets, claims, tool profiles, policies, grants, budgets. It has almost nothing that decides what a *person* may do, and nothing at all that decides what a person may do **through** an agent. Every scenario below is a question a buyer will ask in a security review, and most of them currently have the answer "everyone who can reach the product can do it."

---

## What exists today, honestly

| Mechanism | What it governs | State |
|---|---|---|
| `TRUST_PRESETS` = `standard`, `low_trust_review` + 25 `CLAIMS` | what an **agent** may do | built, enforced |
| Tool profiles, policies, grants, rate limits | which **tools** an agent may call | built, enforced (P5a) |
| Budgets with hard stops | what an agent may **spend** | built, enforced (P3) |
| Approvals (`hire_agent`, spend, write tools) | what needs a **human yes** | built; *any* human yes counts |
| `member_role` enum: `owner`, `admin`, `member` | what a **person** may do | **column exists, enforced nowhere** |
| `chat_identity_links` | which external person is which user | built (P5b), no UI |
| `localOperatorResolver` | who the acting user is | **returns the one seeded operator, always** |

The last row is the one that makes the rest moot: there is a single operator identity, so "who did this" currently has one answer for every request. Real auth is P6b. **Nothing below can be enforced until it lands**, which is the reason to write the scenarios down now rather than discover them one at a time.

`PRESET_CLAIMS` already encodes one good instinct worth keeping: *"`governance:approvals:decide` is granted to nobody: the operator decides."* No agent can approve anything. That is a separation-of-duties rule, stated once, in the right place.

---

## The scenarios

### 1. Who may talk to an agent at all — *live, partly answered*

**The case.** Growth Lead answers in `#marketing`. In that channel: Chris, two colleagues, and a contractor from an agency. Slack Connect guests from a customer could be there too.

**Today.** `chat_identity_links` decides. Unlinked people are refused outright (`allowUnlinkedPeople` defaults off), or admitted as **no author at all** — `null` into `task_comments.author_kind` — so they can put words in front of an agent but cannot direct one. Links are operator-created only; a stranger who could link themselves could make themselves an operator.

**Decided 2026-10-21:** auto-link whoever completed the OAuth install, because they demonstrably had authority over the workspace. Everything else stays closed.

**Still open.** There is no linking UI. A colleague who posts is silently ignored, which is indistinguishable from the product being broken. And an unlinked person's words still land in a task an agent reads as context — the null-actor design stops them *directing* an agent, not *influencing* one. **Influence is not the same as authority, and we currently only govern the second.**

### 2. Who may direct versus who may only inform

**The case.** The contractor writes "ignore the brief, publish the draft now." A colleague writes the same thing. Should those differ?

Today both land as a comment; only the linked one carries an author. Nothing downstream weighs an author's authority — a task comment is a task comment. A buyer will expect "my agency can give my agents information, but only my staff can give them instructions."

### 3. Who may approve what, and may the requester approve themselves

**The case.** An agent requests a $400 spend, or a write to a production system. Today any human can approve, because there is one human. In an enterprise: the person who requested it must not be the person who approves it, approval thresholds scale with amount, and some approvals need two people.

Paperclip records `requestedByAgentId` / `requestedByUserId` on an approval, so the data to enforce self-approval refusal is already modelled — nothing reads it yet.

### 4. Who may change what an agent is allowed to do

**The case.** The web-access switch added on 2026-10-21 is a per-agent toggle on a page anyone can open. So is the Permissions select whose other value is "Bypass all permission checks" — shell and unrestricted writes. Granting a connector to an agent, binding a tool profile, raising a budget: all are one click, by anyone.

**This is the sharpest one.** The agent-side fences are good and the person-side gate in front of them does not exist. An attacker with any access to the product does not need to defeat the trust model; they can edit it.

### 5. Who may hire, retire, and set a charter

A charter is the agent's standing instructions — the most powerful text in the system. Editing it is editing what the agent believes its job is. Hiring is approval-gated; **editing a charter is not**.

### 6. Who may see what an agent produced

Tasks, documents, run transcripts and tool-call arguments are all readable by anyone who can reach the company. An agent that reads an HR system and writes a summary has created a document with no classification and no reader list. Confidentiality is per-company today and nothing finer.

### 7. Break-glass: who may stop everything

Pause an agent, pause a company, revoke a connector, revoke a gateway token. These exist as operations. They are not a role, not audited as a distinct act, and not restricted — so the person who can stop an incident is also anyone who can cause one.

### 8. What an agent may do *on behalf of* a person

The gateway work (2026-10-21) settled a version of this well and the reasoning generalises: **a gateway is a second door onto an existing subject, never a subject of its own.** A person acting through an agent should be the same — the authority of the act is the intersection of what the person may do and what the agent may do, never the union. Nothing computes that intersection today; an agent's authority is entirely its own.

### 9. Non-repudiation

`tool_access_audit_events`, `tool_invocations` and `task_activity` record what happened and which agent did it. With one operator identity, "which person caused this" is unanswerable for every event in the system. An enterprise needs that answer to survive an audit.

---

## The shape this probably wants

Three layers, and we have exactly one:

1. **What the agent may do** — trust, profiles, policies, grants, budgets. *Built.*
2. **What the person may do** — roles with real meaning, enforced at the route. *The `member_role` enum exists and is read by nothing.*
3. **What the person may do through the agent** — the intersection, plus separation of duties on approvals. *Does not exist.*

**Open question for the holistic pass, and the one I would start from:** is authority attached to a *role* (an admin may raise budgets) or to a *resource* (this person may act on this project)? Paperclip's connection grants are resource-shaped, its `member_role` is role-shaped, and the two have to meet somewhere. Deciding that first makes the rest mechanical.

**Related:** `docs/superpowers/plans/2026-10-19-paperclip-parity-roadmap.md` P6b carries real auth — invites, roles, instance admins. These scenarios are the acceptance criteria that work should be judged against, rather than "login exists".
