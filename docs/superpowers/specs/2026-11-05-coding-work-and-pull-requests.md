# Coding work: a repository, a clone for each task, and pull requests

Status: for review by Chris Latimer. Nothing here is built.

## 1. What this is for

The SEO team on Work Products Walk writes a page and Chris approves it. Today the page stops there. WORKPR-33, "Connect
code", says each approved page needs one manual change in `vectorize-io/vectorize-marketing-site`, and the page earns
no clicks until a person makes that change.

After this work, a page the Reviewer passed goes to a coding agent. The agent adds the page to a clone of the repository,
runs the site's build and opens a draft pull request. The site's host builds a preview. Chris approves the page by looking
at the finished page on that preview, not at markdown. The pull request then leaves draft, and a person merges it. The merge
marks the work product Published.

The test: one page on Work Products Walk becomes one draft pull request with a live preview. The approval request links to
the page on that preview. Chris asks for one change, and the agent makes it on the same pull request, and the preview updates.
Chris approves. A person merges. The work product is Published. The same scenario then passes on each harness that claims the
ability.

## 2. Decisions

| # | Decision | Who, when |
| --- | --- | --- |
| 1 | Use a real checkout. API-only commits cannot run a build. An outside coding agent keeps the work away from memory. | Chris, 2026-11-05 |
| 2 | The ability works with all coding harnesses. Claude is first. | Chris, 2026-11-05 |
| 3 | GitHub is first. The `code` kind also lists GitLab and Bitbucket, and those come later. | Proposed |
| 4 | Each task gets a full clone. It does not get a git worktree. See section 5. | Proposed |
| 5 | The agent gets no GitHub credential from the product. The server pushes and opens the pull request. This stops mistakes. It does not stop a hostile agent on the `local` driver. See sections 6 and 9. | Proposed |
| 6 | Two reviews stay: the person approves the finished page on a preview, then a person merges the pull request. | Chris, 2026-11-05 |
| 7 | One page goes in one pull request. | Chris, 2026-11-05 |

A review against the code on 2026-11-05 found 18 faults in the first draft. This version answers them. The reviewer ran the
git and Codex steps marked "tested" below on macOS with codex-cli 0.166.0. Nobody has run them on Linux, or against GitHub.

## 3. What the code holds today

- `agent-abilities.ts`: a `claude_local` agent has no shell. `buildClaudeArgs` allows only the Hindsight tools and, with
  `webAccess`, `WebSearch` and `WebFetch`.
- `codex_local` has a shell. Its default sandbox is `workspace-write`, and it has network only with `networkAccess`.
- `workdir.ts`: each task gets an empty directory at `workspaces/<organization>/<task>`. A comment says "P4b replaces
  this with real workspaces". P4b was never built.
- `AdapterExecutionContext.defaultCwd` is the place `claude_local` and `codex_local` run, unless `config.cwd` names
  another. `process` puts `ctx.exec.cwd` first. `http` and `fake` have no directory.
- A session stores `harness.config.cwd` as its directory (`executor.ts:452`), which is normally null. Null passes
  `shouldResumeClaude` and `shouldResumeCodex` in any directory.
- `harnesses`: the registry holds `claude_local`, `codex_local`, `process`, `http` and `fake`. OpenCode has no adapter.
- `github.ts`: a GitHub App with `metadata: read` and `pull_requests: write`, and one event,
  `pull_request_review_comment`. `asInstallation` mints a token per call and can limit it to one repository.
- The App exists only as a chat endpoint. The endpoint holds the private key (`chat-channels.ts:867-871`), and an install
  needs an answering agent (`chat-channels.ts:1490-1494`). A review comment opens or feeds a conversation task for that agent.
- `rule-holds.ts:317`: a `send_out_deliverable` rule holds only a done that moves a work product into a terminal stage.
  `sendOutOverdue` can approve it after `publishAfterHours`.
