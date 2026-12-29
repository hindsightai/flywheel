# From an assignment to a verified result

Technical design and branch review · 22 December 2026

**Scope.** This is a retrospective of `fix/team-welcome-assignment` from local `develop` at `46a9a478f` through `bc6f6a31c`. It describes the implementation at that tip. Sections marked **Open** describe work still needed. The first 11 commits record incremental work. The last 23 were reconstructed by concern from a working tree. Their order is useful for review but cannot establish when each fix was made or tested.

**The central design decision** is to keep a single Inbox for things that need a person's attention and use Home to show what the team is doing and delivering. A task can finish while a decision, an approved document, or an obligation to deliver still matters. Each view must follow the lifetime of the thing the owner cares about.

**The largest unresolved issue** is the interval between plan acceptance and the first input. Home can describe the team and open a conversation. It still cannot reliably say whether an external source is connected, whether the team is waiting on the owner, or whether the owner can walk away. The SRE handoff in section 5 failed that test.

**Inbox reading guide.** Section 3 covers authorization. Section 3A follows the list, message, composer and replacement attempts. Section 3B follows the document, feedback, receipt and remaining delivery. Section 4 traces what the server does after the decision. Section 10 indexes the branch diff.

## 1. Review boundaries

| Review area | Change | Why it matters |
|---|---|---|
| Team setup | Preserve the assignment and expose the private welcome during setup | An empty dashboard made new users wonder whether anything had started |
| Goal and plan | Separate the proposal, the conversation and the effect of approval | A summary or obsolete button can authorize the wrong thing |
| Work and review | Bind feedback, approval and delivery to a version | A document can change between opening it and acting |
| Home | Project live assignments, results and deliverables as they become available | A quiet team, a blocked team and an empty data series mean different things |
| Measurement | Repair corrections and comparisons | An accurate report alongside an incorrect dashboard undermines both |
| Catalog | Change reusable instructions and package releases | Existing teams and fresh installs can run different instructions |

The implementation diff contains **498 files, 30,874 additions and 709 deletions**. Of these, 331 files and 26,819 additions are catalog entry snapshots. The remaining 167 files include tests, shared contracts, instructions and application code. There are no database migrations in this range. The separate custom component branch, a new visualization runtime, and a live PagerDuty integration are outside this implementation.

### Ownership of state

The names below refer to the existing PostgreSQL schema in [packages/db/src/schema.ts](../packages/db/src/schema.ts). The application projects these records into several screens.

| Question | Authoritative data | Consequence |
|---|---|---|
| What was assigned? | Setup input, then the quoted setup record in `flywheel.tasks` | A catalog description cannot substitute for the user's instructions |
| Which plan was accepted? | `flywheel.business_functions` acceptance time, revision ID and delivery scopes, plus `documents` and `document_revisions` | A later draft must never be quoted as the accepted version |
| Is a decision still actionable? | `task_interactions` and the active `request_thread_attempts` entry | The conversation can outlive the controls |
| What did the person see? | `request_threads`, `request_thread_messages`, the proposal subject and the reviewed revision | Keep correspondence and earlier decisions readable |
| Who can see the introduction? | `inbox_subjects` and `task_read_states` scoped to the viewer | A shared Home page cannot leak a private welcome link |
| What is being delivered? | `work_products`, stage policy, approved revision, evidence and computed work outcome | An agent finishing a task does not establish publication |
| What happened quantitatively? | `measures` declares meaning. `facts` holds observations and revisions. KPI calculations interpret them | Preserve dates, units, missing values and correction history |

The review uses three levels of assurance. Server transactions enforce invariants. UI projections decide what people see. Agent instructions influence generated behavior but cannot guarantee it. A passing rendering test cannot establish that the agent made the correct decision.

## 2. Assignment, startup and first contact

**Failure.** A team could greet the owner with a generic product label, even when the owner provided detailed instructions. The catalog sometimes submitted an empty `want` and put the assignment in `additionalInstructions`. An agent could also request optional tools while the owner was still deciding what the team should do.

**Implementation.** [solutions.ts](../apps/server/src/services/solutions.ts) builds the immediate welcome from trimmed `want`, then trimmed additional instructions, then a function-name fallback. It collapses whitespace, limits the quote to 240 Unicode code points including the ellipsis, and escapes Markdown punctuation. It never concatenates connection answers. Unnamed custom teams avoid a provisional team name. The greeting explains that no reply is due.

The task API independently exposes optional `fromSolution.brief`. [setupBrief](../apps/server/src/services/triggered-tasks.ts) reads the quoted setup record, looking for the original request before additional instructions. It leaves the full execution text intact. **Risk.** This parser depends on headings in a system-created record. A change to the writer must include a compatibility test for older records.

The catalog withholds counts until loading completes, includes displayed measures in search and separates team setup from category filtering. Connection selection preserves a chosen identity and avoids guessing among multiple choices. The board can place unassigned, waiting to-do items in the waiting lane.

[checkOptionalAsk](../apps/server/src/services/north-stars.ts) checks for the same requesting agent's pending initial North Star proposal. It rejects competing optional asks under that condition. [improvements.ts](../apps/server/src/services/improvements.ts) also rejects optional connection suggestions from the unaccepted planning task. Nonblocking questions have explicit checkpoint and replacement exceptions. This is a narrow control over interruptions. It does not globally suspend required work or suppress every question in an organization.

## 3. One decision across multiple runs

### What the owner approves

The old rendering could repeat an agent's explanation, obscure the proposal, and offer several ways to respond. A proposal now has distinct parts.

| Part | Purpose | Example |
|---|---|---|
| Correspondence | Explain why the sender is writing | A short message from the lead |
| Approval subject | Display the exact terms or document | Proposed North Star text or the current plan body |
| Effect | Define the operation the server will perform | Change the goal, accept a plan, authorize manual delivery |
| Attempt | Identify which controls are live in this conversation | A revised plan replaces the previous attempt |
| Receipt | Preserve the outcome after the controls disappear | Plan approved with its revision number |

[Request reconciliation](../apps/server/src/services/reconcile-request-threads.ts) can skip another agent-authored explanation when it has a structured goal, a complete plan notice or a qualifying connection explanation. [planNotice](../apps/server/src/services/request-thread-notices.ts) checks the subject kind, body, function and document against the effect. The system supplies the hiring and delivery terms. Incomplete legacy requests retain a fallback. The mailbox carries optional fields such as `acceptedSubject`, `decisionRecorded` and `originTaskIdentifier` for history and context.

[RequestThread](../apps/web/src/components/inbox/request-thread.tsx) and [RequestSubject](../apps/web/src/components/tasks/request-subject.tsx) render the actual subject. Earlier correspondence remains readable. The current decision, a closed question and a recorded approval have different controls. Agent labels use the assigned name when the generic role would obscure who spoke. A direct message can start with an intended recipient without manufacturing an unsent draft.

### Plan write and approval sequence

The original identity was too closely tied to the task that proposed the plan. A later run could create a second actionable proposal for the same function. The fix uses the company, function and `accept_plan` effect to find the open decision.

1. The lead saves a plan revision. [plans.ts](../apps/server/src/services/plans.ts) returns writing feedback. A routine proposal aims for about 60 words. A draft over 90 words gets compression guidance. This is advice after saving, not a 90-word rejection rule. Material risks and permissions still belong in the decision.
2. Under the open-request and function locks, the service reuses the original task and interaction. An identical pending payload is a no-op. Changed terms update the pending request or reopen a change-requested one. For an existing thread, the old attempt becomes superseded and a new system message and attempt carry the current actions. Lock conflicts are retried on the relevant write paths.
3. On acceptance, [lockOpenPlanRequests](../apps/server/src/repos/interactions.ts) locks matching open approvals in creation-time and ID order. [interactions.ts](../apps/server/src/services/interactions.ts) locks the function and document. It checks that the function is unaccepted, the request is pending, the current document revision matches the effect and any supplied `shownRevision` matches too.
4. A stale or already accepted plan raises `plan_changed`. When the effect completes, legacy sibling requests are withdrawn, their attempts superseded and their task governance recomputed. Reads prefer an accepted plan over a newer withdrawn duplicate.

**Review boundary.** The displayed revision check is conditional on the caller supplying it. Check older clients separately. The locking and sibling retirement described here apply to plan acceptance. Other request kinds have their own rules.

## 3A. Inbox from arrival to resolution

**Start here for the Inbox review.** The owner should be able to open one list, identify who needs what, inspect the exact terms, respond once and return later to see the outcome. The earlier design described the approval transaction but skipped how the list, conversation, reader and task page can show different states for the same request.

Consider a lead proposing a North Star. The thread keeps its identity when the owner requests changes. The next proposal gets a new actionable attempt. An old draft belongs to the old attempt. After approval the exact proposal remains readable, even if the team later changes its goal. A later obligation to publish work is a separate action. Using one status flag for that entire sequence was the wrong mental model.

### A. How a message reaches the owner

| Layer | Data it owns | What can go wrong if another layer substitutes for it |
|---|---|---|
| Source task or held action | Original work, authorizing effect and current terms | A routing task can point the owner away from the work that prompted a decision |
| Request thread | Durable conversation, owner agent, source links and handoff | Using only the latest message loses earlier terms and replies |
| Message | Sender, body, sequence, review material and any receipt | A persuasive cover note can misstate what approval actually does |
| Attempt | Action set for one proposal in the thread | Buttons on an old message can authorize changed terms |
| Read state and permissions | What this viewer has seen and can do | Unread mail and mandatory work become indistinguishable |
| Work outcome | Whether an approved item still needs owner delivery | Closing the approval can hide remaining work or reopen a settled decision |

[Server composition](../apps/server/src/app.ts) passes the database into [mailbox aggregation](../apps/server/src/services/mailbox.ts). It reads legacy rows, request summaries, source mappings and eligible owner publication rows. A legacy row can already be represented by a thread. The count uses the mapped thread's private conversation ID when present, otherwise its thread ID. A required row without a mapped thread uses its row key. A second pass adds unrepresented actionable threads except task notices. The same map drives the overall and per-team counts. Counting rendered rows would double count an embedded decision.

[Thread queries](../apps/server/src/repos/request-threads.ts) filter actions for the viewer. An authorized, non-optional action makes a thread require attention. Unread uses incoming versus read sequence, with exclusions for expired feedback and inactive system task notices. A completed notice therefore cannot keep demanding attention merely because its last message was never opened. [The shared mailbox contract](../packages/shared/src/api/mailbox.ts) adds optional state for older records and a publication source carrying the work product, optional approved revision and title.

