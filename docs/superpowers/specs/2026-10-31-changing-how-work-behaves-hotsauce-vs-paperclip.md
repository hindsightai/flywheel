# Changing how work behaves after setup: Hotsauce against Paperclip

Date: 2026-10-31. A gap analysis. It answers one question: after a team runs, how does a person change what the
team does?

The person's four examples:

1. "Publish the battlecards to Notion too", through a connector.
2. "I approve every battlecard before it publishes."
3. "Approve them yourselves and publish on your own."
4. "Do not publish a video until I have reviewed it."

Sources:

- Paperclip source at `/Users/christopher/repos/paperclip`, commit 4415665d6.
- Hotsauce at branch `team-runs-on-day-one`, e9aded2.
- The live Paperclip "Media Network" (MEDA) organization.

I read code and stored data. I did not try the four examples live in either product.

## 1. The four examples, side by side

| Example | Paperclip | Hotsauce today |
| --- | --- | --- |
| 1. Publish to Notion | The agent asks for a connection with `connection_request`. The person approves the card. The agent gets the Notion tools in its next run. The person says "from now on, post each card to Notion" in that agent's chat, and the agent writes it into its own AGENTS.md. Every later run reads that file. | The person connects Notion under Connectors. The agent gets `notion__*` tools only if its tool profile allows them. Nothing tells it to post. The person can add a line to the agent's charter by hand. A comment on a task goes to memory and comes back only when a later task's text matches it. |
| 2. Approve every card | Two ways. Notion's write tools default to "Ask first", so each post waits for a card the person approves. Or the agent writes the rule into AGENTS.md, and it opens a confirmation card each time. | The publish stop already asks for every card. It comes from the catalog entry. It guards only the resolve in Hotsauce, not a post to Notion. |
| 3. Publish on your own | The person approves once with "remember", or sets the tool to "Allowed". Both are a person's action, and the server enforces them. | Not possible for battlecards. The entry lets the stop loosen only to "a sample". The person cannot choose "never". |
| 4. Hold videos for review | In MEDA this is words in the Publisher's AGENTS.md. A `Board preview` line turns it on. The agent then opens a confirmation card, sets the upload to "in review" and stops. No code refuses an upload. | The YouTube entry's publish stop holds each video, if its setting is "every one". This is a code gate. A hold on any other act needs a stop the catalog did not declare, and no route adds one. |

## 2. Where a standing instruction lives

| | Paperclip | Hotsauce |
| --- | --- | --- |
| The store | The agent's AGENTS.md, in the prompt on every run (`packages/adapters/claude-local/src/server/execute.ts:506-510`). | The agent's charter, in the prompt on every run (`agents.charter`, `apps/server/src/runtime/prompt.ts:190`). |
| A person edits it | Yes, on the agent's instructions page. | Yes, at `/c/{slug}/agents/{id}/charter`, as a raw text box (`apps/web/src/components/agents/charter-editor.tsx`). |
| The person says it in words | Yes. In the person's own chat with the agent, the agent may rewrite its AGENTS.md (`server/src/services/authorization.ts:1275`). The same words in a task thread have no such authority. | No. No agent can change a charter. The route is not on the agent list (`apps/server/src/auth/agent-surface.ts`). |
| One agent changes another | Only with the grant `agents:configure`, or after the person accepts a consent card for that one change (`change-consent-gate.ts:155-171`). | No. |
| History | Every change is a revision, with a diff and a restore (`server/src/routes/agents.ts:5085-5113`). An edit the agent makes in its own folder becomes a candidate that a person accepts. | None. A save overwrites the charter. |
| A rule for the whole team | None. Each agent has its own file. Connections carry their own instructions for every agent that uses them (`connection-instructions.ts:29`). | None. Skills reach every agent that has them, and a person can edit a skill at `/c/{slug}/skills`. |
| Words in a comment | Stay in that thread. | Go to Hindsight memory with the `kind:feedback` tag (`apps/server/src/services/tasks.ts:289-296`). They come back only when a later task's title and description match them. |

**The gap.** In Paperclip the person can say a new rule to the agent, and the agent writes it where every later run
reads it. The person sees each change as a revision and can undo it. In Hotsauce the person must find the charter
page and edit the prompt text by hand. Nothing records the change, and nothing lets the agent propose it.

## 3. Where a review hold is enforced