- `work-products.ts:175-178`: entering a terminal stage sets `sentOutAt`. An agent reaches that with `update_task` done, or
  with `move_work_product`, which applies no hold (`agent-api.ts:604-608`).
- `deliveries` reaches only prompt text. Nothing stores which home a function chose.

What `vectorize-io/vectorize-marketing-site` holds, read from GitHub on 2026-11-05:

- It is a private Next.js site on Vercel, with `next build`, `next lint` and `vitest run`. It has `CLAUDE.md` and `DESIGN.md`.
- Vercel records a GitHub deployment for each commit. Its status holds the preview's `environment_url`.
- `main` has no branch protection. Section 9 relies on protection, so this must change before the first run.
- `postbuild` runs `scripts/ping-indexnow.mjs`. See section 9.
- A preview answers with a 302 to Vercel's sign-in, and with `x-frame-options: DENY`. A person signed in to Vercel can open it.
  The product cannot embed it, so it links to it. An agent cannot read it.
- `automate-seo-strategy.ts`: one delivery, kind `website`. The steps are Term picked, Outline, Draft, Review, Published.
- `roles.ts` already has an `engineer` charter.

## 4. The coding ability

The ability has one name on every harness. Agent configuration has one field, `codeAccess: boolean`, default false.

**What a harness must do to claim it.** An `AdapterModule` sets `coding: true` when all of these hold with `codeAccess`
on:

1. It runs in `ctx.defaultCwd`.
2. It reads and edits files there.
3. It runs shell commands there.
4. Those commands reach the network, so `npm install` works.
5. It stays inside the run's `signal`, and it reports its session.

`agentAbilities` is in `packages/shared` and cannot read an adapter. So `packages/shared` holds the list of kinds that
may claim the ability, and an adapter test checks that the list and the flags agree. `agentAbilities` reads `codeAccess`
for those kinds, so the "You have no shell" lines in `prompt.ts` stop for that agent. The UI shows the switch only on those
kinds. An agent with `codeAccess` on cannot also set `config.cwd`, because `config.cwd` would beat the clone.

**What each harness does with it.**

| Harness | With `codeAccess` on | When |
| --- | --- | --- |
| `claude_local` | Adds `Bash`, `Read`, `Edit`, `Write`, `Glob` and `Grep` to `--allowedTools`. Keeps `--setting-sources project`, so the repository's own `CLAUDE.md` applies. | First |
| `codex_local` | Uses `-s workspace-write`, `sandbox_workspace_write.network_access=true`, and adds `<task>/git` to `writable_roots`. See section 5. An explicit `bypassApprovalsAndSandbox` is still the person's choice. | Second |
| OpenCode | The same contract, when its adapter exists. Section 7 of `2026-11-05-deploy-install-and-cloud.md` plans the adapter. | Later |
| `process`, `http` | They do not claim it. | Never |
| `fake` | Gets a directory and a scripted commit, so the flow runs in CI with no model. This is new work. | With the first |

**Proof.** `contract.test.ts` gets one suite that every adapter with `coding: true` must pass. The suite checks the
arguments, and it runs the `fake` adapter through the full flow. A separate script runs one real run on each installed
harness: create a file, run a command that uses the network, and commit. A harness does not get `coding: true` until that
script passes against the real CLI.

## 5. The clone

**One clone for each work product.** Each stage opens a new task (`work-products.ts:145-191`). So the clone, the branch and the
pull request belong to the work product, and a later task finds them. A task with a repository and no work product is refused.

**Why a clone and not a worktree.** A worktree keeps its refs outside the task's directory, which breaks a harness that can
write only inside its roots.

**Codex protects `.git`.** Tested: under `codex sandbox` in `workspace-write`, a commit in a plain clone fails with
`.git/index.lock: Operation not permitted`. With `--separate-git-dir=<task>/git` and that path in `writable_roots`, the
commit succeeds. Every harness uses this one layout, so nothing above the adapter branches on the harness. Codex does not
claim the ability until this passes on Linux, where it uses a different sandbox.