| State | List and detail behavior | Reason |
|---|---|---|
| A live decision from the owning agent, posted by the system | Attribute the system notice through the owner when the requesting agent matches. Show the role via Flywheel | The owner can identify the sender without attributing a system-generated notice to a different agent |
| Owner replied and is waiting | Show whether feedback was sent, changes requested or an answer is pending | Sending a reply does not necessarily settle the request |
| Agent returns a revised decision | Clear the stored handoff only for an interaction whose new message follows the owner's reply in the same thread. A live latest attempt also suppresses a stale waiting reason on read | The replacement can have a different interaction ID. An old append must not erase a newer reply |
| Last message is an approval or refusal and no attempt is open | Set `decisionRecorded`. Use the receipt preview as the list subject when available, omit the duplicate preview and derive the detail title from the reviewed item or receipt | A closed row should not keep asking the reader to approve |
| System task notice has gone inactive | Set `inactiveTaskNotice` and show “No action needed now.” Suppress the stale unread signal | A completed task left an obsolete instruction in the list |
| Optional feedback has expired | Preserve history, suppress obsolete reply guidance and avoid duplicating an expired outcome. Keep an individual's recorded response where applicable | A closed question should not tell the reader to obtain permission to answer |

### B. Navigation, focus and authorship

[MailboxPage](../apps/web/src/components/inbox/mailbox-page.tsx) owns list selection. A deliberate filter click on a viewport at least 768 pixels wide keeps a selected thread that still belongs to the team and matches the new view. If the owner selects Needs action with exactly one required item, that item can open directly. Linked attempts and Compose are excluded. On smaller screens the filter returns to the list. Mail arriving in the background does not trigger this selection shortcut. Preserving the current reader prevents a new request from interrupting a decision in progress.

[RequestThread](../apps/web/src/components/inbox/request-thread.tsx) owns the request heading so the parent does not repeat it. On first opening an overflowing thread with earlier history, the component scrolls the Inbox pane to the active request. It leaves the outer page, embedded messages, pinned reviews, specific-message views and later updates alone. [ThreadMessage](../apps/web/src/components/inbox/thread-message.tsx) reduces narrow-screen padding while retaining the sender, timestamp and message boundaries. The reading pane has a bounded width and its own scroll container.

There are two different identity problems.

- **Who wrote this?** [agentLabel](../apps/web/src/components/inbox/agent-label.ts) substitutes the assigned name only when the supplied title exactly matches the role default. Custom titles and missing historical agents retain the supplied label. The list, direct conversation, request messages and recipient picker use the same rule. `viaOwner` separately records when Flywheel posted a notice for the owning agent. The current user's own messages read “You”.
- **Which task caused this?** For a held decision that closes its wrapper task, the server can follow the interaction's source run to the original task. The lookup checks company, matching business function and visibility to the viewer. A receipt can resolve the interaction through its attempt without reviving it. The client prefers `originTaskIdentifier` and falls back to the task it already knows. This avoids an extra detour through a task created just to route approval.

### C. Private mail and new messages

[NewMessage](../apps/web/src/components/inbox/new-message.tsx) distinguishes a blank message, a request for an update and a targeted message from Home. Session storage scopes the draft by user and company, then by `updateFrom` or `toAgent` when present. A preselected recipient alone does not count as authored content. Opening a lead link therefore neither sends a message nor silently replaces an unrelated draft.

[MailConversation](../apps/web/src/components/inbox/mail-conversation.tsx) initially shows a Reply control where replying is allowed. Opening it focuses the editor. A saved nonempty draft opens it automatically. Cancel hides this private editor. Successful sending exits editing. Reading a team introduction invalidates the relevant dashboard lifecycle query as well as mail conversations, so Home stops offering an already-read greeting. This path differs from cancelling a request reply, which clears its draft.

### D. Decisions that look similar but behave differently

| Request | What appears first | Authorization and fallback |
|---|---|---|
| Initial North Star | “Please confirm this North Star before the team writes its plan.” Then the exact proposed statement, any body and the names of the measures | **Approve North Star**. A new owner should be able to quote what they just approved |
| Replacement North Star | Replacement question, current terms, then proposed terms. A qualifying renewed proposal identifies the revision after feedback | **Replace North Star**. Showing only the replacement would hide what is being displaced |
| First numerical target | Current target, reasons, schedule and warnings in the message | **Approve target**. When the detail is complete and there is no separate subject, attachment or pinned material, the compact treatment keeps the consequence and rule link |
| Target change | Revised fields and relevant previous values, with supporting reasons | Retain the complete review path. A change to target, end date or approach must invalidate the old attempt |
| First plan | Actual plan body and applicable checks before the decision wording. The confirmed North Star is supporting context below the plan in the reader | **Approve plan**. The first review avoids fetching comparison history that cannot yet be informative |
| Previously decided plan | Revision comparison and reasons remain available. A matching accepted subject is not repeated alongside identical plan material | A historical view cannot grant permission for a new draft |
| Document as primary review material | The document opening and version link precede a lengthy cover note. The full reader carries the decision | Bind the action to the displayed revision. Keep preview, asset and unavailable-evidence paths separate |
| Browser, connection, choice or other structured request | Use the source-specific interaction where required | Retain its native controls. A plain reply cannot stand in for selecting a connection or completing a browser request |

[RequestSubject](../apps/web/src/components/tasks/request-subject.tsx) renders the proposed terms. [PlanSubject](../apps/web/src/components/business-functions/plan-subject.tsx) has a reader mode that avoids a second title and action area. [InteractionCard](../apps/web/src/components/tasks/interaction-card.tsx) limits the compact target behavior to the qualifying initial decision. The inline North Star replacement requires a matching active, open, pending proposal with live controls and no receipt. History and other views retain the full notice where those conditions fail. The briefly introduced “Message details” disclosure is absent from the final active North Star path. Supporting evidence and separate references can still expand.

On the server, [held-acts.ts](../apps/server/src/services/held-acts.ts) builds the human-readable goal terms, including applicable prior values, hypothesis, schedule and reasons. A changed effective target, end date or approach, or a return after requested changes, supersedes the attempt and appends the new notice and actions to the thread. For a system-authored `set_goal` notice, the read path can refresh scheduled terms from that exact approval when current or accepted. It does not replace agent-authored text or superseded proposals. The initial North Star uses the chosen team name when a provisional function name would be misleading.

[Notices](../apps/server/src/services/request-thread-notices.ts) can use a nonempty explanation and distinct cost for a qualifying optional setup connection. [Reconciliation](../apps/server/src/services/reconcile-request-threads.ts) checks whether the system already has enough material to communicate the decision before asking an agent to author a second message. A complete notice still exists for history and notifications. Suppressing duplicate authorship does not delete the message.

**Worked case from the service tests.** A reading-completion target starts at 20% and proposes 40% by a date. The editor changes the proposed target to 45%. The revised subject and latest message must now show 45%. The attempt for 40% must fail if submitted. The message keeps the starting value, timing, rationale and applicable compounding assumption. It removes the appended rule boilerplate, while the rule remains available independently. [Goal service cases](../apps/server/test/services/goals.test.ts) distinguish that change from the North Star itself. When no scheduled tasks are linked, [the schedule formatter](../apps/server/src/services/schedule.ts) states that explicitly. [Schedule tests](../apps/server/test/services/schedule.test.ts) attach a task later and verify that the refreshed terms replace the empty schedule in the same approval.

**Other surfaces.** The origin link leads to [the task page](../apps/web/src/components/tasks/task-page.tsx). [Task conversation](../apps/web/src/components/tasks/task-conversation.tsx) puts the submitted brief first and leaves the full system instructions expandable. With a brief, the run detail and task rail start closed. [The board](../apps/web/src/components/teams/task-board-page.tsx) passes waiting task IDs to [lane selection](../apps/web/src/components/teams/board-lanes.ts) except during a local move. [The outcome route cases](../apps/server/test/routes/outcome.test.ts) exercise both the first-decision noise guard and the real-blocker exception. [Connection suggestions](../apps/server/src/routes/improvements.ts) pass the originating task to the service so that an optional tool during planning can be distinguished from a later request made while doing the work.

### E. Reply intent and stale drafts

A plain approval qualifies for the inline composer only when the viewer is reviewing, there is an approve action, the live actions are limited to approve or refuse, and no document, versioned work review or review notice owns the controls. This condition prevents the simplification from swallowing unrelated Inbox forms.

| Owner action | Result |
|---|---|
| Open a plain approval without typing | Show the decision controls and a single field for a question or requested change |
| Begin writing | Hide the approval choices. Offer **Ask a question** and **Request changes**. Neither grants approval. Form submission alone does not guess which intent was meant |
| Ask for clarification | Send `question` with the draft's expected attempt. The team owes an answer |
| Request a revision | Send `request_changes` with that attempt. A later proposal must supply fresh actions |
| Send ordinary correspondence where available | Send `reply`. In a review, explain that the reply does not approve the work |
| The current attempt changes before sending | Retain the text and block sending. The owner must explicitly bind the draft to the latest request. Rebinding issues a new delivery key |
| Cancel a request reply | Clear its text and session entry, reset intent and mutation state, and rotate the delivery key |

The reply mutation posts body, delivery key, expected attempt ID and the chosen intent. The selected intent travels with the send operation. A successful response closes only its submitting reader session. Busy, stale, unauthorized and empty submissions are gated. Versioned feedback has additional revision guards below. Source-specific paths remain separate. For example, a browser request must not be verifying or tied to another attempt before its controls appear. This branch does not change the browser runtime or establish that a frozen session has been repaired.

## 3B. Inbox document review, feedback and receipts

### A. Which version opens

[visibleDocumentReview](../apps/server/src/repos/request-reviews.ts) now returns the attempt ID alongside the thread and task. The [work product contract](../packages/shared/src/api/work-products.ts) can carry that ID and the revision. [documentReviewHref](../apps/web/src/lib/document-review-href.ts) always selects the thread in All. When an attempt is available it adds both attempt and revision. Without it the link selects a conversation, avoiding a false claim that the URL pins a particular version.

| Entry | What the reviewer sees | What must stay separate |
|---|---|---|
| First plan in a system notice | The whole body inline, with a way to expand. The decision text follows when the body matches the structured proposal | The already-agreed goal is supporting context. Proposal history belongs to the prior-decision case |
| Primary document with text | Title, a short opening and the version to review. A long note cannot push the work off the first screen | When the active review is document-first Markdown without a preview or asset, the reader owns the decision |
| Agent cover note | The agent's own words can appear above the reviewed body inside the reader | Editing or searching the document must not alter or search the cover note. The note cannot redefine authorization |
| Supporting evidence, asset or separate shared reference | Expose the appropriate preview or attachment and retain a separate path to supporting material | A reference is not the approved document. Missing required evidence disables approval |
| Earlier attempt | Preserve the historical version and applicable receipt | An older link cannot silently acquire the current attempt's controls |