| | Paperclip | Hotsauce |
| --- | --- | --- |
| A gate on an act in the product | A review stage on one issue's `executionPolicy` blocks "done" until the named person approves (`issue-execution-policy.ts:805-808`). It is set per issue. Nothing adds it to future issues. | A stop on the act that resolves a work item (`apps/server/src/services/stops.ts`). It applies to every work item of that type. The catalog entry declares it. Nobody can add one later. |
| A gate on a call to an outside tool | Each tool on a connection is "Allowed" or "Ask first". Write tools default to "Ask first" (`connection-intents.ts:758`). A call waits for an approval card, and the approval runs the stored arguments once (`tool-gateway.ts:2325`). | The same policy types exist: allow, block, require approval, rate limit, trust rule (`packages/shared/src/domain/tool-policy.ts`), set at Settings → Tools. Connecting a tool writes no default. A write tool is allowed or denied by the agent's profile, never "ask first" unless a person writes that policy. |
| "Do it yourselves" | The person approves with "remember", which writes a trust rule, or sets the tool to "Allowed". | The person moves the stop at Settings → Stops, but only as far as the entry allows. |
| A hold the agent chooses | The agent opens a confirmation card and sets the issue to "in review". The server refuses "in review" with no real wait (`routes/issues.ts:4689`). | The agent can call `request_review`, `request_approval`, `ask_user_questions` or `block_task`. After 6660f33 and 2b06bd5, each one reaches "Waiting on a person". |

**The gap.** Paperclip's hard gates sit on calls to outside tools, and on new tools they start at "Ask first". A post
to Notion therefore waits for the person without anyone asking for that. Hotsauce's hard gate sits on resolving a
work item, which is the right act while the work stays in Hotsauce. When the work goes out through a connector, the
Hotsauce gate does not cover it, and no default covers it either.

Paperclip's video hold is words, not a gate. The MEDA Publisher holds videos because its AGENTS.md says so. Its
revision history is empty, so I cannot tell who wrote that section.

## 4. Where the work goes

| | Paperclip | Hotsauce |
| --- | --- | --- |
| An agent asks for a connector | `connections_search` and `connection_request`. The person approves a card, and the agent gets the tools (`connection-agent-access.ts:42-66`). | No tool to ask. The catalog entry names connection slots. Connecting one saves a browser sign-in or turns on a toolkit in the existing Composio or Arcade connection (`services/connector-connect.ts`). |
| A new tool reaches the agent | In the next run, through the tool gateway, filtered by its profile. | In the next run, as `hos_<app>__<tool>`, filtered by its profile (`packages/agent-mcp/src/dynamic.ts`). No code gives a new tool to a catalog role at install. |
| "Publish" | No such act. An agent posts with a tool, or marks an issue done. | Resolving a work item. It closes the item in Hotsauce and sends nothing anywhere. |

**The gap.** In Hotsauce, "publish" means "close in Hotsauce". The catalog entry fixes where a card goes at install.
A person who wants cards in Notion has three steps to make by hand: connect Notion, allow its tools in the agent's
profile, and edit the Writer's charter. After that, the publish stop guards only the close, not the post.

## 5. What Hotsauce has that Paperclip does not

- **A gate on the deliverable for every item of a type.** Paperclip's review stage is set per issue, so a hold for
  every video is words in a prompt. Hotsauce's stop holds every video in code.
- **A record of how the person decides.** The stop counts clean approvals and offers to loosen only after 20 in a row.
- **Feedback that lasts.** A comment becomes memory. In Paperclip a comment stays in its thread.
- **Rules an edit cannot remove.** A charter edit cannot remove the shared rules (`prompt.ts:190-192`).

## 6. The gaps, in order of what a person meets first

1. **The person cannot change a team by saying so.** No chat or comment can update the instructions every later run
   reads. Paperclip allows it in the person's chat with the agent.
2. **A charter change has no history and no proposal.** Paperclip keeps revisions, diffs, restore, and edits the
   agent proposes for the person to accept.
3. **The publish stop does not follow the work out.** When a card goes to Notion, the stop guards only the close in
   Hotsauce.
4. **New write tools are not "ask first".** A person must write that policy by hand at Settings → Tools.
5. **The catalog fixes the stop and its limits.** Nobody can add a stop on a new act, or loosen past what the entry
   allows. For battlecards, "publish on your own" is impossible.
6. **An agent cannot ask for a connector.** Paperclip's agent asks, and the person approves a card.
7. **The installed function cannot change.** Its roles, types and stops stay as installed. No path updates or
   re-installs it.

## 7. What this analysis did not do

- I did not try any of the four examples live, in either product.
- I did not confirm what wakes a Paperclip agent after a tool approval.
- I did not check whether Paperclip's Inbox shows a tool approval the way it shows a formal approval.
- I did not check whether a link reaches the Hotsauce charter page from a team page.
- I did not decide what to build. Section 7 of `2026-10-28-the-ux-we-are-building.md` holds the open questions,
  and this analysis closes none of them.