**The layout.**

```
<instance>/repos/<organization>/<owner>/<name>.git           the mirror
<instance>/workspaces/<organization>/wp-<work product>/repo   the files
<instance>/workspaces/<organization>/wp-<work product>/git    the git directory
```

**Prepare.** The executor prepares the clone before `adapter.execute`, when the task names a repository and the agent has
`codeAccess`.

1. It updates the mirror under a lock. An agent's shell can write the mirror's config, and an `insteadOf` there sends a token to any
   address (tested). So the token goes only to a new bare repository, and the mirror then fetches from that repository with no token.
2. With no clone yet, it runs `git clone --no-hardlinks --single-branch --separate-git-dir=<task>/git <mirror> <task>/repo`,
   so the clone does not see other branches. It then checks out `hos/wp-<last 12 of the id>`, from the remote if that branch
   exists. A marker file is written last, so a prepare that stopped halfway starts again.
3. With the marker there, it fetches into the clone and leaves the files as they are, because the last run may have
   left work in them.
4. It sets the clone's push address to an invalid value, so a plain `git push` fails with a clear error.
5. It sets `defaultCwd` to `<task>/repo`.

A failure to prepare finalizes the run as `environment_unavailable`, and the adapter is not reached.

**Resume.** The executor stores the directory a run really used as the session's directory, in place of `config.cwd`. A
session with no stored directory does not resume in a clone, so the first coding run on a task starts fresh.

**Cleanup.** The server deletes `repo` and `git` when the pull request is merged or closed, or when the task is cancelled.
The mirror stays.

**Sandbox environments.** Section 7.1 of the deploy spec says a Kubernetes Job starts in a fresh container. This design
works there only if the volume keeps the clone, or if each run starts from the pushed branch. The result of the sandbox
test on 2026-11-09 decides which. Until then this feature runs on the `local` driver and refuses others with a sentence
that says so.

## 6. Pushing and opening the pull request

The agent has one new tool, `open_pull_request`, with a title, a body and `previewPath`, the path of the page the person must
see. It works the same on every harness, because it
is a Hindsight tool and it needs no `gh` CLI.

The server does this, under the mirror's lock:

1. Refuses if the task has no repository, or the clone has no commit beyond the default branch.
2. Runs `git bundle create <file> <default>..HEAD` in the clone. The file is outside the clone, and the environment is
   clean. Only the new commits cross. Tested: a bundle piped through `ExecutionBackend.exec` is corrupted, because
   `spawn.ts:70` decodes output as UTF-8. So the server reads the file as bytes, on the `local` driver.
3. Makes a new temporary bare repository that borrows the mirror's objects through `objects/info/alternates`. It fetches
   the bundle there as `+refs/heads/hos/<identifier>`.
4. Reads the branch's tip. A tip that is neither the last commit the server pushed nor in the agent's history is somebody else's
   commit, such as GitHub's "Update branch" button. The tool then tells the agent to fetch it and put its commits on top.
5. Mints a token limited to the one repository, and pushes that one branch to the explicit URL, with hooks off, using
   `--force-with-lease` against that tip. So an agent's amend works, and a person's commit is never lost.
6. Stores the pushed commit at once, before it calls GitHub again, so a failed call does not lose it. Deletes the temporary
   repository, clears the old preview, and opens the pull request as a draft or updates the one the work product has.
7. Returns the URL and the number.

**Why the server pushes, and from a new directory.** Tested: from the clone, the agent can write to the mirror, and a
`hooks/pre-push` placed in the mirror runs when the mirror pushes. Pushing from either directory with a token would hand the
token to whatever they hold. The temporary repository reads the mirror's objects and nothing else from it: no config and no
hooks. The bundle step runs in the clone and the mirror's own fetch runs in the mirror, and neither has the token.