The [reader](../apps/web/src/components/inbox/document-reader.tsx) considers up to 12,000 characters for its preview. A reviewed document can use the same preferred opening as Home. It avoids repeating that paragraph when it already appears in the message. Other fallbacks include section headings or the first text. The short card limits the excerpt to 320 characters and three visible lines. These are preview limits only. A plan in inline mode renders its body as Markdown. The expanded dialog uses the viewport on small screens. Earlier and current content, review version, destination and footer actions have distinct positions.

### B. Navigating and editing without changing the evidence

The reader tracks rendered second- and third-level headings, skips a duplicate title and observes content changes. A jump focuses the live element before scrolling. Swapping the article for the editor removes obsolete targets. For custom review content with at least three headings, find operates inside the rendered review body. [DocumentFind](../apps/web/src/components/inbox/document-find.tsx) joins adjacent text fragments within a block so formatting does not split a match. It escapes the query for literal, case-insensitive Unicode matching and does not concatenate unrelated paragraphs. A DOM range highlights the current hit where supported. Navigation scrolls the reader, and cleanup removes the highlight. Escape with a populated search field does not close the entire dialog.

[Inline document review](../apps/web/src/components/review/inline-document-review.tsx) distinguishes reading, editing and choosing a passage. The editor tells the reader which version the private draft came from. A selected passage can carry a comment without retyping the passage into the message. The document body is marked separately from the covering message so search and review offsets do not include delivery terms.

### C. Feedback is a different write from approval

[ReviewActions](../apps/web/src/components/inbox/review-feedback.tsx) uses the current attempt, revision or document decision version and the reader's permissions. These conditions are deliberately narrower than the plain approval composer.

1. With an approvable version and no draft, show the appropriate approval and a way to reply. When approval is unavailable, expose the feedback form if the owner can send. Show the unsent comment count and indicate whether edits are included.
2. When comments exist, give the reply path visual priority. A comments-only request can call the editor's revision request without requiring a second written explanation. With a typed draft, the form sends feedback together with applicable editor state. A nonempty feedback draft blocks the competing approval. Edited approval has its own label.
3. The feedback write uses `intent: feedback` and binds the expected attempt and displayed material. A change to the attempt, revision or shown document makes the draft stale. The owner can explicitly reuse it on the new review. A changed editor submission gets a new delivery key. The feedback hook also attempts to recover an older request draft against its original message, leaving the original intact if migration fails.
4. A success callback belongs to the reader that sent the request. A slow response must not close a subsequently reopened reader. A pinned link matching the delivered feedback, attempt and revision can show the sent text, recipient and return link while the team owes a response.

### D. What remains after approval or refusal

The thread finds the original reviewed message through the receipt's attempt ID. A matching accepted document with the same receipt revision gets an approved-version link. An identical document already displayed on the earlier turn is not repeated in the approval receipt. The comparison checks revision and body and excludes preview-only material. A refused item can have a decision title without being treated as approved.

A system-posted North Star or plan can expose `acceptedSubject` only when both the bound interaction and message attempt are accepted. The UI can show the original proposal after the live interaction disappears. It must not fetch the team's present-day goal and present that as the decision history. Superseded plan attempts must not inherit a new proposal body from a reused interaction.

For a pinned approved document, the receipt checks the current product, stopped state, owner delivery operation, latest deliverable revision and delivery decision. If those identities do not agree, it falls back to the historical receipt. When they agree, an authorized item can say preparation is underway. A matching outcome can show that publication still needs confirmation or that confirmation is saved. [MailDecision](../apps/web/src/components/inbox/mail-decision.tsx) sends the separate publication item to the approved work, adding the revision query parameter when present. This opens the work for confirmation without recreating the approval.

[Rule holds](../apps/server/src/services/rule-holds.ts) and the [shared action labels](../packages/shared/src/api/interactions.ts) distinguish manual delivery, upload of a draft, externally authorized publication and ordinary movement to a stage. An owner handoff explicitly says approval will not publish. A destination and account are relevant to an external operation. The owner is not an external account. If the authoritative operation is missing, the client must preserve the applicable stage or review fallback rather than infer permission from a filename, agent promise or stage name.

### E. Specific regression checks and limitations

| Scenario | Code or evidence to inspect | Failure signature |
|---|---|---|
| New mail arrives while another item is open | [Centralized Inbox journey](../apps/web/e2e/centralized-inbox.spec.ts) and [mailbox selection](../apps/web/src/components/inbox/mailbox-page.tsx) | Focus switches without the owner choosing a filter |
| Owner requests changes and receives a replacement | [Thread tests](../apps/web/test/components/inbox/request-thread.test.tsx) and [reconciliation tests](../apps/server/test/services/reconcile-request-threads.test.ts) | New decision still says waiting, or a stale reply submits to it |
| Goal schedule changes before acceptance | [Goal tests](../apps/server/test/services/goals.test.ts) and [task interaction tests](../apps/web/test/components/tasks/interaction-card.test.tsx) | The message omits the schedule or repeats a full second target card |
| A plan has hires and manual delivery | [Notice tests](../apps/server/test/services/plan-notice.test.ts) and [plan rendering](../apps/web/test/components/business-functions/plan.test.tsx) | The plan body is hidden, authorization differs from the reader or optional context dominates |
| Search, edit, comment and reopen | [Reader tests](../apps/web/test/components/inbox/document-reader.test.tsx), [comment tests](../apps/web/test/components/inbox/review-comments.test.tsx), [editor tests](../apps/web/test/components/review/inline-document-review.test.tsx) and [browser journey](../apps/web/e2e/inline-document-review.spec.ts) | Search includes the cover note, headings target missing nodes or a comment requires duplicate entry |
| Select a tool or handle a browser request | [Connection panel](../apps/web/src/components/tasks/connect-panel.tsx), [connection tests](../apps/web/test/components/tasks/connect-panel.test.tsx) | The first of multiple unchosen tools is assumed, or an old browser action appears on a new attempt |
| Approve for manual delivery, then record publication | [Editorial browser journey](../apps/web/e2e/seo-article.spec.ts) and [delivery service journey](../apps/server/test/services/work-product-review-delivery-journey.test.ts) | Approval claims publication, a second approval opens or the wrong revision is linked |

**Documentation recheck.** Eight targeted server suites passed 190 tests. The selected web run passed 199 of 200 tests. The failing team-page test at `plan.test.tsx:475` repeated in isolation. It queries a region whose accessible name matches “plan”. The rendered region is named “Example channel” and contains “Read the plan” with the expected URL. This is a mismatch between the test and the region label. It does not establish a missing link. The run also logged a React list-key warning in PlanDocument. The Inbox suites passed. The browser journeys referenced here were inspected as specifications, not rerun in this documentation pass.

## 4. From a draft to delivery

**Failure.** A research task could look like the finished work. The reader could review a version in one place and see controls for another elsewhere. Approval could also imply external publication even though the owner still needed to deliver the work.

The [work-product read model](../apps/server/src/repos/work-product-reads.ts) prefers the deliverable title where available. Work in preparation keeps the current task visible. The work-product contract carries optional revision status and pending review identifiers. The [document reader](../apps/web/src/components/inbox/document-reader.tsx), [inline review](../apps/web/src/components/review/inline-document-review.tsx) and [work page](../apps/web/src/components/work-products/work-product-page.tsx) share the reviewed document context. Search highlights and inline comments support close reading. The linked version carries the approval action. The Inbox can preview the opening without requiring the owner to approve from a summary.

### Authority and task transitions

| State | Behavior | Boundary |
|---|---|---|
| Internal terminal stage | Completing the qualifying owned terminal task can finish work without a next edge | Internal completion alone cannot imply an external send |
| Stage advances to another agent | If the move opens a new agent assignment in a different stage, skip the redundant filer wake | Preserve the normal filer wake when that condition does not hold |
| Manual handoff approved | Record approval for manual delivery and allow the preparatory work to finish | The owner still has to deliver or confirm the result |
| Draft upload or publication | Derive the operation label and destination from the bound scope | A promise in authored prose cannot expand authorization |
| Owner confirmation due | Project a publication row into the owner's Inbox and link to approved work | No second approval thread or agent authorship run |

[delivery-scope.ts](../apps/server/src/services/delivery-scope.ts) matches the accepted plan revision, current policy ID, owner actor and manual handoff operation. The pipeline exposes `ownerHandoffFor`. The executor passes `ownerHandoff` to the [work-product prompt](../apps/server/src/runtime/prompt/work-product.ts). These are contextual hints. Actual delivery resolves the live scope again. [tasks.ts](../apps/server/src/services/tasks.ts) makes the wake decision inside task completion.

[mailbox.ts](../apps/server/src/services/mailbox.ts) combines legacy items, request threads and owner-only publication rows. The publication projection requires an approved revision, no stop reason and an outcome permitting confirmation. Its key uses the work product ID. Reconciliation excludes this synthetic source. The work page supports entering the actual delivery time. Review an unavailable revision, a declined proposal, a superseded attempt and a confirmed publication separately.

## 5. What Home knows at each stage

[function-dashboard.ts](../apps/server/src/services/function-dashboard.ts) assembles a viewer-specific lifecycle response. [TeamDashboard](../apps/web/src/components/teams/team-dashboard.tsx) combines it with active assignments, pipeline data, layout and inventory. [FunctionKickoff](../apps/web/src/components/teams/function-kickoff.tsx) handles the early states. These are projections of several data sources, not a new persisted state machine.

| Owner question | Signal and behavior in this branch | Failure to watch for |
|---|---|---|
| Did the lead receive my request? | Before work, a plan document or a pending decision, return the viewer's own unread `introductionTaskId`. A due lead wake can set `leadQueued` | A queued wake is weaker evidence than a running assignment |
| Do I need to decide anything? | Prioritize the current request and link into Inbox | A decision can arrive while a cached view is still open |
| What happens now that I approved? | In a quiet handoff, show the opening of the accepted plan, an available lead contact, stages, owners and measures | Static configuration cannot prove operational readiness |
| Has anyone picked up my message? | Show active assignments even before the first work product. Filter the accepted planning task using `setupTaskId` | The approval ID disappears earlier than the setup task finishes |
| What has the team produced? | Show active work and completed deliverables, including internal outputs. Keep later versions distinguishable | An internal result may be complete without being published |
| Is the outcome improving? | Show observed measures, reporting dates, units and relevant comparisons | A missing reading is unknown. A single successful exercise cannot establish reliability |

### The SRE handoff that still fails

