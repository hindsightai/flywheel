---
title: Use an existing Hindsight server or Hindsight Cloud
description: Follow this when Flywheel should keep memory in a Hindsight you already run, or in Hindsight Cloud, in place of Embedded Hindsight.
---

This page connects Flywheel to a Hindsight server you run, or to Hindsight Cloud. For what Flywheel stores in Hindsight and the three memory options, see [Memory](../concepts/memory.md#where-hindsight-runs).

## Prerequisites

- For your own Hindsight: its address, reachable from the Flywheel host. `GET <address>/health` must answer.
- For Hindsight Cloud: an API key from ui.hindsight.vectorize.io.
- Flywheel installed. See [Install and onboard on your own computer](../get-started/install.md).

Flywheel does not check the version of the Hindsight server. Embedded Hindsight in this release runs Hindsight 1.2.0 (`hindsight-api==1.2.0`, image `ghcr.io/vectorize-io/hindsight:1.2.0`). The pin is in [`packages/cli/package.json`](https://github.com/hindsightai/flywheel/blob/develop/packages/cli/package.json).

## How Flywheel checks the server and the key

Before Flywheel saves a memory service, it sends `GET <address>/v1/default/banks`. It sends the key as `Authorization: Bearer <key>`. The health check answers without a key, so only this call shows a wrong key.

| Answer | Message |
| --- | --- |
| 200 | None. Flywheel saves the choice. |
| 401 or 403 | "… refused the API key. Check the key and enter it again." With no key: "… needs an API key." |
| Another status | "… answered `<status>` when Flywheel asked for its banks." |
| No answer in 5 seconds | "Nothing answers at `<address>`. Check the address and this computer's internet connection." |

## Choose it during onboarding

1. Run `npx @hindsightai/flywheel onboard`.
2. At "Where should Flywheel keep memory?", select Hindsight Cloud or External self-hosted Hindsight.
3. For Hindsight Cloud, type the API key at "Hindsight Cloud API key".
4. For your own Hindsight, type the address at "Address of your Hindsight". Then type the API key, or leave it empty if your Hindsight has none.

If the address does not answer `/health`, onboarding asks for it again. If the key check fails, onboarding prints the message and asks for the key again.

Onboarding saves the address in `~/.flywheel/default/config.json` and the key as `FLYWHEEL_HINDSIGHT_API_KEY` in `~/.flywheel/default/.env`. It skips the memory model question, because your Hindsight uses its own model.

### Without a terminal

Onboarding asks no memory question when `FLYWHEEL_HINDSIGHT_URL` is set. If that address answers `/health`, onboarding saves it. If it does not answer, onboarding uses a Hindsight that answers on `http://127.0.0.1:8888`, else it plans Embedded Hindsight.

In this case onboarding does not save an API key. Run `flywheel configure` afterwards, as in the next section, to save one.

## Switch an existing instance

`flywheel configure` changes the memory service. Give the key in `FLYWHEEL_HINDSIGHT_API_KEY`, so your shell history does not keep it. With `--memory cloud` in a terminal and no variable, `configure` asks for the key. With no `--memory` in a terminal, `configure` asks the same questions as onboarding.

For Hindsight Cloud:

```sh
FLYWHEEL_HINDSIGHT_API_KEY=<key> flywheel configure --memory cloud
```

For your own Hindsight:

```sh
FLYWHEEL_HINDSIGHT_API_KEY=<key> flywheel configure --memory external --memory-url https://hindsight.example.com
```

With `--memory external` and no variable, `configure` saves no key and removes a saved one. An instance already on Hindsight Cloud keeps its saved key when you give none.

`configure` checks the server and the key first. If the check fails, it changes nothing. If it passes, `configure`:

1. Writes the address in `config.json`.
2. Writes `FLYWHEEL_HINDSIGHT_API_KEY` in `.env`, or removes it when the new service has no key.
3. Removes `FLYWHEEL_HINDSIGHT_URL` from `.env`, because a value there wins over `config.json`.
4. Prints "Memory service: … It was …".

The key cannot hold a space or a `#`.

`configure` does not restart Flywheel. Run `flywheel service restart`. Without the background service, run `flywheel stop`, then `flywheel start`.

If `FLYWHEEL_HINDSIGHT_URL` is set in your shell, it wins over `config.json` for a Flywheel you start from that shell. `configure` prints a warning. Unset the variable.

When Flywheel starts and the memory service does not answer, Flywheel prints "memory service not reachable at `<address>`; memory features answer 502 until it is".

To check the connection, run `flywheel doctor hindsight`. See [Troubleshoot, update and roll back](./troubleshoot-update-rollback.md).

## Docker and Kubernetes

A server that the CLI does not start reads these variables:

| Variable | Value |
| --- | --- |
| `FLYWHEEL_HINDSIGHT_URL` | The Hindsight address. For Hindsight Cloud, `https://api.hindsight.vectorize.io`. |
| `FLYWHEEL_HINDSIGHT_API_KEY` | The API key. Leave it unset when your Hindsight has none. |

On Kubernetes, set the Helm value `memoryUrl` and put the key in the runtime Secret. See [Deploy on Kubernetes](./kubernetes.md#5-choose-the-hindsight-address). For Docker Compose, see [Run Flywheel with Docker Compose](./docker.md). All variables are in the [Configuration reference](./configuration.md).

With Hindsight Cloud, the decision model uses the same key. `FLYWHEEL_DECIDE_API_KEY` defaults to `FLYWHEEL_HINDSIGHT_API_KEY` when the Hindsight address ends in `.hindsight.vectorize.io` and `FLYWHEEL_DECIDE_URL` is the default `https://inference.hindsight.vectorize.io`. Flywheel does not send the key of any other Hindsight to the decision model.

## What happens to existing memory

The old memory service keeps its banks and documents. Flywheel does not copy them to the new one.

Each team keeps its bank ID, stored in `teams.hindsight_bank_id`. After the switch, Flywheel uses the same bank ID on the new service. Flywheel writes the bank's mission and disposition to the new service the next time a plan changes, a function is added to the team, or the organization's disposition changes.

Work product documents are bound to the service. The first time Flywheel delivers to a team bank, it records a SHA-256 hash of the Hindsight address and the API key. When either one changes, these things happen for that bank:

- Delivery of work product documents stops. Flywheel stores this error with each pending record in the database: "The Hindsight endpoint or credential differs from the recorded work-memory destination. Restore the original connection to reconcile this bank."
- `flywheel_find_similar_work` returns the state `provider_unavailable` and counts every eligible record as pending.
- `flywheel_read_similar_work` answers "This work source is unavailable."

A new API key on the same server has the same effect as a new server. To deliver work product documents again, go back to the address and key that the bank was first used with.

Feedback decision documents do not use this hash. Flywheel sends them to the bank on the current service.