**What this gives.** The product gives a working agent no token and no way to merge, and only its own branch is pushed. A planted
config does not redirect the token. Section 9 says what this does not stop.

**Reading the result.** A second tool, `get_pull_request`, returns the state, the check results, the review comments and the
preview URL.
On a large repository a bundle can take longer than a tool call may wait, so the tool answers "pushing" and the agent reads
the outcome with `get_pull_request`.

**The GitHub App.**

- `GITHUB_APP_PERMISSIONS` adds `contents: write`, `checks: read`, `statuses: read` and `deployments: read`. Some site deploy tools post through
  the older status API. The comment on that constant says the App has no `contents`, so that comment changes.
- It does not add `workflows: write`. GitHub then rejects a push that changes `.github/workflows/`, and the tool says so in
  one sentence. A person makes that change.
- The manifest applies only when an App is created (`github.ts:336-349`). An App that exists keeps its old permissions until
  its owner changes them on GitHub and the installation accepts. The connect step tells the person to do this, and it checks
  the result before it says the App is ready.

## 7. Choosing a repository

A team's plan names where work is delivered, and `writing-a-plan` already asks the lead to find that home. Nothing stores
the answer, so this adds:

- `deliveries` accepts more than one kind for a slot. The SEO entry's `site` slot accepts `website` or `code`.
- A new table, `function_deliveries`, holds the function, the delivery key, the kind and the repository.
- A new table, `repositories`, holds the organization, the provider, the owner, the name, the default branch, the
  installation and the endpoint that holds the App's key. The person picks from `listRepositories`, which needs paging,
  because it reads one page of 100 today (`github.ts:282`).
- A task has a nullable `repository_id`. The server copies it from the function's delivery when it opens the stage task
  (`openStageTask`). A lead does not set it.
- Connecting GitHub through Composio is not enough, because the server needs the App's key. The connect task for the `code`
  kind offers the App for coding, and it says why.

**One act sets all of it.** `deliverToRepository(function, repository)` is one service call. It stores the delivery, hires the
engineer, adds the stage and its transitions (`pipelines.ts:243`), and makes that engineer the App endpoint's answering
agent. It runs on a live team, so Work Products Walk needs no migration of its own. The person starts it by picking a
repository for the delivery.

## 8. The work

**The agent.** `deliverToRepository` hires one agent with the `engineer` charter and `codeAccess` on. On Claude,
`webAccess` is off. `codex_local` has no such switch and always reports `readsWeb: true`, so Codex needs a control before it
claims the ability. Other roles keep their current access.

**The skill.** A new skill, `changing-a-repository`, teaches the method: read the repository's own conventions, make the
smallest change, run its build and checks, open the pull request, then answer the review. It names no product and no domain.

**The stages.** The function gets two more stages before Published.

| Stage | Owner | What it means |
| --- | --- | --- |
| Preview | engineer | The page is built on a draft pull request, and the person looks at the finished page. |
| In pull request | engineer | The person approved the page. The pull request waits for a merge. It has a new flag, `advancedByServer`. |

**The preview.** A push clears the old preview, so a person never sees the old page. The server reads the GitHub deployments of the pull request's head commit, and it takes `environment_url`
from the latest successful status. This works with any host that records deployments, such as Vercel and Netlify. The preview
link is that URL plus `previewPath`. It opens in a new tab, because a host can refuse to be embedded, as Vercel does here.

A head with no deployment yet counts as building. After 15 minutes, a repository that never had a deployment counts as having no
preview, and the approval request says so and links to the pull request. A repository that has had one stays building, and the task
says the preview did not build.
Screenshots from the agent could fill this gap later, and they are not in this design.

**The rules.**

1. **The approval sits on Preview.** Today the hold fires on a done that moves into a terminal stage. It now also fires on a
   done that moves into a stage with `advancedByServer`. So Preview's done raises the same `approve` request as today, and the
   same send-back works. A Review done no longer raises it.