A person who just approved a plan saw **“When you accept, the team waits for your first simulated PagerDuty event in Inbox.”** The page then offered **Message Team lead**, displayed two stage owners and listed three measures. It did not state clearly that the simulation required manual input. The owner could reasonably wonder whether to wait for monitoring or provide an alert.

The server reads up to 1,500 characters of the current document only if its revision matches the accepted revision. It strips headings and extracts the first paragraph when there is no first execution, current task or pending request and a plan has been accepted. The client clamps the excerpt to four lines. The direct message action also depends on the excerpt being available, an idle team and an available lead. This protects revision integrity but makes operational guidance depend on the wording and availability of an old proposal.

**Open design requirement.** The owner needs the current trigger, who owes the next action and observable evidence of readiness. For this simulation the answer would be “Waiting for your first simulated alert. Send it to the team lead in Inbox.” A scheduled job would need its actual next run. An integration would need a verified connection or observed event before claiming monitoring is active. Absence of open tasks proves none of these.

A future implementation should resolve these facts from the configured intake, actual scheduling or connection state and current requests. When unknown, say what is known and allow contact with the lead. Keep the approved plan as reference. Do not infer a trigger from a team name, a label like “SRE”, or natural-language parsing of a plan. This branch does **not** implement that resolver.

### Refresh and inventory

The server emits organization notifications for committed hires and document revisions. The [event-to-query mapping](../apps/web/src/lib/live/event-keys.ts) invalidates relevant roster, work and lifecycle queries. This covers changes without a stage transition. While a team works, a default trend can also refetch every ten seconds. This is targeted polling, not a guarantee of immediate consistency for every screen.

[Dashboard inventory](../apps/web/src/components/teams/dashboard-inventory.tsx) and [deliverable cards](../apps/web/src/components/teams/deliverable-card.tsx) distinguish repeated records, surface terminal work and choose previews from authored text. An explicit summary can take precedence over provenance. A short status can beat a long bullet list. Adjacent findings after a table can be grouped without crossing into the next section. The default inventory filter now includes all work. The board omits filters that cannot narrow results.

**Tradeoff.** These preview rules rely on document structure and some English headings. They do not understand whether a particular number or exception is material. The complete document remains authoritative. An omitted balance in the underlying report requires an evidence and review fix, even if the preview looks good.

## 6. Results, corrections and causal claims

### Choosing and presenting a measure

[dashboard-layout.ts](../apps/server/src/services/dashboard-layout.ts) matches the active North Star's measure key before falling back to the earliest measure with a stable ID tie-break. An overview KPI must match the target when one exists. Otherwise the service can use the KPI for the chosen measure. This addresses a goal whose measure was created after the original proposal.

[Metric rendering](../apps/web/src/components/teams/function-dashboard-widgets.tsx) reserves simplified behavior for the default main reading layout, a single series, no displayed goal and no measure target. Preserve an explicit range choice. When there is little history, keep actual supporting readings visible, including observed zeroes. For a line with two to four isolated observations and no metric error, show a comparison table. Supporting measures must share the timezone and have a non-null reading on each displayed date. Include at most three supporting measures. This avoids interpolating missing days or comparing unrelated dates. Edited layouts and goal-bearing charts retain their existing behavior.

### Why Home showed 42 instead of 22

A weekly report originally recorded 20 late deliveries and a 90% on-time rate. The source was corrected to 22 late and 178 of 200 on time. The agent invented a second observation key for 22. Both keys were valid under the old revision check. Summing each key's current value produced 42. The agent stopped before revising the rate, leaving 90% on Home. The report already showed the right numbers.

| Write | Previous behavior | Behavior at the branch tip |
|---|---|---|
| Identical key, revision and values | Reuse the existing row | Still idempotent |
| Same revision with conflicting values | Conflict | Still a conflict |
| New key for a matching unscoped agent total | Independent row, potentially counted twice | Conflict identifies the existing key and next revision |
| Correct key and next revision | Append a revision | Append a revision and preserve history |
| Independent event or separately identified subject | Independent observation | Outside the new whole-period guard |

[recordWithin](../apps/server/src/services/facts.ts) applies the new guard to agent-sourced, function-level `period_total` observations with no source subject and empty dimensions. It takes a transaction-scoped advisory lock for the company and measure before the existing per-key lock. Two writers using different keys therefore cannot both pass the empty check. [currentAgentTotal](../apps/server/src/repos/facts.ts) checks company, measure, source, effective date, currency and unscoped identity. A correlated anti-join excludes superseded revisions even when a later revision moved the reporting date. The conflict gives the agent a correction path. It does not automatically rewrite the original.

**Limits.** A same-date total with a genuinely separate source needs explicit identity. This does not deduplicate historical rows, connector observations, dimensions, event streams or work-product snapshots. Multiple existing bad keys require reconciliation. The lock serializes writes across dates for the same unscoped measure. Check throughput before widening this policy. The key in the error is visible to the authorized writer.

**Replay.** In the isolated Dispatch lab, the extra test row was archived and removed to restore the pre-correction state. The agent received the corrected source figures without either observation key. Both original keys acquired revision 2. The progress API, Home and approved report agreed on 22 and 89%. The prior report remained visible. No production repair or automated cleanup was performed.

### Explaining changes

A search team overstated how many clicks a title change caused. [The private wake prompt](../apps/server/src/runtime/prompt/wake.ts) now asks the agent to distinguish observed movement from attribution immediately and preserve the measurement window. In a later 80-to-110 comparison the response explicitly left attribution unresolved. A short interval did not replace the longer baseline. This is a prompt-level improvement. No causal estimator was added, and the complete 28-day follow-up was not observed.

## 7. Why the catalog diff is so large

Agent behavior comes from shared methods, solution-specific material, tool descriptions, runtime context and the release a team actually installs. Editing one Markdown source cannot establish which instructions reached a running agent.

- [First-plan guidance](../packages/skills-catalog/skills/writing-the-first-plan/SKILL.md) asks for the first commitment, checks and timing. It discourages invented lead times, repeated discovery notes and unsupported estimates. A routine plan should not turn a recurring observation window into a delay before the first deliverable.
- [North Star guidance](../packages/skills-catalog/skills/writing-the-north-star/SKILL.md) separates the beneficiary, outcome and explicit scope from the research checklist. Review, handoff, connection and writing methods also changed. [Agent tool descriptions](../packages/agent-mcp/src/catalog.ts) explain what the tools accept and what a decision permits.
- [The custom-team template](../packages/shared/src/solutions/start-from-nothing.ts) and packaged definitions carry instructions into new teams. Later evidence can warrant a revised deliverable within the agreed scope, preserving the previous approval.
- **Function-specific exception.** Changes under [watch-competitors](../packages/skills-catalog/solutions/watch-competitors) address cadence and how to handle a competitor advantage. This is domain-specific method content. Review separately whether these changes belong in this branch given the requirement for general behavior. No shared screen should switch on that package ID.

### Package accounting against the branch point

| Added YAML | Count | Purpose |
|---|---:|---|
| `catalog-entry.yaml` | 54 | Package ID, version, definition, local skill paths or pinned library references |
| `definitions/team.yaml` | 54 | Installable team definition, identity, instructions and declared work |
| `catalog-library.yaml` | 16 | Versioned shared planning library manifests |
| Other component files | 3 | Email support, weekly topic review and production tools |
| **Total** | **127** | **70 package directories including non-YAML assets** |

Of the 127, custom team releases account for 40, competitive research for 36, planning libraries for 16 and other solutions for 35. The last 23 commits alone added 125 YAML files. Two were in the earlier commits. This explains the different counts seen during review.

[shippedPackage](../packages/skills-catalog/src/shipped-packages.ts) resolves an explicit version by exact key. Without a version it prefers the canonical publisher, rejects ambiguous aliases and selects the highest matching version using numeric ordering. For example, [start-from-nothing 1.0.20](../packages/skills-catalog/entries/hindsight/start-from-nothing-1.0.20/catalog-entry.yaml) and [watch-competitors 1.0.18](../packages/skills-catalog/entries/hindsight/watch-competitors-1.0.18/catalog-entry.yaml) reference planning skills 1.0.15 and its release digest.

**Open release decision.** The presence of a snapshot in Git does not prove it was installed or must ship. Before pruning, inventory exact package and skill references in installations, upgrade records, manifests, locks and tests. Follow transitive digest references. Compare each candidate to the previous retained version, then exercise both a fresh install and an upgrade from a pinned older package. Do not change bytes under an existing published identity. This document makes no claim that all intermediate packages are necessary.

## 8. Verification record and remaining risk

The local review recorded 22 teams across seven business functions, 513 captures and 44 findings. Some runs stopped at a failure or a specific checkpoint. They are not 22 complete passes. Agents ran locally with simulated external inputs. No real publication, customer contact, funds transfer or incident remediation was established.

| Scenario | What the owner needed | Observed evidence and limit |
|---|---|---|
| Incident response | Know whether a responder is ready and see recovery evidence | PD-704 recorded 49 seconds to acknowledge and 90 seconds to recovery. One verified recovery yielded 100%. The earlier idle handoff remains unclear |
| Editorial | Review the right draft and know who publishes | Compared revised drafts, owner delivery and receipts. No external publication was exercised |
| Search | Judge a proposal against comparable observations | An early causal overclaim prompted a new comparison. The full observation window remains open |
| Receivables | See unpaid balances separately from disputes | A first report lost a 700 balance. A corrected report and fresh ledgers retained outstanding amounts, including 1,100 less 200 yielding 900. Inspect the underlying report as well as its preview |
| Onboarding | See remaining gaps after new evidence | An earlier update required another request. A later team revised three gaps to one without a separate request for a report |
| Competitive research | Read the conclusion, verify claims and retain the approved version | The reader exposed the revised document and receipt. A post-approval measurement could lag |
| Dispatch | Reconcile weekly reports and Home | The first correction failed. The replay verified both revised values and the original report history |

The recorded regression batches included 546 web tests in 29 suites, 410 server tests in six suites and 271 shared tests in two suites. After the correction guard, 48 tests in three targeted server suites passed. Batches can overlap. These were run during implementation, not independently against every reconstructed commit. The visual review sampled six routes at 1440 × 940 and 390 × 844. Palette, typeface and working-indicator advisories remained. Automated visual checks did not catch the failed SRE handoff.

### Where to verify a change

