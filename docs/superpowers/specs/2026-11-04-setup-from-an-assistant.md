# Setup from an assistant

Date: 2026-11-04. Status: approved by Chris on 2026-11-04 and built. Questions Q1 to Q3 are still open. The build
uses the defaults this spec states: the catalog page only, the assistant asks each question, and no activity mark.

## 1. What this is for

A person runs Hotsauce on their own computer. They also use an assistant that can run commands, such as
Claude Code or Codex. They tell the assistant: "Set up Hotsauce to run my SEO content." Today the assistant
can do it, but it must first read 444 routes in `/openapi.json` to learn the order. This spec adds two things:

1. **A setup page for assistants**: `GET /setup.md`. It gives the steps in order.
2. **A "Copy setup prompt" control** in the web app. It copies one sentence that points the assistant at that page.

The person still makes every decision. The assistant asks the setup questions and sends the person's answers.

## 2. What exists today

Checked on 2026-11-04 against the server on 127.0.0.1:4800.

| Need | Where it is |
| --- | --- |
| No sign-in on one computer | The default IDENTITY slot returns the seeded operator for every request (`apps/server/src/auth/current-user.ts`, `localOperator`). |
| The route list | `GET /openapi.json`, OpenAPI 3.1, 444 paths (`apps/server/src/app.ts:939`). |
| The entries | `GET /api/v1/solutions`, `GET /api/v1/solutions/{key}`. Each entry carries `startingWork.asks` and `startingWork.connections`. |
| Install | `POST /api/v1/solutions/{key}/start` (makes the organization if there is none) and `POST /api/v1/companies/{companyId}/solutions/{key}/instantiate`. Body: `SolutionInstantiate` (`name`, `variables`, `strategies`, `harness`, `team`). |
| The setup questions after install | One task for each ask and each connection, each with one request marked `setup` (`apps/server/src/services/setup.ts`). `GET /api/v1/companies/{companyId}/waiting` lists them. |
| Answer a `do` ask | `POST .../interactions/{id}/accept` with `{ "note": "<the answer>" }`. An ask with `inWords` refuses an empty note. |
| Answer a `decide` ask | `POST .../interactions/{id}/respond` with one answer, `questionId` `answer`. |
| Connect a tool | `POST .../connectors/{identity}/connect`. Sign-in and keys happen in the browser. |

Nothing tells an assistant this order. The MCP door for outside assistants (`/mcp/public`, 18 tools) has no
tool to list entries, install one or answer a setup request.

## 3. The setup page

`GET /setup.md` on the API server, with `Content-Type: text/markdown`. `GET /setup` returns the same steps as
HTML for a person. No sign-in. The page reads no organization data, so it can be public.

### 3.1 What the page says, in this order

1. **What the page is.** Instructions for an assistant that sets up Hotsauce for a person. The page gives no access.
2. **The server.** The API base URL of this install, from the server's own configuration. Never from a request header.
3. **Check the server.** One request that proves the API answers, and what to do when it does not.
4. **Ask the person what they want run.** List the entries with `GET /api/v1/solutions`. Show the person the
   name, one line and "for who" of the entries that match. The person picks. The assistant never picks an
   entry for the person.
5. **Read the entry.** `GET /api/v1/solutions/{key}`. Tell the person the questions in `startingWork.asks` and
   the tools in `startingWork.connections` before installing, so they know what comes next.
6. **Install.** Which of the two install routes to use, and when: `start` when there is no organization the
   person chose, `instantiate` for an existing one. Which body fields to send. The `harness` field: send the
   harness the person runs, or leave it out for the default.
7. **Find the setup requests.** `GET /api/v1/companies/{companyId}/waiting`. Which items are setup requests.
8. **Ask each question and send the answer.** Ask the person each question in the request's own words. Send
   the person's words. For each request kind, the route and the body. Rules:
   - Never invent an answer. Never answer from the entry's examples or from earlier conversations.
   - When the person does not know, say so to the person. Do not send a guess.
   - One request, one answer. Check the reply before the next one.
9. **Tools.** For each connection request, give the person the link to the connector page in the web app.
   Connecting a tool is the person's step. The assistant never types a password, a key or a token. A
   `recommended` tool can wait. Tell the person what the team does without it, from `fallback`.
10. **Check that setup is done.** `waiting` has no setup request for the function. Tell the person the team
    starts now and give the link to the team dashboard.
11. **What the assistant does not do.** It does not approve work, send work out, change rules or delete
    anything. Those are the person's, in the web app.

### 3.2 Rules for the page itself

- It follows `CLAUDE.md` "Writing". It names no domain and gives no example answers to copy.
- It names routes and body fields. It does not copy the OpenAPI schemas. It links to `/openapi.json` for them.
- Its routes are listed once, in `SETUP_PAGE_ROUTES` (`apps/server/src/services/setup-page.ts`). A test fails when
  one of them is not in `/openapi.json`.
- It says which steps need the person: picking the entry, every answer, every tool connection.

## 4. "Copy setup prompt"

A control in the web app copies one sentence to the clipboard. The sentence names the setup page URL and asks
the assistant to follow it and to ask the person each question. The control shows the sentence before copying,
and shows it as selectable text when the clipboard is not available.

Where it goes: the catalog page (`apps/web/src/app/[locale]/catalog/page.tsx`), next to the heading. See
question Q1.

Copy lives in `apps/web/src/messages/en.json`. `pnpm lint:words` passes.

## 5. Tests

- Server: `GET /setup.md` returns 200, `text/markdown`, and names each route in section 3.1. A test fails when
  one of those routes is not in `/openapi.json`.
- Server: the page reads no organization rows.
- Web: the control copies the sentence with the configured API URL. It shows the text when the clipboard fails.
- A walk: on a new local organization, Claude Code follows only the copied sentence. It installs an entry, asks
  each setup question in chat, sends the answers and stops at the tool step. Record each request it made.

## 6. Out of scope

- CLI commands (`hindsight-os entries`, `install`, `answer`).
- New MCP tools for outside assistants.
- A hosted install, where requests need a sign-in. The page names the local install only.
- An assistant that designs a team for a goal no entry covers.

## 7. Open questions for Chris

- **Q1.** Where does "Copy setup prompt" go: the catalog page, the organization settings, or both? The catalog
  mock (`specs/mocks/catalog.html`) has no place for it.
- **Q2.** May the assistant pass on what the person said earlier in the same chat as an answer, if the person
  confirms it? Section 3.1 step 8 says it asks each question.
- **Q3.** Should the install route record that an assistant made the install, for the activity list? Today
  every local request is the operator.