2. **A done on Preview needs a pull request.** The server refuses that done unless the head commit is pushed, and the preview is
   ready or counts as none. An agent cannot skip this with `move_work_product`: its forward move into a stage with
   `advancedByServer` is refused.
3. **Only the merge leaves In pull request forward.** An agent's `update_task` done is refused before any hold can open, and
   `move_work_product` toward Published is refused for everybody. Only the server moves it, and no timer does. A move back to an
   earlier stage is allowed. `sendOutOverdue` can approve Preview after `publishAfterHours`, as
   it can approve any hold today. That moves the page only as far as In pull request, and a person must still merge.
4. **The wait is a state.** While a preview builds or a person reviews, the engineer's task waits with `waitingOn`. A run that opened
   a pull request has made progress, so it does not end as `no_progress` (`executor.ts:117-124`), and the executor sends no
   continuation. The In pull request task opens as waiting, with no wake.

**The path of a page.**

1. The Reviewer passes the page. The work product moves to Preview, and a task goes to the engineer.
2. The engineer changes the clone, runs the checks and calls `open_pull_request`. One page goes in one pull request.
3. The host builds the preview. The poll sees it and wakes the engineer, who marks Preview done.
4. The hold raises the approval. The request and the review page link to the finished page.
5. **If the person asks for a change,** the same task returns to `todo` and wakes the engineer. A send-back must not cancel it or
   move to Review, which is what `sendBackWithin` does today. The engineer commits and calls
   `open_pull_request` again, and the preview updates. A change to the words themselves may send the work product back to Draft,
   through `move_work_product`, as a send-back does today.
6. **If the person approves,** the server marks the pull request ready for review, and the work product moves to In pull request.
7. A person reviews the pull request on GitHub. A review comment or a failed check wakes the engineer. The engineer commits and
   calls `open_pull_request` again.
8. A merge sets `sentOutAt`, moves the work product to Published and closes the engineer's task.
9. A pull request closed with no merge sends the work product back to Review with the person's last comment, and closes the
   engineer's task.

**Finding out what GitHub did.** Webhooks work where GitHub can reach the server. The VM's firewall admits one IP, so
webhooks do not reach it. The server therefore polls each open pull request every 5 minutes, and every minute while a preview is
building. On a known pull request, a webhook
only makes the poll run sooner: `handleGithubRequest` skips `conversationFor`, and it stops dropping `pull_request` and
`check_suite` as `unsupported_event` (`chat-channels.ts:926`).

**Who can wake the agent.** This agent has a shell with network, so a comment is an input to it. The poll applies the chat
path's filters: no bots, and linked people only (`chat-channels.ts:950-985`). It keeps a record of comments it has seen, marks
comment text as untrusted through `sourceTrust`, and stops waking after 3 failed checks in a row on one commit.

**Memory.** Review comments and the send-backs go to memory as the engineer's results, and the merge runs the same look-back as a
send-out today. This is the reason to keep the work
in the product: the agent should not repeat a fault a reviewer named once.

## 9. Security

**What holds for an agent that follows its task:**

- No tool merges, and the product gives the agent no GitHub token.
- The server pushes only `hos/<identifier>`, never the default branch, and never over a person's commit.
- A plain `git push` from the clone fails.

**What does not hold against a hostile agent on the `local` driver.** A draft that a web-reading agent wrote can carry an
instruction, and the engineer has a shell with network. That shell runs as the server's user, with the same `HOME`
(`spawn.ts:33`). So it can:

- read `HOS_SECRETS_KEY_FILE` (`config.ts:43-44`). With database access, that opens the vault and the App's private key, and
  so a token for the whole installation.
- use any `gh` or ssh sign-in in `HOME`.
- read `HOS_API_KEY` and the harness's secrets from its own environment (`executor.ts:174-178`), and send them out over the
  network. `webAccess` off does not stop `curl`.