| Invariant | First test to read | Additional check |
|---|---|---|
| A revised plan cannot be accepted through an obsolete request | [Plan service](../apps/server/test/services/plans.test.ts) | Open two clients, revise in one and submit the older decision in the other |
| Approval and feedback refer to the displayed work | [Inbox thread](../apps/web/test/components/inbox/request-thread.test.tsx) | Reopen a historical message and check the receipt and available actions |
| A handoff does not create a second approval | [Delivery journey](../apps/server/test/services/work-product-review-delivery-journey.test.ts) | Compare internal, owner-delivered and externally authorized work |
| Home responds before an artifact exists | [Dashboard service](../apps/server/test/services/function-dashboard.test.ts) and [Home](../apps/web/test/components/teams/team-dashboard.test.tsx) | Test manual input, scheduled work and an unknown connection state. Ask the owner what to do next |
| Evidence remains legible across business functions | [Deliverable cards](../apps/web/test/components/teams/deliverable-card.test.ts) and [progress](../apps/web/test/components/teams/team-progress.test.tsx) | Compare an authored summary, a table, missing data and a measured zero |
| Corrections do not double count | [Facts](../apps/server/test/services/facts.test.ts) | Race two fresh keys. Replay the winner, revise it and record independent events on the same day |
| Package references resolve | [Shipped packages](../packages/skills-catalog/test/shipped-packages.test.ts) | Compare exact-version and unversioned installs in a disposable organization |

### Integration and rollback

At review time, `origin/develop` at `068785a2e` had six commits beyond the common base. Both sides changed [solution installation](../apps/server/src/services/solutions.ts), [its tests](../apps/server/test/services/solutions.test.ts) and the [shared solutions contract](../packages/shared/src/api/solutions.ts). Check selected team naming, custom instructions and installation together during integration. Shared paths indicate review risk, not proof of a textual merge conflict.

The branch has no single rollout switch. Review contracts and consumers together. A code rollback will not unsend messages, reverse approvals, retract reports, unwind externally authorized actions or remove stored readings. Preserve accepted revision references and exact installed releases. Reconcile incorrect data through audited corrections. The isolated fixture reset described in section 6 is not a production remedy.

## 9. Commit guide

These are review groups, not proposed cherry-pick boundaries. Shared API fields, translations and package locks cross commits.

| Concern | Commit IDs in implementation order within each row |
|---|---|
| Welcome, assignment limits and measure selection | `c6079f8c5` · `67b940f3b` · `e4f9c8102` |
| One plan across tasks and early North Star revisions | `7b17e6937` · `f86e871a0` · `52add6c92` · `54a843937` |
| Separate correspondence, remove duplicate detail and keep handoffs current | `f9aff7791` · `0130ef4fb` · `7b9e581f4` · `eb65bdde9` |
| Corrected readings | `4662949cb` |
| Catalog selection, setup and plan terms | `1c8672def` · `ea88d5aaf` · `76569f7b0` |
| Delivery scope, Inbox projections and live updates | `216a21f0c` · `44a906958` · `197754544` |
| Reader, conversation and work detail | `df3864ec6` · `178440f21` · `e8b9ef9a8` |
| Home data, kickoff, trends and previews | `d97df0ce3` · `d48341c98` · `36b00189c` · `894d632d9` |
| Causal wording and shared UI copy | `265958ecb` · `8ec615143` |
| Agent instructions, domain-specific changes and catalog checks | `95ce62949` · `e1d36006f` · `c45f0b2b9` |
| Planning, custom team, competitor and other package snapshots | `c9b1f9c19` · `f830f2ac8` · `529846a17` · `bc6f6a31c` |

To reproduce the comparison from the repository root, use the pinned commits so the document itself stays outside the implementation diff.

```sh
git log --reverse --oneline 46a9a478f..bc6f6a31c
git diff --stat 46a9a478f bc6f6a31c -- . ':(exclude)packages/skills-catalog/entries/**'
git diff --shortstat 46a9a478f bc6f6a31c -- packages/skills-catalog/entries
git diff --name-status 46a9a478f bc6f6a31c -- '*.yaml' '*.yml'
git show d48341c98 -- apps/web/src/components/teams
```

## 10. Branch coverage and Inbox history

This appendix separates what changed during the initial iterations from what remained in the final implementation. A file appearing in several commits can contain corrections to an earlier approach.

### First eleven commits, including changes later superseded

| Commit | Why the owner saw a difference | What to check at the tip |
|---|---|---|
| `c6079f8c5` | The instant greeting lacked the submitted assignment | Compare entered text with the opening private message, including an instructions-only form |
| `67b940f3b` | A constraint on a particular assignment could be interpreted as a request to establish a standing rule | Check custom-team agent guidance and executor fixtures before attributing a new approval to the UI |
| `e4f9c8102` | The agent needed to know which proposed measure drives the trend | Compare the tool description with actual layout selection in section 6 |
| `7b17e6937` | Replanning from another task could leave two approvals | One live request, superseded attempts and a revision check at acceptance |
| `f86e871a0` | A structured North Star could be restated by a separate Inbox author | Skip redundant authorship when structured rendering is available, keeping a notice for other surfaces |
| `52add6c92` | Proposal prose mixed the outcome with the agent's internal checklist | Inspect the authoring instructions as well as the visible renderer |
| `54a843937` | The question and proposed goal were visually indistinguishable | A separate adoption or replacement question precedes the actual terms |
| `f9aff7791` | Competing choices and repeated proposal text obscured the decision | Plain approvals share a field. Typed text requires an explicit intent |
| `0130ef4fb` | A disclosure for the same message added another step | The current proposal is directly readable. Separate evidence can still be opened |
| `7b9e581f4` | Optional asks, generic labels, tool defaults and queue state distracted from the first decision | Check original-task navigation, visible attribution, connection selection and the waiting lane together. The board omits its waiting override during an optimistic move |
| `eb65bdde9` | New terms and an old action could coexist. Completing a stage could also wake two agents | Check refreshed scheduled terms, renewed attempts and the condition that suppresses the extra wake |

### File inventory

Each non-package row below links to the source and lists every implementation commit that touched the path. The section column identifies where to review the behavior. Counts describe the net diff against the base. This is a coverage index, not a claim that every file was independently tested. For one path, use `git diff 46a9a478f bc6f6a31c -- 'path'`. For an intermediate change, use `git show <commit> -- 'path'` instead.

### apps/web/src/components/inbox

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`agent-label.ts`](../apps/web/src/components/inbox/agent-label.ts) | 3A | +6 / −0 | `178440f21` |
| [`document-find.tsx`](../apps/web/src/components/inbox/document-find.tsx) | 3B, 4 | +77 / −0 | `df3864ec6` |
| [`document-reader.tsx`](../apps/web/src/components/inbox/document-reader.tsx) | 3B, 4 | +68 / −16 | `df3864ec6` |
| [`mail-conversation.tsx`](../apps/web/src/components/inbox/mail-conversation.tsx) | 3A | +24 / −6 | `178440f21` |
| [`mail-decision.tsx`](../apps/web/src/components/inbox/mail-decision.tsx) | 3B, 4 | +5 / −0 | `178440f21` |
| [`mailbox-page.tsx`](../apps/web/src/components/inbox/mailbox-page.tsx) | 3A | +25 / −11 | `7b9e581f4` · `178440f21` |
| [`new-message.tsx`](../apps/web/src/components/inbox/new-message.tsx) | 3A | +8 / −7 | `178440f21` |
| [`request-thread.tsx`](../apps/web/src/components/inbox/request-thread.tsx) | 3A, 3B | +201 / −47 | `f86e871a0` · `54a843937` · `f9aff7791` · `0130ef4fb` · `7b9e581f4` · `eb65bdde9` · `178440f21` |
| [`review-feedback.tsx`](../apps/web/src/components/inbox/review-feedback.tsx) | 3B, 4 | +33 / −9 | `df3864ec6` |
| [`thread-message.tsx`](../apps/web/src/components/inbox/thread-message.tsx) | 3A | +2 / −2 | `7b9e581f4` |

### apps/server/src

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`app.ts`](../apps/server/src/app.ts) | 3A | +1 / −1 | `44a906958` |
| [`repos/facts.ts`](../apps/server/src/repos/facts.ts) | 6 | +14 / −0 | `4662949cb` |
| [`repos/function-of-task.ts`](../apps/server/src/repos/function-of-task.ts) | 4 | +4 / −0 | `216a21f0c` |
| [`repos/interactions.ts`](../apps/server/src/repos/interactions.ts) | 3, 3A | +10 / −0 | `7b17e6937` |
| [`repos/organization-notify.ts`](../apps/server/src/repos/organization-notify.ts) | 5, 6 | +3 / −1 | `197754544` |
| [`repos/request-reviews.ts`](../apps/server/src/repos/request-reviews.ts) | 3B, 4 | +1 / −1 | `44a906958` |
| [`repos/request-threads.ts`](../apps/server/src/repos/request-threads.ts) | 3A, 3B | +60 / −8 | `7b17e6937` · `7b9e581f4` · `44a906958` |
| [`repos/work-product-reads.ts`](../apps/server/src/repos/work-product-reads.ts) | 4 | +17 / −1 | `44a906958` |
| [`routes/improvements.ts`](../apps/server/src/routes/improvements.ts) | 3, 3A | +1 / −1 | `7b9e581f4` |
| [`runtime/executor.ts`](../apps/server/src/runtime/executor.ts) | 4 | +5 / −1 | `216a21f0c` |
| [`runtime/prompt/types.ts`](../apps/server/src/runtime/prompt/types.ts) | 4 | +1 / −0 | `216a21f0c` |
| [`runtime/prompt/wake.ts`](../apps/server/src/runtime/prompt/wake.ts) | 6 | +1 / −1 | `265958ecb` |
| [`runtime/prompt/work-product.ts`](../apps/server/src/runtime/prompt/work-product.ts) | 4 | +4 / −1 | `216a21f0c` |
| [`services/agent-api.ts`](../apps/server/src/services/agent-api.ts) | 5, 6 | +2 / −0 | `197754544` |
| [`services/agents.ts`](../apps/server/src/services/agents.ts) | 5, 6 | +6 / −1 | `197754544` |
| [`services/dashboard-layout.ts`](../apps/server/src/services/dashboard-layout.ts) | 6 | +6 / −3 | `d97df0ce3` |
| [`services/delivery-scope.ts`](../apps/server/src/services/delivery-scope.ts) | 4 | +31 / −3 | `216a21f0c` |
| [`services/facts.ts`](../apps/server/src/services/facts.ts) | 6 | +13 / −0 | `4662949cb` |
| [`services/function-dashboard.ts`](../apps/server/src/services/function-dashboard.ts) | 5, 6 | +34 / −3 | `d97df0ce3` |
| [`services/held-acts.ts`](../apps/server/src/services/held-acts.ts) | 3, 3A | +55 / −16 | `7b9e581f4` · `eb65bdde9` · `ea88d5aaf` |
| [`services/improvements.ts`](../apps/server/src/services/improvements.ts) | 3, 3A | +7 / −1 | `7b9e581f4` |
| [`services/interactions.ts`](../apps/server/src/services/interactions.ts) | 3, 3A | +42 / −8 | `7b17e6937` · `7b9e581f4` · `eb65bdde9` · `44a906958` |
| [`services/mailbox.ts`](../apps/server/src/services/mailbox.ts) | 3A | +25 / −4 | `44a906958` |
| [`services/north-stars.ts`](../apps/server/src/services/north-stars.ts) | 3, 3A | +13 / −1 | `7b9e581f4` |
| [`services/organization-events.ts`](../apps/server/src/services/organization-events.ts) | 5, 6 | +19 / −1 | `197754544` |
| [`services/plans.ts`](../apps/server/src/services/plans.ts) | 3, 3A | +74 / −33 | `7b17e6937` · `eb65bdde9` · `76569f7b0` |
| [`services/reconcile-request-threads.ts`](../apps/server/src/services/reconcile-request-threads.ts) | 3, 3A | +12 / −4 | `f86e871a0` · `7b9e581f4` · `eb65bdde9` · `44a906958` |
| [`services/request-thread-notices.ts`](../apps/server/src/services/request-thread-notices.ts) | 3, 3A | +36 / −2 | `7b9e581f4` · `eb65bdde9` · `76569f7b0` |
| [`services/rule-holds.ts`](../apps/server/src/services/rule-holds.ts) | 3B, 4 | +8 / −3 | `eb65bdde9` · `44a906958` |
| [`services/schedule.ts`](../apps/server/src/services/schedule.ts) | 3A, 4 | +1 / −1 | `216a21f0c` |
| [`services/solutions.ts`](../apps/server/src/services/solutions.ts) | 2, 3A | +18 / −8 | `c6079f8c5` · `ea88d5aaf` |
| [`services/tasks.ts`](../apps/server/src/services/tasks.ts) | 2, 4 | +12 / −8 | `eb65bdde9` · `ea88d5aaf` |
| [`services/team-setup.ts`](../apps/server/src/services/team-setup.ts) | 4 | +7 / −2 | `216a21f0c` |
| [`services/triggered-tasks.ts`](../apps/server/src/services/triggered-tasks.ts) | 2, 3A | +13 / −0 | `ea88d5aaf` |
| [`services/waiting.ts`](../apps/server/src/services/waiting.ts) | 3, 3A | +1 / −0 | `76569f7b0` |
| [`services/work-products.ts`](../apps/server/src/services/work-products.ts) | 4 | +1 / −0 | `216a21f0c` |

