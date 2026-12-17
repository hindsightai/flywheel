---
title: Store and use secrets
description: Follow this when an agent or a connection needs an API key or a token, or when you must replace or delete one.
---

This page shows how to store a secret in the organization's vault, replace it, delete it, and answer an agent that asks for one. For how Flywheel encrypts secrets and where the key lives, see [Data and privacy](../concepts/data-and-privacy.md#how-secrets-are-encrypted).

## Prerequisites

- To store, replace or delete a secret, or to answer a credential request, you need the owner or admin role.
- Every member can open the Secrets page and see the keys. Nobody can see a stored value.
- The instance must have its secrets key. Without it, the page shows "… is not reachable, so nothing can be stored or resolved right now." Run `flywheel onboard` to create the key. See [Troubleshoot, update and roll back](../self-hosting/troubleshoot-update-rollback.md).

## Open the Secrets page

1. Open the account menu at the foot of the sidebar and select **Organization settings**.
2. Select **Secrets**.

The address is `/c/<slug>/settings/secrets`. The old address `/c/<slug>/secrets` opens the same page.

Each row shows the key, the version number and the first 8 characters of the value's SHA-256 fingerprint. It also shows "Last used" with a date, or "Not used yet".

## Add a secret

1. Click **Add a secret**.
2. Type the **Key**. The field changes letters to uppercase as you type.
3. Type the **Value**.
4. Click **Save**. The message reads "<KEY> is stored."

| Field | Rule |
| --- | --- |
| Key | 2 to 64 characters. Starts with an uppercase letter. Then uppercase letters, digits and `_`. Example: `NOTION_TOKEN`. |
| Value | 1 to 16,384 characters. |

If you save a key that exists, Flywheel stores the value as a new version. If the value is the same as the current value, nothing changes.

## Replace a value

1. On the secret's row, click **Replace the value**.
2. Type the new **Value** in the dialog "Replace <KEY>".
3. Click **Save**. The message reads "<KEY> has a new value."

The new value becomes the current version. The old version stays in the history with the status **Replaced**. A binding reads the latest version by default, so the next tool call uses the new value.

## Read the history of a secret

Click **History** on the row. It shows two lists.

| List | Each line shows |
| --- | --- |
| **Versions** | The version number, the status **In use** or **Replaced**, the fingerprint and the date. |
| **Where it is used** | "<name> uses this key." for each connection or agent that reads the key. "Nothing uses this yet." when none does. |

Use the fingerprints to tell two versions apart. The fingerprint does not reveal the value.

## Delete a secret

1. On the row, click **Delete**.
2. In "Delete <KEY>?", click **Delete secret**. The message reads "<KEY> is gone."

Flywheel refuses the delete while a connection or an agent still requires the key. The row then says "… still uses this key. Remove it there first." **History** shows what uses the key under **Where it is used**. To remove a connection, see [Connect an account](connect-an-account.md).

You cannot recover a deleted value.

## Answer an agent that asks for a credential

An agent asks with the tool `flywheel_request_credential`. A team lead can ask by default. Another agent can ask only when it holds the claim `tools:request`. Its **Trust** section lists the claim as **Ask for a credential**.

The agent gives a key and one sentence on what the key is for. There are two kinds of request.

| Kind | The agent asks for | When you approve |
| --- | --- | --- |
| `secret` | A key that the organization does not have. | Flywheel stores the value you type under that key. |
| `binding` | Permission to use a key that the organization has, on one connection. | Flywheel binds the key to the connection. A connection to a local MCP server over stdio gets it as `env.<KEY>`. Any other connection gets it as `headers.Authorization`. |

Flywheel refuses a `secret` request for a key that exists, and a `binding` request for a key that does not exist. An agent cannot ask for the same key twice while the first request waits.

While the request waits, the task shows "<agent> is waiting for a credential: <KEY>."

To answer:

1. Open the request in the Inbox. It shows the agent's reason, the key and the connection.
2. For a `secret` request, type the value under **Credential value**.
3. Click **Approve**, or click **Decline**.

Flywheel wakes the agent with your answer either way. A request expires 7 days after the agent asks. Flywheel checks for expired requests every minute. An expired request wakes nobody. For the other kinds of request, see [Work through the inbox](inbox.md).

## How an agent receives a secret during a run

An agent cannot read a stored value through Flywheel's API. A value reaches a run in three ways.

### Model provider keys in the run's environment

Flywheel reads these 6 keys from the vault at the start of every run, for every agent in the organization:

- `CLAUDE_CODE_OAUTH_TOKEN`
- `ANTHROPIC_API_KEY`
- `OPENAI_API_KEY`
- `OPENROUTER_API_KEY`
- `GEMINI_API_KEY`
- `CURSOR_API_KEY`

Each key that exists in the vault becomes an environment variable of the run. The Claude Code, Codex and Command harnesses pass these variables to the process they start. The Webhook harness starts no process, so these values do not leave the server. Other vault keys reach a run only in the two ways below. See [Agent harnesses](../concepts/harnesses.md).

### Credentials on a tool call

A connection reads its credential through a binding to a vault key. When an agent calls a tool of that connection, Flywheel reads the bound value and adds it to the call. The agent does not receive the value. See [Connectors and tool permissions](../concepts/connectors-and-permissions.md).

### Environment variables from a connection

An agent's harness configuration can list environment variables to fill from a connection. Flywheel reads the value from the connection when the run starts. If the connection or its value is missing, the run fails and says which connection to connect. Flywheel replaces each such value with `<secret>` in the run's log and events, when the value has at least 4 characters.

## Other places that take a vault key

- A skill source for a private repository takes a key in **Credential, by vault key**. See [Give agents skills and documents](skills-and-documents.md#add-a-skill-source).
- A missing credential on a connection card has an **Add it** link to the Secrets page. See [Connect an account](connect-an-account.md).

A public routine trigger has its own secret. That secret is not in the vault. See [Schedule recurring work with routines](routines.md#public-triggers).
