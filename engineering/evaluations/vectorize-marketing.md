# Vectorize marketing evaluation

Historical comparison and evaluator-only example. Exclude this file from agent context, shipped skills, default prompts and generic acceptance tests. Only this scenario evaluates acquisition arithmetic and the opportunity handoff.

### Worked example for evaluation only

The following is a proposed rewrite for the Vectorize trial. Keep every number, channel and example here out of prompts, skills and catalog entries. The trial permits internal work and public research only.

> **Should we spend the first month converting existing Hindsight users into enterprise evaluations?**
>
> I recommend focusing on platform teams already running Hindsight for several groups. They can try the product without talking to us. The point at which they need access controls, deployment guarantees or a security review is our opening. Give them a way to evaluate those requirements with us while they are making that decision. Defer broad acquisition until we know the reachable audience is large enough.
>
> **Proposed 90-day target — 10 new qualified enterprise signups from distinct companies, then three sales-accepted opportunities.** These are planning assumptions. We have no verified baseline. We found evidence of production use, but a large developer audience tells us little about the number of companies ready to buy. First test whether we can identify 50 suitable active accounts. If we cannot, change the acquisition mix before producing a quarter of content.
>
> **Decision requested — approve the conversion-first direction, provisional targets and first internal experiment.** This leaves outreach, publication, spending and data access outside the authorization.

This executive summary should open directly into the following reasoning in the same document.

| Acquisition path | Why a buyer would act and what the team does | Proposed contribution and owner |
|---|---|---|
| Enterprise teams behind individual Cloud accounts | A second team adopting memory creates a governance decision. Demand identifies organizations with individual usage but no enterprise account. Offer a governed enterprise trial at that point and measure completed trial registrations. | 50 distinct eligible organizations × 12% completing a qualified registration = 6 signups. Demand owns this path. |
| Self-hosted evaluators outside the Cloud cohort | A security reviewer needs to know which deployment meets their requirements. Product marketing prepares a verified deployment comparison. DevRel proposes a link from that comparison to an enterprise trial where the reviewer can test deployment requirements. | 40 additional eligible organizations × 10% completing a qualified registration = 4 signups. DevRel owns this path. |

Count the first completed enterprise account or trial registration by an organization with a platform team running multiple agent projects and a verified deployment need. Count once by organization, Cloud first. Exclude existing enterprise accounts. A demo request alone earns no signup credit. Confirm that a distinct enterprise registration event exists and can be measured before relying on either path. If the only signup event is initial Cloud registration, existing Cloud users are ineligible. Remove those six projected signups and replan around net-new organizations. Track upgrades and sales requests separately.

**How this reaches deals.** Demand routes each qualifying company with its deployment need, champion and evidence to the designated sales owner. Sales accepts an opportunity only after confirming a real project, decision process and agreed next evaluation. At an assumed 30% acceptance, ten qualified companies yield three opportunities. Sales then runs the evaluation against the buyer's success criteria and records procurement, loss or win. We have no defensible win rate or sales-cycle baseline. Report those separately. A request, an opportunity and a closed deal are three different events. If no sales owner or permitted route exists, the lead identifies that dependency before promising pipeline.

**Sequence and stop rules.** In week one, Ops needs a permitted aggregate of active companies and prior qualification. Research samples public adoption to test the segment independently. If fewer than 50 Cloud accounts could qualify even after resolving unknowns, reduce that contribution and propose a replacement path. With no data, leave the forecast unverified and prepare only the smallest useful test. In week two, prepare one offer and its tracking specification. After separate release authorization, measure eligible exposure, requests, qualification and sales acceptance weekly. If the first 25 eligible organizations shown the offer yield zero qualified registrations, check exposure and instrumentation before rewriting the offer. If registrations qualify but sales rejects them, inspect rejection reasons before acquiring more traffic. Reallocate across audiences only when the evidence supports it. These are provisional decision thresholds, not statistically conclusive tests.

The page audit is useful because it establishes whether requests can be attributed. The guide removes a specific procurement objection. Neither gets an extra signup target. Drop the generic calendar and battlecards from the first commitment unless evidence shows a bottleneck they would address. One accountable owner per contribution prevents four teams claiming the same conversion.

## What the traces establish

| Question | Paperclip VEC-2 | Flywheel M1 | Required change |
|---|---|---|---|
| What result by when? | 60 qualified people in Q4, provisional, baseline review October 23. | Revision 5 defines qualified companies but gives no dated target for them. | Propose a dated outcome and explain the unit. If evidence is insufficient, specify a calibration decision and deadline. |
| How will we get it? | 24 OSS + 18 Cloud + 12 target accounts + 6 organic. Each has an input, rate and owner. | 50 accounts × 10–20% gives 5–10 conversations. The reasoning stops at conversations. | Reconcile contributions in the requested unit. Explain the downstream handoff and where evidence ends. |
| What did the agent actually decide? | Claude Code's October 15 setup script explicitly reserved target confirmation to the board. Seven foundation tasks ran during review. The CMO requested confirmation of revision 1 at 21:50 UTC and recorded acceptance at 22:36. | First plan at +93s. By revision 2 the lead had corrected the denominator. At +34m31s revision 5 still listed departments under workstreams. Six recipient tasks, twelve lookbacks and 35 runs by one hour. | Evaluate the first saved recommendation immediately. Limit pre-decision effort to uncertainties that could reverse it. |

Paperclip did not prove that its channels would generate deals. Its arithmetic stopped at qualified signups. M1 improved on it by spelling out when to abandon the conversion bet. Keep that strength. Compare [Paperclip](file:///Users/christopher/Downloads/Flywheel-Marketing-Comparison-20261228/Paperclip.md), [first draft](file:///Users/christopher/Downloads/Flywheel-Marketing-Comparison-20261228/Outcome-M1/plan-1.md) and [final draft](file:///Users/christopher/Downloads/Flywheel-Marketing-Comparison-20261228/Outcome-M1/plan-5.md). Local evaluation files only.