### apps/server/test

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`repos/function-of-task.test.ts`](../apps/server/test/repos/function-of-task.test.ts) | 4 | +4 / −0 | `216a21f0c` |
| [`routes/business-functions.test.ts`](../apps/server/test/routes/business-functions.test.ts) | 5, 6 | +14 / −0 | `76569f7b0` |
| [`routes/claude-live.test.ts`](../apps/server/test/routes/claude-live.test.ts) | 3A, 4 | +3 / −1 | `eb65bdde9` |
| [`routes/function-dashboard-layout.test.ts`](../apps/server/test/routes/function-dashboard-layout.test.ts) | 5, 6 | +15 / −2 | `d97df0ce3` |
| [`routes/organization-events.test.ts`](../apps/server/test/routes/organization-events.test.ts) | 5, 6 | +12 / −0 | `197754544` |
| [`routes/outcome.test.ts`](../apps/server/test/routes/outcome.test.ts) | 3A, 4 | +47 / −4 | `f86e871a0` · `7b9e581f4` · `216a21f0c` |
| [`runtime/executor.test.ts`](../apps/server/test/runtime/executor.test.ts) | 2, 7 | +16 / −3 | `67b940f3b` |
| [`runtime/prompt/allowed-text.ts`](../apps/server/test/runtime/prompt/allowed-text.ts) | 4 | +2 / −0 | `216a21f0c` |
| [`runtime/prompt/wake.test.ts`](../apps/server/test/runtime/prompt/wake.test.ts) | 6 | +9 / −0 | `265958ecb` |
| [`runtime/prompt/work-product.test.ts`](../apps/server/test/runtime/prompt/work-product.test.ts) | 4 | +25 / −0 | `216a21f0c` |
| [`services/facts.test.ts`](../apps/server/test/services/facts.test.ts) | 6 | +17 / −0 | `4662949cb` |
| [`services/function-dashboard.test.ts`](../apps/server/test/services/function-dashboard.test.ts) | 5, 6 | +1 / −1 | `d97df0ce3` |
| [`services/goals.test.ts`](../apps/server/test/services/goals.test.ts) | 3, 3A | +21 / −4 | `eb65bdde9` · `76569f7b0` |
| [`services/improvements.test.ts`](../apps/server/test/services/improvements.test.ts) | 3, 3A | +27 / −3 | `7b9e581f4` |
| [`services/plan-notice.test.ts`](../apps/server/test/services/plan-notice.test.ts) | 3, 3A | +26 / −0 | `76569f7b0` |
| [`services/plans.test.ts`](../apps/server/test/services/plans.test.ts) | 3, 3A | +143 / −3 | `7b17e6937` · `eb65bdde9` · `76569f7b0` |
| [`services/reconcile-request-threads.test.ts`](../apps/server/test/services/reconcile-request-threads.test.ts) | 3, 3A | +1 / −1 | `44a906958` |
| [`services/schedule.test.ts`](../apps/server/test/services/schedule.test.ts) | 3A, 4 | +11 / −1 | `216a21f0c` |
| [`services/solutions.test.ts`](../apps/server/test/services/solutions.test.ts) | 2, 3A | +73 / −4 | `c6079f8c5` · `ea88d5aaf` |
| [`services/stage-moves.test.ts`](../apps/server/test/services/stage-moves.test.ts) | 4 | +14 / −0 | `eb65bdde9` |
| [`services/waiting-reading.test.ts`](../apps/server/test/services/waiting-reading.test.ts) | 3, 3A | +6 / −0 | `76569f7b0` |
| [`services/work-outcomes.test.ts`](../apps/server/test/services/work-outcomes.test.ts) | 4 | +12 / −0 | `216a21f0c` |
| [`services/work-product-review-delivery-journey.test.ts`](../apps/server/test/services/work-product-review-delivery-journey.test.ts) | 4 | +2 / −0 | `216a21f0c` |
| [`services/work-products.test.ts`](../apps/server/test/services/work-products.test.ts) | 4 | +1 / −1 | `216a21f0c` |

### apps/web/e2e

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`centralized-inbox.spec.ts`](../apps/web/e2e/centralized-inbox.spec.ts) | 3A | +4 / −1 | `178440f21` |
| [`inline-document-review.spec.ts`](../apps/web/e2e/inline-document-review.spec.ts) | 3B, 4 | +1 / −0 | `df3864ec6` |
| [`seo-article.spec.ts`](../apps/web/e2e/seo-article.spec.ts) | 3B, 4 | +2 / −2 | `e8b9ef9a8` |

### apps/web/src

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`app/[locale]/c/[slug]/work/[id]/page.tsx`](../apps/web/src/app/[locale]/c/[slug]/work/[id]/page.tsx) | 3B, 4 | +3 / −3 | `df3864ec6` |
| [`app/globals.css`](../apps/web/src/app/globals.css) | 3B, 4 | +5 / −0 | `df3864ec6` |
| [`components/business-functions/plan-subject.tsx`](../apps/web/src/components/business-functions/plan-subject.tsx) | 3, 3A | +12 / −5 | `76569f7b0` |
| [`components/catalog/catalog-page.tsx`](../apps/web/src/components/catalog/catalog-page.tsx) | 2, 3A | +6 / −5 | `1c8672def` |
| [`components/catalog/runs-on.tsx`](../apps/web/src/components/catalog/runs-on.tsx) | 2, 3A | +2 / −2 | `1c8672def` |
| [`components/catalog/search.ts`](../apps/web/src/components/catalog/search.ts) | 2, 3A | +2 / −2 | `1c8672def` |
| [`components/catalog/solution-detail.module.css`](../apps/web/src/components/catalog/solution-detail.module.css) | 2, 3A | +7 / −6 | `1c8672def` |
| [`components/catalog/solution-detail.tsx`](../apps/web/src/components/catalog/solution-detail.tsx) | 2, 3A | +34 / −14 | `1c8672def` |
| [`components/catalog/start-form.tsx`](../apps/web/src/components/catalog/start-form.tsx) | 2, 3A | +7 / −6 | `1c8672def` |
| [`components/catalog/team-choice.tsx`](../apps/web/src/components/catalog/team-choice.tsx) | 2, 3A | +4 / −1 | `1c8672def` |
| [`components/organization-events.tsx`](../apps/web/src/components/organization-events.tsx) | 5, 6 | +39 / −4 | `197754544` |
| [`components/review/inline-document-review.tsx`](../apps/web/src/components/review/inline-document-review.tsx) | 3B, 4 | +52 / −12 | `df3864ec6` |
| [`components/shell/team-rail.tsx`](../apps/web/src/components/shell/team-rail.tsx) | 5, 6 | +5 / −3 | `197754544` |
| [`components/tasks/comment-composer.tsx`](../apps/web/src/components/tasks/comment-composer.tsx) | 3B, 4 | +2 / −2 | `df3864ec6` |
| [`components/tasks/connect-panel.tsx`](../apps/web/src/components/tasks/connect-panel.tsx) | 2, 3A | +3 / −2 | `7b9e581f4` |
| [`components/tasks/interaction-card.tsx`](../apps/web/src/components/tasks/interaction-card.tsx) | 3, 3A | +9 / −0 | `178440f21` |
| [`components/tasks/request-subject.tsx`](../apps/web/src/components/tasks/request-subject.tsx) | 3, 3A | +26 / −5 | `f9aff7791` · `178440f21` |
| [`components/tasks/task-conversation.tsx`](../apps/web/src/components/tasks/task-conversation.tsx) | 2, 3A | +13 / −3 | `178440f21` |
| [`components/tasks/task-page.tsx`](../apps/web/src/components/tasks/task-page.tsx) | 2, 3A | +1 / −1 | `178440f21` |
| [`components/teams/board-lanes.ts`](../apps/web/src/components/teams/board-lanes.ts) | 2, 3A | +2 / −1 | `7b9e581f4` |
| [`components/teams/dashboard-inventory.tsx`](../apps/web/src/components/teams/dashboard-inventory.tsx) | 5, 6 | +69 / −12 | `894d632d9` |
| [`components/teams/dashboard-trend.tsx`](../apps/web/src/components/teams/dashboard-trend.tsx) | 6 | +1 / −1 | `36b00189c` |
| [`components/teams/deliverable-card.tsx`](../apps/web/src/components/teams/deliverable-card.tsx) | 5, 6 | +62 / −2 | `894d632d9` |
| [`components/teams/function-dashboard-widgets.tsx`](../apps/web/src/components/teams/function-dashboard-widgets.tsx) | 6 | +127 / −24 | `36b00189c` |
| [`components/teams/function-kickoff.tsx`](../apps/web/src/components/teams/function-kickoff.tsx) | 5, 6 | +131 / −27 | `7b9e581f4` · `d48341c98` |
| [`components/teams/next-action.tsx`](../apps/web/src/components/teams/next-action.tsx) | 5, 6 | +5 / −3 | `d48341c98` |
| [`components/teams/task-board-page.tsx`](../apps/web/src/components/teams/task-board-page.tsx) | 2, 3A | +5 / −2 | `7b9e581f4` |
| [`components/teams/team-dashboard.tsx`](../apps/web/src/components/teams/team-dashboard.tsx) | 5, 6 | +58 / −12 | `d48341c98` |
| [`components/teams/team-deliverables.tsx`](../apps/web/src/components/teams/team-deliverables.tsx) | 5, 6 | +3 / −2 | `894d632d9` |
| [`components/teams/why-nothing-runs.tsx`](../apps/web/src/components/teams/why-nothing-runs.tsx) | 5, 6 | +3 / −2 | `d48341c98` |
| [`components/teams/work-board-page.tsx`](../apps/web/src/components/teams/work-board-page.tsx) | 5, 6 | +31 / −21 | `894d632d9` |
| [`components/teams/work-board.ts`](../apps/web/src/components/teams/work-board.ts) | 5, 6 | +8 / −1 | `894d632d9` |
| [`components/work-products/sent-out-card.tsx`](../apps/web/src/components/work-products/sent-out-card.tsx) | 4 | +6 / −4 | `e8b9ef9a8` |
| [`components/work-products/work-memory-receipt.tsx`](../apps/web/src/components/work-products/work-memory-receipt.tsx) | 4 | +19 / −7 | `e8b9ef9a8` |
| [`components/work-products/work-product-deliverable.tsx`](../apps/web/src/components/work-products/work-product-deliverable.tsx) | 4 | +33 / −12 | `e8b9ef9a8` |
| [`components/work-products/work-product-page.tsx`](../apps/web/src/components/work-products/work-product-page.tsx) | 4 | +136 / −43 | `e8b9ef9a8` |
| [`lib/api/business-functions.ts`](../apps/web/src/lib/api/business-functions.ts) | 5, 6 | +1 / −1 | `d97df0ce3` |
| [`lib/api/keys.ts`](../apps/web/src/lib/api/keys.ts) | 5, 6 | +1 / −0 | `197754544` |
| [`lib/api/solutions.ts`](../apps/web/src/lib/api/solutions.ts) | 2, 3A | +1 / −1 | `ea88d5aaf` |
| [`lib/api/work-products.ts`](../apps/web/src/lib/api/work-products.ts) | 4 | +1 / −1 | `216a21f0c` |
| [`lib/document-review-href.ts`](../apps/web/src/lib/document-review-href.ts) | 3B, 4 | +10 / −0 | `df3864ec6` |
| [`lib/live/event-keys.ts`](../apps/web/src/lib/live/event-keys.ts) | 5, 6 | +5 / −1 | `197754544` |
| [`messages/en.json`](../apps/web/src/messages/en.json) | 2–6 | +86 / −11 | `f86e871a0` · `54a843937` · `f9aff7791` · `0130ef4fb` · `7b9e581f4` · `8ec615143` |

