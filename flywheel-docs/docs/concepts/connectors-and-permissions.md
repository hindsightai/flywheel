---
title: Connectors and tool permissions
description: Read this to understand how a connected account's tools reach an agent, and how Flywheel decides whether a tool call runs, waits for you or is refused.
---

A connector gives agents the tools of an outside service. This page explains how those tools reach an agent and how Flywheel decides each call. It applies to every team. The steps are in [Connect an account](../how-to/connect-an-account.md) and [Set which tools a team can use](../how-to/tool-permissions.md).

## Ways to connect

| Way | What Flywheel connects to | What the vault stores |
| --- | --- | --- |
| Built in | The service's own server, over `mcp_http`, `local_stdio` or `rest_api`. | The service's sign-in token or API key. |
| Composio | `https://connect.composio.dev/mcp` by default. | `COMPOSIO_API_KEY`, sent as `x-consumer-api-key`. |
| Arcade | A gateway you created in Arcade, with the tools you chose. | `ARCADE_MCP_AUTHORIZATION`, a bearer token. |
| Zapier | The MCP server you built in Zapier. | `ZAPIER_MCP_URL`, because the token is part of the URL. |
| Executor | An Executor MCP server at your address. | `EXECUTOR_MCP_AUTHORIZATION`, from a sign-in or a token. |

Composio, Arcade, Zapier and Executor are aggregators. You connect one aggregator account, then sign in to each service inside the aggregator. The aggregator keeps those sign-ins.

## How a tool reaches the agent

When an account connects, Flywheel reads the server's tool list. It stores one catalog row for each tool, named `<application key>__<tool name>`. **Refresh tools** reads the list again. Flywheel also stores a risk of `read`, `write` or `destructive` for each tool, from its MCP annotations and the first word of its name.

Each run starts the `flywheel` MCP server. See [How Flywheel works](how-flywheel-works.md#the-flywheel-mcp-server). After its built-in tools, the server asks the API for the connector tools this agent may use. It adds each one as `flywheel_<application key>__<tool name>`. Each description ends with "(through" and the connection's name. The code is in `packages/agent-mcp/src/dynamic.ts`.

The API leaves a tool out of the list when the tool is outside the agent's account scope, when the agent's switch for the service is off, or when the tool is Off. A tool set to Ask me first stays in the list.

## Why Composio actions appear late

Composio's endpoint lists meta-tools instead of the actions of each service. Flywheel reads these:

| Meta-tool | What it does |
| --- | --- |
| `COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_GET_TOOL_SCHEMAS` | Find actions and read their inputs. They run nothing. |
| `COMPOSIO_EXECUTE_TOOL`, `COMPOSIO_MULTI_EXECUTE_TOOL` | Run the actions their arguments give by slug. A slug is the service prefix and the action, in capitals. |
| `COMPOSIO_MANAGE_CONNECTIONS` | Adds and removes accounts of the services its arguments give. |

So a Composio connection's catalog holds only meta-tools. Flywheel learns a slug from the arguments of an execute call, and each call record keeps up to 20 slugs. The Tools page lists, for a Composio connection:

- Each meta-tool that runs no other tool.
- Each slug that a past call ran. `calledSlugsOf` in `apps/server/src/services/tool-permissions.ts` reads them.
- Each slug that has a permission setting.
- One **Every other tool** row, tool name `*`, for every action with no setting of its own.

An action therefore appears only after an agent calls it or a person gives it a setting.

An execute call reads the permission of each slug it gives. The strictest one decides. Flywheel refuses an execute call whose slugs it cannot read.

An Arcade gateway lists each tool you chose on it. Each Arcade tool gets its own catalog row when you connect, and the Tools page lists it at once. Zapier, Executor and built-in connections work the same way.

## Account scope

Account scope decides which agents can reach a tool. Set it on the account page, **Available to** tab, under **Eligibility**.

| Scope | Who can reach the tool |
| --- | --- |
| No setting, or **Available to every agent in the organization** | Every agent. |
| A list of teams | The agents of those teams. An agent on no team reaches only tools available to every agent. |

Flywheel stores the scope for each service of a connection. An aggregator connection holds one service for each toolkit, so each Composio service can have its own scope. When an agent cannot reach every service of a Composio connection, an execute call passes only when each service it gives is in reach.

The switch on an agent's **Tools** page turns one service off for one agent. The scope does not change.

## How Flywheel decides a call

Permission settings belong to a business function. The how-to pages call them team settings, because most teams hold one business function.

Flywheel first finds the business functions the call works for. It takes the first match:

1. The task's business function.
2. The business function of the routine that created the task.
3. The function the agent leads, or the agent's own business function.
4. The functions of the agent's team, all of them when there are two or more.
5. Every function of the organization.

For each function, `decidingRow` reads four levels:

| Level | Setting | Where you set it |
| --- | --- | --- |
| 1 | The function's setting for the tool | The team's **Tools** page |
| 2 | The function's `*` setting | The team's **Tools** page |
| 3 | The setting for the tool for every team | **Settings** > **Tools**, **Every team** |
| 4 | The `*` setting for every team | **Settings** > **Tools**, **Every team** |

An Off at any level wins. Otherwise the first level with a setting decides. With no setting, the tool is Allow.

When the call works for more than one function, each function gets its own result. The strictest result decides: Off, then Ask me first, then Allow. An Allow in one function never hides an Ask me first in another.

A rule can still hold a call that the permission allows, and a limit under **Limits** can refuse it. See [Approvals](approvals.md).

## Effect labels

Each tool has an effect: delete, spend, publish or other. The team's Tools page shows **Can delete**, **Can spend** or **Can publish**. The label never changes a permission.

`toolEffect` in `packages/shared/src/domain/tool-permission.ts` decides the effect in this order:

1. The MCP annotation `destructiveHint: true` gives delete.
2. A catalog row with no stored annotations and a stored risk of `destructive` gives delete.
3. The first word of the tool name decides. For a Composio slug, the first word after the service prefix decides. For a slug of an unknown service, the strictest effect of any word decides.

The verb lists are in [Set which tools a team can use](../how-to/tool-permissions.md#read-the-effect-labels).

## Access requests

An agent asks for an account with `flywheel_request_access`. It gives the account, one sentence on what the work needs, and optionally the service or the kind of tool. With a service or a kind, the request lists every way to connect it.

The request appears on the Connectors page under **Needs attention**, and in the Inbox under **Browser requests**. Only an Owner or an Admin can answer it. An organization has at most one open request for each account.

Flywheel refuses a request for web search or web fetch, because you set those on the Tools page. It also refuses a request that a saved browser login already answers, unless the agent reports what it saw with that login.

A request is `pending`, `connected` or `declined`. Your answer wakes the agent on the task it asked from. After a sign-in for one account or workspace, the agent checks what the service shows before it goes on. The request reads "The team is checking access." meanwhile.
To ask for a key or a token, an agent makes a credential request. See [Approvals](approvals.md).
