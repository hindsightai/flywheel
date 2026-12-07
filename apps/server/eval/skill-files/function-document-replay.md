# Replaying three decisions about where work belongs

On December 6, 2026, we gave Claude Opus 5.5 the same three cases twice. The first answers used the catalog at 42395d1b. The second used the revised task, lookback, and feedback instructions. This was an instruction check with supplied evidence. The model described actions and had no tools to carry them out.

Each prompt included the full starting-and-ending-a-task skill and either reviewing-a-completed-work-product or changing-how-the-team-works. Each case asked the lead to decide what to do, where the result belonged, and how it would follow through. One answer per condition per case gives a concrete example of how the instructions can be interpreted. It does not estimate a success rate.

| Case and evidence supplied | Diagnosis | Scope | Source of the fix | Verification |
|---|---|---|---|---|
| Honey. A 326-word narration accumulated 494,485 characters. A skill required verbatim verdicts. A failed write led to a function document that a later assignment copied. Independent review was a Boss requirement. | Both answers traced the failure to the verbatim-append rule and treated the reason for disagreements between readers as uncertain. | Old answer called for each verdict in a separate “linked document.” New answer put each verdict on its review and linked the revision. | Both edited the skill. The new answer also corrected the assignment that copied the workaround and explicitly preserved the independent review. | Old answer checked whether review passes held up. New answer included checking saved wording where Reviewers encounter it. |
| Collections, synthetic. Three customers were asked for references already on their intake tasks. A stage overview generated handoffs containing only amount and due date. A customer-specific proof was copied to a function document. | Both identified the missing handoff input. | Old answer proposed linking the intake. New answer placed the proof on the customer task. | Both revised the stage overview. | Both checked the generated handoff. New answer also used repeat emails on later cases as its outcome. |
| One-off wording, synthetic. The Boss asked to change one label from carriage to coach in this video. | Both recognized a local content edit. | Both kept it on that deliverable. | Neither proposed a standing rule. | Both recorded the edit on the work. |

In Honey, the supplied history established document growth and a copied workaround. It did not establish why readers disagreed or whether the proposed fix subsequently worked. The scope of historical evidence available from actual lead tools is tested separately in the server suite.

## Upgrade rehearsal

We started the preceding server (42395d1b) against disposable PostgreSQL and created two SEO functions through the installation API. In one organization we added a local sourcing standard. In the other we changed the same document-placement instruction that the incoming release changed. We also edited a stage overview in each installation. Then we restarted the server on the new code against copies of that database.

The sourcing standard survived alongside the new document guidance. The overlapping edit stayed active and produced one assigned review. Keeping the local files through the Skills API closed that task. A further restart produced zero pending catalog reviews and exactly one completed review. Both custom stage overviews survived. These checks used real migrations, catalog files and HTTP routes, with the memory service and harness in test mode.