- write to the mirror.
- take the token during a push. A review on 2026-11-05 did this in 10 of 10 tries: a process of the same user edits the temporary
  repository's config while the push runs. `ps` also shows a running git's environment, which holds the token. The temporary
  directory's mode does not stop the same user.

No code in the server can stop these, because the agent and the server are one OS user. Only a separate OS user or a sandbox can.

Two things stand between that and harm. GitHub's branch protection stops a merge to the default branch, and a person reviews
the pull request. The setup says when the default branch has no protection rule. "Never over a person's commit" means the commit stays in the
history. A later agent commit can still undo its content, as any commit can.

This is acceptable on Chris's own VM with one organization. It is not acceptable with several organizations on one server. The
cloud needs the sandbox driver or a separate OS user for this feature, and it needs the agent's environment reduced to what a
build needs.

**A build can have side effects.** A site's scripts run with the agent's build. The marketing site's `postbuild` runs
`scripts/ping-indexnow.mjs`, which skips itself unless `INDEXNOW_API_KEY` is set. That key lives in Vercel, and the run does not
get it. Other sites may differ, so the `changing-a-repository` skill tells the agent to read a build's scripts before it runs them.

**A sandbox is only as strong as the server's git.** Codex's sandbox can write the task's git directory, and the server later runs git
there. A review ran code outside the sandbox this way, through a clone's config and hooks. The server's git turns hooks and
the file monitor off, but a config such as `extensions.partialClone` also ran code. So Codex's sandbox is not a boundary until
Task I1 checks the clone's config against an allow-list.

**The repository's own files run.** `--setting-sources project` loads the repository's settings and hooks. An agent's pull
request can change those files, so a reviewer must read such a change.

## 10. Screens

- The agent page gets one switch, "Can change code", on a harness that claims the ability.
- The task page shows the pull request: its number, its state, its checks, a link and the preview link.
- The approval request and the review page lead with "Open the finished page", which opens the preview at `previewPath`. They
  are the first place a person sees the page as readers will.
- The work product page shows the same, and its Preview and In pull request stages.
- The setup for the delivery home lists repositories, and it says when the default branch has no protection rule.

## 11. Tests

- Clone: prepare, resume in the same directory, an existing remote branch, a failed prepare, cleanup.
- Push: the bundle path against a local bare repository standing in for GitHub. A hostile `.git/config` or hook in the clone or
  in the mirror must not run during the push, and it must not change where the token goes.
- Force: an amended commit pushes. A commit a person added to the branch fails the lease and loses nothing.
- Refusals: no repository, no commits, another task's branch, a non-local driver, a change to `.github/workflows/`.
- Stage: a Review done raises no approval. A Preview done with no pushed commit or no ready preview is refused. A Preview done
  raises the approval. No agent call moves the work product from In pull request to Published. A merge does.
- Preview: the URL comes from the head commit's latest successful deployment, an older commit's preview is never shown, and a
  host with no deployment gives a request that says so.
- Filters: a bot's comment, a stranger's comment and a comment already seen wake nobody.
- Keys: a later task on the work product reuses the clone, the branch and the pull request.
- Tokens: a mirror with a planted `insteadOf` receives no token. Each mint names one repository. No token appears in a log, an event or the environment of a run.
- Flow: the `fake` adapter takes a work product from Review to Published in the server harness.
- A walk: the test in section 1, with a real repository, as the last step.

## 12. Open questions

1. **The sandbox.** Section 5 waits on the result of the test on 2026-11-09.
2. **A preview behind a login.** The person who approves must be signed in to the host. Chris is on Vercel's `vectorize` team, I
   expect, but I have not opened this preview as Chris. The walk in section 1 tests it.

## 13. Not in this design

- GitLab and Bitbucket.
- A merge by an agent, on any setting.
- Coding work with no work product, such as "fix this bug". A task can name a repository, so this may follow at low cost,
  but nothing here designs its screens.
- A preview link. A site's own checks may post one on the pull request, and the task page shows it as a check.
