# Write authority and mutation inventory

The [test inventory](../apps/server/test/auth/mutation-inventory.ts) lists the HTTP verb and path, MCP names and side effects, service owners, grant and proof suite together. The [coverage test](../apps/server/test/auth/mutation-inventory.test.ts) compares the sets against the mounted Hono app and agent catalog. It checks each path against the agent surface independently. Add a new registration to a specific group or introduce a group with its own owner and proof. The inventory never loads in the server.

## Authority and order

The principal resolver rejects inactive runs at the HTTP boundary. The authenticated key, run, source task and distributed credential stay attached to the request across service adapters. A route's claims and destination boundary are recorded for the transaction to check against current permissions. A direct caller supplies its actor and run explicitly. Agent commands eligible for standing credentials opt in at their transaction owner. A supplied run must always pass, including on those commands. An operator has the applicable company capability. An internal system action uses its own actor. Neither identity is a fallback for a rejected key.

Business transactions acquire the ownership fence for a distributed key, company, active agent and credential, affected functions, related tasks including parents in ID order, run, products in ID order, documents and decision records. Each command omits resources it does not use. Preflight reads determine identities. The locked rows determine authority. A changed relationship invalidates the lock set and the transaction retries with fresh identities. Nested operations can reuse only their transaction's origin. They must still have a grant on the requested destination. Assignment or an explicit task boundary grants correction on another task. Team membership alone does not.

## Commands with multiple actions

| Entry | Read behavior | Writes and transaction owner | Proof |
| --- | --- | --- | --- |
| assignment-delivery | Inventory and result reads can bind a reviewer or record a revision receipt. Treat read_delivery as a mutation. | agent-api.assignmentDelivery persists a specification, result, review request, reviewer reads or decision under the assignment and product locks. | services/solutions |
| work-definitions | read and preview inspect the definition. | agent-work-definitions checks the function lead before apply, migrate or adopt_policy. The transaction applies the expected version and migration set. | services/function-dashboard |
| similar-work and feedback | Search, source inspection and reflection preserve evidence visibility. | agent-similar-work owns source and summary updates. feedback-decisions and lookback-reports own decisions and completion for the open review. | routes/agent-lookbacks |
| documents and charter | Reading an outline, section or current revision carries no write grant. | documents owns a replacement with expected revision, including explicit null on create. A partial change checks hidden text, unique match and length under the document lock. agent-api owns charter authorization and legacy initialization in that transaction. | routes/agent-edit-document and routes/agent-me |
| tools | Catalog and configuration inspection use the tool access rules. | tool-invocations reserves a call and separately claims dispatch after session setup. The execution check covers current identity, rule, version and argument hash. Recovery reconciles an uncertain effect. | routes/agent-tools and routes/tool-action-requests |

## Calls outside HTTP

| Origin and entry | Transaction owner and affected targets | Proof |
| --- | --- | --- |
| Agent or operator create, patch, comment and dependency changes | tasks locks the function, origin, parent, affected tasks and products. Assignment removal or cancellation revokes live executions before commit. | routes/agent-keys and services/documents |
| Agent, operator or system document create, edit, append, restore and replacement | documents acquires the owner resources before the document. Canonical writes retain the product base and operation receipt. | services/documents and routes/agent-work-products |
| Stage completion, stop, evidence and repair | work-products, stage-moves and work-evidence use the enclosing transaction for open tasks, product, revision and evidence. Task cancellation uses tasks.cancelWithin. | routes/version-media and routes/agent-work-products |
| Agent handover and attachment | agent-api stages bytes before commit. attachments and artifacts insert metadata, links and task activity on that same transaction. Refusal discards unused bytes. | routes/artifacts |
| Agent request, held action, access verification and review reply | interactions, held-acts, access-requests and document-review-handoff check the requesting identity, destination and open attempt before publication. Operator decisions retain their own authority. | services/rule-holds and routes/browsers-local |
| Scheduled work, measurements, experiments and skills | routines, facts, kpis, experiments, team-tests, hypotheses and skills retain lead, source or author grants. System triggers use the separate scheduler actor. | services/function-dashboard and routes/agent-skills |
| Worker launch, callbacks, settlement and orphan recovery | run-leases fences launch and callback ownership. Run completion and cleanup remain available after cancellation. distributed recovers uncertain execution without dispatching again. | runtime/distributed and runtime/executor |