### apps/web/test

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`components/business-functions/plan.test.tsx`](../apps/web/test/components/business-functions/plan.test.tsx) | 3, 3A | +13 / −0 | `76569f7b0` |
| [`components/catalog/catalog-page.test.tsx`](../apps/web/test/components/catalog/catalog-page.test.tsx) | 2, 3A | +22 / −0 | `1c8672def` |
| [`components/catalog/solution-detail.test.tsx`](../apps/web/test/components/catalog/solution-detail.test.tsx) | 2, 3A | +22 / −3 | `1c8672def` |
| [`components/inbox/document-reader.test.tsx`](../apps/web/test/components/inbox/document-reader.test.tsx) | 3B, 4 | +57 / −0 | `df3864ec6` |
| [`components/inbox/request-thread.test.tsx`](../apps/web/test/components/inbox/request-thread.test.tsx) | 3A, 3B | +296 / −8 | `f86e871a0` · `54a843937` · `f9aff7791` · `0130ef4fb` · `7b9e581f4` · `eb65bdde9` · `178440f21` |
| [`components/inbox/review-comments.test.tsx`](../apps/web/test/components/inbox/review-comments.test.tsx) | 3B, 4 | +51 / −0 | `df3864ec6` |
| [`components/organization-events.test.tsx`](../apps/web/test/components/organization-events.test.tsx) | 5, 6 | +68 / −0 | `197754544` |
| [`components/review/inline-document-review.test.tsx`](../apps/web/test/components/review/inline-document-review.test.tsx) | 3B, 4 | +17 / −0 | `df3864ec6` |
| [`components/shell/sidebar.test.tsx`](../apps/web/test/components/shell/sidebar.test.tsx) | 5, 6 | +8 / −0 | `197754544` |
| [`components/tasks/connect-panel.test.tsx`](../apps/web/test/components/tasks/connect-panel.test.tsx) | 2, 3A | +9 / −0 | `7b9e581f4` |
| [`components/tasks/interaction-card.test.tsx`](../apps/web/test/components/tasks/interaction-card.test.tsx) | 3, 3A | +11 / −0 | `178440f21` |
| [`components/tasks/task-page.test.tsx`](../apps/web/test/components/tasks/task-page.test.tsx) | 2, 3A | +12 / −0 | `178440f21` |
| [`components/teams/board-lanes.test.ts`](../apps/web/test/components/teams/board-lanes.test.ts) | 2, 3A | +6 / −0 | `7b9e581f4` |
| [`components/teams/deliverable-card.test.ts`](../apps/web/test/components/teams/deliverable-card.test.ts) | 5, 6 | +38 / −0 | `894d632d9` |
| [`components/teams/published-work-page.test.tsx`](../apps/web/test/components/teams/published-work-page.test.tsx) | 5, 6 | +3 / −4 | `894d632d9` |
| [`components/teams/team-dashboard.test.tsx`](../apps/web/test/components/teams/team-dashboard.test.tsx) | 5, 6 | +253 / −4 | `7b9e581f4` · `d48341c98` |
| [`components/teams/team-progress.test.tsx`](../apps/web/test/components/teams/team-progress.test.tsx) | 6 | +147 / −0 | `36b00189c` |
| [`components/teams/work-board-page.test.tsx`](../apps/web/test/components/teams/work-board-page.test.tsx) | 5, 6 | +25 / −6 | `894d632d9` |
| [`components/teams/work-board.test.ts`](../apps/web/test/components/teams/work-board.test.ts) | 5, 6 | +8 / −0 | `894d632d9` |
| [`components/work-products/work-memory-receipt.test.tsx`](../apps/web/test/components/work-products/work-memory-receipt.test.tsx) | 4 | +29 / −4 | `e8b9ef9a8` |
| [`components/work-products/work-product-page.test.tsx`](../apps/web/test/components/work-products/work-product-page.test.tsx) | 4 | +71 / −5 | `e8b9ef9a8` |
| [`lib/live/event-keys.test.ts`](../apps/web/test/lib/live/event-keys.test.ts) | 5, 6 | +17 / −0 | `197754544` |

### packages/agent-mcp

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`src/catalog.ts`](../packages/agent-mcp/src/catalog.ts) | 2, 7 | +21 / −15 | `e4f9c8102` · `52add6c92` · `7b9e581f4` · `eb65bdde9` · `216a21f0c` |
| [`test/catalog.test.ts`](../packages/agent-mcp/test/catalog.test.ts) | 2, 7 | +30 / −16 | `e4f9c8102` · `52add6c92` · `7b9e581f4` · `eb65bdde9` · `216a21f0c` |

### packages/shared

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`src/api/business-functions.ts`](../packages/shared/src/api/business-functions.ts) | 5, 6 | +5 / −0 | `d97df0ce3` |
| [`src/api/interactions.ts`](../packages/shared/src/api/interactions.ts) | 3, 3A | +7 / −1 | `eb65bdde9` · `44a906958` |
| [`src/api/mailbox.ts`](../packages/shared/src/api/mailbox.ts) | 3A | +9 / −0 | `7b9e581f4` · `44a906958` |
| [`src/api/organization-events.ts`](../packages/shared/src/api/organization-events.ts) | 5, 6 | +4 / −1 | `197754544` |
| [`src/api/solutions.ts`](../packages/shared/src/api/solutions.ts) | 2, 3A | +6 / −0 | `ea88d5aaf` |
| [`src/api/stages.ts`](../packages/shared/src/api/stages.ts) | 4 | +2 / −0 | `216a21f0c` |
| [`src/api/tasks.ts`](../packages/shared/src/api/tasks.ts) | 2, 4 | +1 / −1 | `ea88d5aaf` |
| [`src/api/waiting.ts`](../packages/shared/src/api/waiting.ts) | 3, 3A | +1 / −1 | `76569f7b0` |
| [`src/api/work-products.ts`](../packages/shared/src/api/work-products.ts) | 4 | +3 / −2 | `216a21f0c` |
| [`src/dashboard-preset.ts`](../packages/shared/src/dashboard-preset.ts) | 5, 6 | +1 / −1 | `d97df0ce3` |
| [`src/solutions/start-from-nothing.ts`](../packages/shared/src/solutions/start-from-nothing.ts) | 2, 7 | +1 / −1 | `67b940f3b` · `95ce62949` |
| [`src/solutions/watch-competitors.ts`](../packages/shared/src/solutions/watch-competitors.ts) | 2, 7 | +1 / −1 | `e1d36006f` |
| [`test/api/function-dashboard.test.ts`](../packages/shared/test/api/function-dashboard.test.ts) | 5, 6 | +7 / −0 | `d97df0ce3` |
| [`test/solutions/the-twelve.test.ts`](../packages/shared/test/solutions/the-twelve.test.ts) | 2, 3A | +16 / −2 | `ea88d5aaf` |

