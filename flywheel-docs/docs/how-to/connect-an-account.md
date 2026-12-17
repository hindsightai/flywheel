---
title: Connect an account
description: Read this when an agent needs a service it cannot reach yet, or when an agent asks you for access.
---

This page shows how to give your agents an account on an outside service, answer an agent's request for access, and take an account away.

## Before you start

- You need the Owner or Admin role. Other roles can open the Connectors page, but the connect buttons are hidden or disabled.
- Open **Settings**, then **Connectors**. The page has four sections in its left menu: **Connected accounts**, **Browse**, **Channels** and **Assistants**. This page covers the first two.

## The three ways to connect

Each service in the catalog lists the ways it can be connected. A service can have more than one.

| Way | What you need | Where the credential goes |
| --- | --- | --- |
| Built in | A sign-in with the vendor in your browser, or an API key from the vendor. Some services also ask for the address of their MCP server. | The organization's vault. |
| Composio | A Composio account and its consumer API key. Then a sign-in to each service inside Composio. | The Composio key goes to the vault. Composio holds each service's sign-in. |
| Arcade | An Arcade account, a gateway you created in Arcade, and either an Arcade sign-in or an Arcade API key with a user ID. Then a sign-in to each service inside Arcade. | The Arcade credential goes to the vault. Arcade holds each service's sign-in. |

The vault stores each credential encrypted. Flywheel never shows a stored credential again. See [Data and privacy](../concepts/data-and-privacy.md).

## Connect a built-in service

1. On the Connectors page, select **Add account**. The **Browse** section opens.
2. Search for the service in **Search connectors**. To see only built-in services, select the **Built in** filter.
3. Select **Connect** on the service's card. The **Connect {service}** dialog opens.
4. If the service offers more than one method, choose one. Each method has its own button at the top of the dialog.
5. Complete the method:
   - A sign-in method shows **Sign in**. Select it. The vendor's sign-in page opens in a new tab. Sign in there.
   - An API key method shows one field for each value the vendor issues. Paste the values and select **Connect**.
   - If the dialog shows **Server address**, enter the address of the service's MCP server for your account.
6. While the sign-in tab is open, the card shows **Waiting…**. Use **Open sign-in page** to reopen the tab, **Restart sign-in** to start again, or **Cancel** to stop waiting.

When the connection succeeds, Flywheel reads the service's list of tools. The card shows **Connected**. The account appears under **Connected accounts**.

Google Workspace services share one OAuth client per organization. The first time, the dialog shows **Set up Google Workspace sign-in**. Create a Web application OAuth client in Google Cloud. Add the **Authorized redirect URI** that the dialog shows. Paste the **Client ID** and **Client secret**, then select **Save Google app**. After that, select **Sign in with Google**.

The dialog also lists **Other ways** to connect the same service, such as through Composio or Arcade.

## Set up a Composio or Arcade account

Set up the aggregator account once. After that, you connect each service through it.

1. Go to **Browse** and scroll to **Your accounts**. There is one card for each aggregator, with its status: **Not connected**, **Connected**, **Unreachable** or **Key refused**.
2. Select **Connect** on the card.

For Composio:

1. Paste the key in **Composio API key**. Use the key on Composio's Sessions & API Key page, the one Composio says to send as `x-consumer-api-key`. A project API key from Composio's REST documentation does not work.
2. Leave **MCP endpoint** at `https://connect.composio.dev/mcp` unless Composio gave you a different address.
3. Select **Connect**.

For Arcade:

1. Create a gateway in Arcade and choose its tools.
2. Paste the gateway's URL in **Gateway URL**.
3. Select **Sign in with Arcade**. Arcade opens in a new tab. The dialog closes when the account is connected.
4. To use a key instead, select **Use an API key instead**. Paste an Arcade API key in **Arcade API key**. In **Acts as**, enter the Arcade user your agents act as. Arcade holds each service's sign-in against that user, so the user ID decides which accounts the agents reach. Select **Connect**.

Flywheel stores the credential, then checks it against the aggregator. The card shows the result. A connected card shows how many tools the aggregator exposes, when it was last checked, and for Arcade the user the agents act as.

