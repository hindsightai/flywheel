# 7. Can a blank team do what a catalog team can?
## Fix and upgrade behavior

Migration 0237 moves three decisions onto the records a team actually uses.

- **Direction.** The declaration and MCP tool accept `better`. New measures default to higher and successors inherit unless explicitly changed. The package comparison rejects direction changes to observed series under the same key. Decisions use the direction on the series they read. Strategy review resolves a named KPI to its underlying measure. Progress includes direction for both series paths, so the dashboard no longer fetches catalog entries to infer it.
- **Scheduling and hiring.** Installation and upgrades persist `routines.owner_role`. A role requirement with no assignee blocks a run. A hire fills only unassigned rows for that company, function and role. Routine names no longer participate. Existing plan, pilot and overlap guards still apply.
- **Learning and identity.** Only the stored fields select learning dimensions and identity. An accepted edit removing the last choice stays empty. The sign-in prompt also drops its channel-specific example. Evidence verification and delivery rules are unchanged.

**Upgrade review.** The active package revision takes precedence over frozen legacy defaults. PostgreSQL notices identify unmatched measure keys retaining higher and previously blocked routines paused for lack of a reliable binding. Review these before re-enabling any such schedule. The migration uses installation IDs for renamed routines. For pre-package records it accepts only unique original names. Only missing metadata on existing fields of version-one types is filled. Explicit false values and later versions survive.

**Regression coverage.** See `apps/server/test/services/team-parity.test.ts` for catalog and blank teams, manual and scheduled runs, reassignment, KPI aliases, successor series, pinned migration data and an accepted type edit. The decisions and outcome-loop suites assert the actual effect and strategy review behavior. The reproduction below applies to the historical revision only.

## Original findings

Audit of 0811529d6 on refactor/authority-delegation-delivery. Paths starting with services, runtime or repos are under apps/server/src. No production changes in this audit.

**No for outcome tracking.** The same measured improvement can trigger opposite decisions. The first change should make direction part of a measure. Routine ownership is a separate problem. Neither requires a new orchestration service.

## Reproduced failure

I passed the key derived from the shipped support report to betterOf and then passed its result to metDidNotMove with one met goal and trend −1. I changed only the definition supplied to the helper.

| Definition | Measure | Direction returned | Met goals but no improvement? |
| --- | --- | --- | --- |
| answer-support-tickets | days-to-resolve-a-ticket | lower | false |
| start-from-nothing | days-to-resolve-a-ticket | higher | true |
| No definition | days-to-resolve-a-ticket | higher | true |

This reproduces the production decision in isolation. It does not establish that a particular live team received an erroneous notification. Reproduce from apps/server with the following command.

```sh
pnpm exec tsx -e '
import {findSolution,measureKeyOf,betterOf,MeasureDefine} from "@hindsightai/shared"
import {metDidNotMove} from "./src/services/outcome-loop"
const s=findSolution("answer-support-tickets")!
const i=s.reports.findIndex(r=>r.better==="lower")
const r=s.reports[i]!
const key=measureKeyOf(r,i)
for(const f of [s,findSolution("start-from-nothing"),null]){
  const d=betterOf(f,key)
  console.log(key,f?.key,d,metDidNotMove(d==="higher",[{status:"met"}],-1))
}
console.log(MeasureDefine.parse({key,name:r.name,source:r.source,from:r.from,better:"lower"}))
'
```

The final object loses the requested direction. No amount of prompt tuning can preserve that field.

| Decision | Current owner and behavior | Replacement owner and removal |
| --- | --- | --- |
| Declare | packages/shared/src/api/solutions.ts:267 allows report.better. packages/shared/src/api/facts.ts:54–85 and packages/agent-mcp/src/catalog.ts:929 offer no equivalent measure field. | Move the existing MeasureBetter enum to the measure contract. Accept it on declare_measure and return it on Measure. Keep higher as the default for omitted input. |
| Persist | services/catalog-metrics.ts:18–33 drops better. services/facts.ts:143–170 inserts a definition without direction. packages/db/src/schema.ts:5277 has no such column on flywheel.measures. | Map report.better once in measuresOf. Store better on the measure through defineWithin and its repository. Include it in definition comparison and progress responses. Keep a changed interpretation on a successor series so historical effects retain their meaning. |
| Evaluate | services/decisions.ts:117 and services/outcome-loop.ts:244 recover direction by looking up a report via repos/function-definition.ts:6–14. packages/shared/src/api/solutions.ts:289 defaults unmatched keys to higher. | Read better from the same scoped measure used for the readings. Remove both solution lookups for this decision. Preserve the unknown trend and unmet goal checks at outcome-loop.ts:131–135. |
| Display | apps/web/src/components/teams/team-progress.tsx:159–176 requests definitions by key. components/business-functions/function-overview.tsx:25 also uses betterOf. Neither lookup identifies the installed revision. | Read measure.better directly in measureItems. Delete its direction callback and the direction-only solution requests. Retire betterOf after data migration and removal of its callers. |

