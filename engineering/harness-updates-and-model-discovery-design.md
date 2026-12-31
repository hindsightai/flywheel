# Harness updates and model discovery

Proposed design · 30 December 2026

## Operator experience

Show the installed CLI version and the latest compatible release on the installation’s channel in harness settings. When an upgrade is available, show a persistent **Update available** notice beside the harness, with **View update instructions**. Identify the runtime when the operator manages more than one. An automatic check after a Flywheel or harness upgrade refreshes the installed version, release information, and model choices. Checking never installs software or starts a paid agent turn.

For example, an operator upgrades Codex on a worker, and the worker detects the new version. The installed version changes as soon as the worker reports it. The model picker refreshes independently. If that probe times out, the new version still appears, alongside “Showing model choices from yesterday. Retry.” On the first check with no saved choices, label bundled choices “Built-in suggestions.”

| Situation | What the operator sees or can do |
| --- | --- |
| User-managed CLI with a known installer | Installed and available versions, with instructions for that installer and channel. |
| Flywheel container with a newer image carrying the harness | Current and target Flywheel image versions, the included harness version, and the deployment upgrade guide. |
| New upstream CLI, no matching Flywheel image yet | “New upstream release. Waiting for a Flywheel image.” The operator can keep running the current image. |
| Unknown installer, custom image, or unavailable release metadata | Show the installed version when known, explain which information is unavailable, and offer a recheck. |
| A saved model disappears from a successful discovery | Keep its exact ID selected, label it “Previously selected · no longer listed,” and offer **Choose model**. A confirmed model-access error on a run links to that agent’s settings. |

Onboarding and agent settings consume the same model choices. Keep custom model IDs available. Existing assignments, saved selections and defaults retain their current semantics. Release notices live in harness settings. Routine version changes do not require an Inbox decision.

## Discovery and ownership

Extend the existing [adapter contract](../apps/server/src/adapters/contract.ts) with optional declarations for release lookup and model discovery. Resolve the executable, runtime placement, provider configuration and credentials using the same rules as execution. A custom adapter or team with the same declarations receives the same behavior. A remote worker performs its own probe. During a rolling deployment, show the versions by worker when eligible workers disagree.

| Observation | Source and scope | Refresh |
| --- | --- | --- |
| Installed version | The resolved executable on the execution runtime. Record its identity and installation method when known. | On runtime registration, existing detection cadence on access, and manual checks. |
| Available release | Adapter-declared trusted release source and configured channel. For Flywheel images, publish a release manifest mapping image version, variant and digest to the verified CLI versions in that image. | Daily in the background with jitter, and on manual checks. Compare parsed versions within the channel. |
| Model choices | The adapter’s discovery result for the effective runtime, binary version, company, account and provider configuration. Use opaque credential revisions. | On binary change, sign-in, credential rotation or provider change. Refresh active configurations daily and on demand. |

For Codex, query the installed app server’s model list, preserving visible choices and ordering. The CLI can serve cached or bundled results. Describe these as models advertised by Codex. A local CLI cache can supply fallback choices with its original timestamp. For Claude Code, verify a metadata-only discovery call against the installed executable, including the oldest supported version and both subscription and API-key sign-in. Ship live discovery only for configurations that pass that check. Otherwise return clearly labelled suggestions and allow a custom ID. Treat an authoritative empty list as a successful empty result.

## Service behavior

Extend the existing harness read API with optional release and model-discovery status so older clients can keep reading it. Include the source, last attempt, last successful observation, and any actionable failure for each check. Add a permission-checked refresh action for the selected company and runtime. Return the saved result immediately on reads. Run refresh outside the request and let the UI re-read when it finishes.

Persist last successful observations in shared storage. Coalesce concurrent requests for the same scope, apply a timeout and retry backoff, and discard results superseded by a credential or runtime change. Keep same-account choices across a version change as a labelled fallback. On an account change, hide the prior account’s choices immediately, including while offline. Restrict account-specific observations to authorized readers. Store sanitized metadata only. A failed release lookup yields “Couldn’t check for updates” with the last successful check time. It cannot establish that a harness is current.

## Verification and rollout

1. Exercise a host-installed CLI upgrade, a container image upgrade and a rolling deployment with mixed worker versions. Check that the version and instructions refer to the runtime that can run the agent.
2. Change the advertised models without upgrading the CLI, then switch accounts while a refresh is in flight. Verify that new choices appear and that the previous account’s results never reappear.
3. Simulate an offline registry, an unsupported discovery protocol, an empty successful response, and a slow worker. Verify each status independently and confirm that ordinary settings reads and agent runs remain available.
4. Remove a selected model, then exercise a real model-access failure. Verify that the saved ID survives refresh and the operator can choose a replacement.
5. Exercise onboarding, agent editing and hiring with a catalog team and a team built from scratch. Include a custom adapter with only one discovery capability.
6. Gate each adapter’s live-discovery claim on a compatibility check with its supported binary and sign-in methods. Release container upgrade notices when image manifests are available. Older images and unverified integrations use the explicit unknown or fallback states above.