The **Your accounts** list also has cards for Zapier and Executor. Zapier takes the complete MCP URL that Zapier generates, because the token is inside the URL. Executor takes the address of your Executor MCP server and a sign-in or a token.

## Connect a service through Composio or Arcade

1. In **Browse**, find the service. Its card lists its sources, such as `Built in · Composio`.
2. To choose the aggregator, select the **Composio** or **Arcade** filter first. Without a filter, a service with a built-in method uses that method. Otherwise the card uses an aggregator you have connected, or else the first aggregator that offers the service.
3. Select **Connect**. The service's sign-in opens in a new tab, inside the aggregator. Sign in there.
4. The card shows **Waiting…** until the aggregator reports the service as connected.

To add a second account of the same service through Composio, select **Add another account** on a connected card.

When a Composio account is connected, **Browse** checks which services you already connected inside Composio. The line above the search box shows the count. Select **Check again** to repeat the check.

If you start an aggregator connection before the aggregator account exists, the way shows **Set up Composio first** or **Set up Arcade first**. Selecting it opens the aggregator's dialog. After you connect the aggregator account, Flywheel finishes the service connection and returns you to the page you started from.

## Read the Connected accounts section

**Connected accounts** shows one card for each connected service.

- A built-in connection shows its health: **Connected**, **Having trouble**, **Not reachable**, **Needs a credential** or **Not checked yet**. The line under it reads `Direct connection`, the credential type and the number of tools.
- A service connected through an aggregator shows the number of accounts and the aggregator, such as `2 accounts · Via Composio`. Each account is a link to its own page.
- When a credential is missing, the card says which key is missing. Select **Add it** to store it on the **Secrets** page.

Open a card to see the account page. It has three tabs:

- **Account** shows the **On** switch, the health, and **What it can reach**, the list of tools with the permission of each for every team. Select **Refresh tools** to read the tool list again.
- **Available to** shows which teams and agents can use the account. Under **Eligibility**, every agent in the organization can use the account until you clear **Available to every agent in the organization** and pick teams. Under **Explicit grants**, you can give one agent access or remove it.
- **Activity** shows the access checks and the tool calls on this account.

What each tool may do once a team can reach it is set on the Tools page. See [Set which tools a team can use](tool-permissions.md).

## Answer an access request

An agent asks for access when its work needs an account it cannot reach. The request appears at the top of **Connected accounts** under **Needs attention**, with a count. The same section lists connected accounts that have a problem, such as an expired sign-in.

1. Select **Review access** on the card. The card shows the account the agent asked for, the reason, and the team that asked.
2. Pick one answer:
   - Select a way to connect. The card lists the ways the service offers: a built-in method, **Connect with Composio**, **Connect with Arcade**, or a sign-in in the built-in browser.
   - If a saved browser login of the same account exists, the card asks whether to use it. Select **Yes** or **No**, or **Use {name}**.
   - If the request is for an account the catalog does not know, select **Connect {account}** to search for it in **Browse**.
   - To refuse, select **Say no** or **Decline**.
3. After you connect, the team checks the access. The request moves to **With the team** and shows **The team is checking access.**

A request can also point to an account you already connected. Then **Review access** opens that account's page, with the request shown on it.

## Disconnect or turn off an account

To disconnect a Composio or Arcade account:

1. Go to **Browse**, then **Your accounts**.
2. Select **Disconnect** on the card.

Flywheel deletes the aggregator's connection, its tools, its grants and its stored keys. Every service you reached through that aggregator stops working for your agents. The card returns to **Not connected**.

To stop a built-in connection:

1. Open its card under **Connected accounts**.
2. On the **Account** tab, turn off **On**.

Flywheel keeps the connection and its credential. Nothing can call the connection until you turn it back on.

To stop one agent from using a service without changing the connection, use the agent's **Tools** page. See [Set which tools a team can use](tool-permissions.md).

## Composio actions appear after the first call

A Composio connection reaches its actions through a few general tools. Flywheel does not list each Composio action in advance. An action appears on the Tools page and on an agent's **Tools** page after an agent has called it, or after someone gave it a setting. Until then, the **Every other tool** row decides what the agents may do with it. An agent's **Tools** page shows **No actions seen yet** for such a service.

Arcade, Zapier, Executor and built-in connections list their tools when they connect.