### packages/skills-catalog

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`skills/asking-for-and-doing-a-review/SKILL.md`](../packages/skills-catalog/skills/asking-for-and-doing-a-review/SKILL.md) | 2, 7 | +9 / −1 | `95ce62949` |
| [`skills/asking-the-person-to-connect-a-tool/SKILL.md`](../packages/skills-catalog/skills/asking-the-person-to-connect-a-tool/SKILL.md) | 2, 7 | +2 / −2 | `7b9e581f4` |
| [`skills/handing-work-to-another-agent/SKILL.md`](../packages/skills-catalog/skills/handing-work-to-another-agent/SKILL.md) | 2, 7 | +5 / −4 | `95ce62949` |
| [`skills/writing-for-a-reader/SKILL.md`](../packages/skills-catalog/skills/writing-for-a-reader/SKILL.md) | 2, 7 | +9 / −3 | `95ce62949` |
| [`skills/writing-the-first-plan/SKILL.md`](../packages/skills-catalog/skills/writing-the-first-plan/SKILL.md) | 2, 7 | +17 / −47 | `7b9e581f4` · `95ce62949` |
| [`skills/writing-the-north-star/SKILL.md`](../packages/skills-catalog/skills/writing-the-north-star/SKILL.md) | 2, 7 | +8 / −8 | `7b9e581f4` · `95ce62949` |
| [`solutions/watch-competitors/skills/what-is-normal-in-watching-competitors/SKILL.md`](../packages/skills-catalog/solutions/watch-competitors/skills/what-is-normal-in-watching-competitors/SKILL.md) | 2, 7 | +2 / −3 | `e1d36006f` |
| [`solutions/watch-competitors/skills/writing-and-checking-a-battlecard/SKILL.md`](../packages/skills-catalog/solutions/watch-competitors/skills/writing-and-checking-a-battlecard/SKILL.md) | 2, 7 | +2 / −2 | `e1d36006f` |
| [`test/catalog.test.ts`](../packages/skills-catalog/test/catalog.test.ts) | 2, 7 | +108 / −23 | `7b9e581f4` · `c45f0b2b9` |
| [`test/methods.test.ts`](../packages/skills-catalog/test/methods.test.ts) | 2, 7 | +6 / −0 | `7b9e581f4` · `c45f0b2b9` |
| [`test/shipped-packages.test.ts`](../packages/skills-catalog/test/shipped-packages.test.ts) | 2, 7 | +6 / −0 | `c45f0b2b9` |
| [`test/shipped-skills.lock.json`](../packages/skills-catalog/test/shipped-skills.lock.json) | 2, 7 | +16 / −16 | `7b9e581f4` · `c45f0b2b9` |

### packages/ui

| Path within this directory | Section | Added / removed | Commits |
|---|---|---|---|
| [`src/tokens.css`](../packages/ui/src/tokens.css) | 2, 3A | +15 / −10 | `1c8672def` |

### Catalog snapshot inventory

All paths here are relative to `packages/skills-catalog/entries/hindsight/`. Each row groups one directory. The file set applies to that exact version. See section 7 for runtime selection and compatibility risks.

| Directory | File set | Files | Commit |
|---|---|---|---|
| `answer-support-tickets-1.0.1` | 1 | 7 | bc6f6a31c |
| `automate-seo-strategy-1.0.2` | 2 | 3 | bc6f6a31c |
| `book-qualified-meetings-1.0.2` | 3 | 6 | bc6f6a31c |
| `distribute-content-on-social-1.0.1` | 4 | 7 | bc6f6a31c |
| `get-recommended-in-ai-tools-1.0.2` | 5 | 2 | bc6f6a31c |
| `keep-documentation-up-to-date-1.0.1` | 6 | 6 | bc6f6a31c |
| `look-for-investment-opportunities-1.0.1` | 7 | 7 | bc6f6a31c |
| `onboard-new-employees-1.0.1` | 8 | 5 | bc6f6a31c |
| `order-to-cash-1.0.1` | 9 | 6 | bc6f6a31c |
| `planning-skills` | 11 | 2 | c9b1f9c19 |
| `planning-skills-1.0.1` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.2` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.3` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.4` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.5` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.6` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.7` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.8` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.9` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.10` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.11` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.12` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.13` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.14` | 10 | 3 | c9b1f9c19 |
| `planning-skills-1.0.15` | 10 | 3 | c9b1f9c19 |
| `process-vendor-invoices-1.0.1` | 12 | 6 | bc6f6a31c |
| `publish-long-form-content-1.0.2` | 5 | 2 | bc6f6a31c |
| `run-a-youtube-channel-1.0.3` | 13 | 36 | bc6f6a31c |
| `run-social-media-1.0.1` | 14 | 7 | bc6f6a31c |
| `screen-and-schedule-job-applicants-1.0.1` | 15 | 6 | bc6f6a31c |
| `start-from-nothing-1.0.1` | 5 | 2 | 67b940f3b |
| `start-from-nothing-1.0.2` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.3` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.4` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.5` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.6` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.7` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.8` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.9` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.10` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.11` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.12` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.13` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.14` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.15` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.16` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.17` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.18` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.19` | 5 | 2 | f830f2ac8 |
| `start-from-nothing-1.0.20` | 5 | 2 | f830f2ac8 |
| `turn-visitors-into-customers-1.0.1` | 16 | 6 | bc6f6a31c |
| `watch-competitors-1.0.1` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.2` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.3` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.4` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.5` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.6` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.7` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.8` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.9` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.10` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.11` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.12` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.13` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.14` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.15` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.16` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.17` | 17 | 7 | 529846a17 |
| `watch-competitors-1.0.18` | 17 | 7 | 529846a17 |
| `write-and-send-the-newsletter-1.0.1` | 18 | 6 | bc6f6a31c |

**File set 1**

`catalog-entry.yaml`, `components/email-support.yaml`, `components/weekly-topic-review.yaml`, `definitions/team.yaml`, `documents/answer-book.md`, `documents/topic-record.md`, `skills/what-is-normal-in-support/SKILL.md`.

**File set 2**

`catalog-entry.yaml`, `definitions/team.yaml`, `skills/publishing-a-search-page/SKILL.md`.

**File set 3**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/message-record.md`, `documents/outreach-record.md`, `documents/who-we-sell-to.md`, `skills/what-is-normal-in-booking-meetings/SKILL.md`.

**File set 4**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/post-record.md`, `documents/schedule.md`, `documents/voice-guide.md`, `skills/what-is-normal-in-distributing-content/SKILL.md`, `skills/writing-a-channel-post-from-a-published-piece/SKILL.md`.

**File set 5**

`catalog-entry.yaml`, `definitions/team.yaml`.

**File set 6**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/page-map.md`, `documents/page-record.md`, `documents/style-guide.md`, `skills/what-is-normal-in-documentation/SKILL.md`.

**File set 7**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/pass-record.md`, `documents/source-record.md`, `documents/the-rules.md`, `skills/screening-an-opportunity-and-writing-the-memo/SKILL.md`, `skills/what-is-normal-in-investment-scouting/SKILL.md`.

**File set 8**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/checklist.md`, `documents/onboarding-record.md`, `skills/what-is-normal-in-onboarding/SKILL.md`.

**File set 9**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/aged-debt.md`, `documents/chase-record.md`, `documents/collection-policy.md`, `skills/what-is-normal-in-order-to-cash/SKILL.md`.

**File set 10**

`catalog-library.yaml`, `skills/writing-the-first-plan/SKILL.md`, `skills/writing-the-north-star/SKILL.md`.

**File set 11**

`catalog-library.yaml`, `skills/writing-the-north-star/SKILL.md`.

**File set 12**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/payment-policy.md`, `documents/payment-record.md`, `documents/vendor-record.md`, `skills/what-is-normal-in-vendor-invoices/SKILL.md`.

**File set 13**

`catalog-entry.yaml`, `components/production-environment.json`, `components/production-tools.yaml`, `definitions/team.yaml`, `libraries/media-toolkit.tar.gz`, `libraries/package-lock.json`, `libraries/requirements.lock`, `package.lock`, `skills/designing-and-animating-a-video/SKILL.md`, `skills/designing-and-animating-a-video/building-the-video.md`, `skills/designing-and-animating-a-video/characters-and-gags.md`, `skills/designing-and-animating-a-video/looks-cartoon.md`, `skills/designing-and-animating-a-video/looks-hand-drawn.md`, `skills/designing-and-animating-a-video/looks-pixel-art.md`, `skills/designing-and-animating-a-video/looks-print-and-paper.md`, `skills/designing-and-animating-a-video/looks-type-and-graphic.md`, `skills/designing-and-animating-a-video/looks-with-depth.md`, `skills/designing-and-animating-a-video/motion-and-camera.md`, `skills/designing-and-animating-a-video/review-and-checks.md`, `skills/designing-and-animating-a-video/reviewing-the-build.md`, `skills/designing-and-animating-a-video/sound-and-music.md`, `skills/designing-and-animating-a-video/styles.md`, `skills/designing-and-animating-a-video/transitions.md`, `skills/working-on-the-youtube-channel/SKILL.md`, `skills/working-on-the-youtube-channel/references/backing-up-a-published-video.md`, `skills/working-on-the-youtube-channel/references/channel-file.md`, `skills/working-on-the-youtube-channel/references/channel-registry.md`, `skills/working-on-the-youtube-channel/references/choices-of-a-video.md`, `skills/working-on-the-youtube-channel/references/packaging.md`, `skills/working-on-the-youtube-channel/references/role-editor.md`, `skills/working-on-the-youtube-channel/references/role-producer.md`, `skills/working-on-the-youtube-channel/references/role-publisher.md`, `skills/working-on-the-youtube-channel/references/role-researcher.md`, `skills/working-on-the-youtube-channel/references/role-reviewer.md`, `skills/working-on-the-youtube-channel/references/stages-of-a-video.md`, `skills/working-on-the-youtube-channel/references/studio-readings.md`.

**File set 14**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/post-record.md`, `documents/targets.md`, `documents/voice-guide.md`, `skills/what-is-normal-in-social-media/SKILL.md`, `skills/writing-a-social-post/SKILL.md`.

**File set 15**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/interview-record.md`, `documents/screening-record.md`, `documents/the-bar.md`, `skills/what-is-normal-in-hiring/SKILL.md`.

**File set 16**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/test-record.md`, `documents/where-visitors-leave.md`, `skills/running-a-test-on-a-page/SKILL.md`, `skills/what-is-normal-in-conversion/SKILL.md`.

**File set 17**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/card-record.md`, `documents/competitor-list.md`, `documents/what-we-may-say.md`, `skills/what-is-normal-in-watching-competitors/SKILL.md`, `skills/writing-and-checking-a-battlecard/SKILL.md`.

**File set 18**

`catalog-entry.yaml`, `definitions/team.yaml`, `documents/issue-plan.md`, `documents/send-record.md`, `skills/what-is-normal-in-a-newsletter/SKILL.md`, `skills/writing-a-newsletter-issue/SKILL.md`.