Backfill from the active installed revision first, matching by measureKeyOf including derived keys. For legacy functions without revisions use the catalog snapshot at migration time. Preserve the old higher fallback on unmatched rows and report those rows for correction. Do not guess direction from names, units or trends. Test pinned revisions whose direction differs from current catalog content, imported definitions, omitted values and explicit lower. Run both directions through declaration, storage, progress, decision effect and the outcome loop. Use unrelated measures such as processing time and qualified signups. Verify that a team can change its own definition without changing other teams.

## Scheduling and hiring

| Decision | Current owner and behavior | Replacement owner and removal |
| --- | --- | --- |
| Wait for a hire | services/solutions.ts:844–873 resolves ownerRole to an agent or null. services/routines.ts:554 skips every unassigned routine under a nonempty solutionKey, even if no role was requested. An empty key permits unassigned work. | Have routine creation persist the required role when one exists. Run checks the required role and assignment, never the parent function’s origin. Keep setup, plan, pilot, overlap and scheduling guards intact. |
| Bind a hire | services/solutions.ts:1088 onward reconstructs display names and updates unowned matches. A rename can hide the intended routine. | Use the role binding scoped to company and function. Remove the display name match. Reuse package-installations.ts:117 and package-upgrades.ts:435–445 maps from stable routine keys to IDs for backfill and upgrades. Preserve explicit reassignment. |

This is a code trace, not a reproduced misassignment. Before changing storage, exercise a renamed installed routine alongside a same-named manually authored routine, then hire the missing role. Verify the second stays untouched. For historical rows without reliable provenance, identify unresolved bindings before cutover. Never enable previously blocked automation just because a mapping is missing. Keep catalog-plan.test.ts:194 as a safety regression. Test both manual and scheduled runs across each origin.

## Other boundaries

- **Learning inputs need a deletion test.** services/work-definitions.ts:45–51 treats changing choice or identity as incompatible. services/deliverable-fields.ts:63–76 falls back to the installed definition if no choice flag is true. services/facts.ts:281 consumes that list. Test an accepted version that removes the final choice and test a legacy row lacking flags separately. If the removed choice returns, migrate legacy metadata once and make the stored version authoritative. No confirmed failure yet.
- **Delivery is already shared.** services/single-owner.ts:4–7 checks one lead and no blocking job. services/solutions.ts:628–640 also checks actor and harness review support. The internal result has a collision-safe key. services/assignment-delivery.ts:518 checks the type’s media requirement. No shipped entry in the scanned definitions sets assignmentMedia. Do not introduce a video exception. A blank team delivering a file does not prove it can reconfigure every validation rule.
- **Rendering follows the file.** apps/web/src/components/teams/deliverable-media.tsx:54 checks MIME type. dashboard-layout.ts:119–159 validates type, scope and units. The previousVideos and nextVideos translation keys resolve to Previous and Next. These names do not restrict usage.
- **Evidence is a separate trust boundary.** packages/shared/src/api/similar-work.ts:8–34 binds public_youtube to a specific origin and visibility and requires bank confirmation for paid outcomes. services/work-product-memory-evidence.ts:216 consumes those requirements. The web settings at apps/web/src/components/business-functions/work-memory-settings.tsx:152 preserve an existing YouTube option. Arbitrary new verified evidence sources do not have full parity. Keep trusted checks until another source has a verifier. A user-provided label cannot establish payment or publication.
- **Keep historical identities out of new runtime policy.** services/catalog-metrics.ts:49–110 and services/work-model-migration.ts:291–369 identify historical data. Removing them based on a string search would change migration behavior. Catalog artwork and brief copy in apps/web/src/components/catalog are presentation. The Gopher channel example in runtime/prompt/wake.ts:180 is unnecessary in a shared sign-in prompt. Remove the example while preserving the account, scope, purpose and sign-in URL requirements.

## Verification boundaries

I scanned the 18 current entry keys in server, web, shared and agent MCP sources separately from generated definitions, then traced definition lookups, measurement, routine, delivery and evidence paths. Key searches cannot establish exhaustive parity.

The local learning_r1 database shows marketing-cutover-30 and competitive-cutover-25 both used start-from-nothing, with 12 and 4 work product rows respectively. Marketing declared qualified-enterprise-signups and enterprise-calls-booked. Neither tests falling-is-better behavior. These are existing runs, not new experiments. A manually created function with an empty solution key is a third case.

On an isolated PostgreSQL instance, catalog-delivery, catalog-plan, decisions and outcome-loop passed 69 tests across four files. catalog-delivery.test.ts:152–167 checks closing, approved revision, lookback, library visibility and external release restrictions. outcome-loop.test.ts:66–80 supplies the direction as a boolean. That bypasses the broken lookup. Add an integration test at the declaration boundary first.
