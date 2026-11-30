/**
 * The setup page for an assistant: `GET /setup.md`, and the same steps as HTML at `GET /setup`.
 *
 * A person runs Hindsight OS on their own computer and asks an assistant, such as Claude Code, to set it up. The page
 * gives the assistant the order of the calls. The person still picks the entry, gives every answer and connects
 * every tool. Spec: `docs/superpowers/specs/2026-11-04-setup-from-an-assistant.md`.
 *
 * The page reads no organization data. It is public, so it must not tell a reader what this install holds.
 */

/** Every API route the page names. The test checks each one against `/openapi.json`. */
export const SETUP_PAGE_ROUTES = {
  health: { method: "get", path: "/api/v1/health" },
  organizations: { method: "get", path: "/api/v1/companies" },
  entries: { method: "get", path: "/api/v1/solutions" },
  entry: { method: "get", path: "/api/v1/solutions/{key}" },
  start: { method: "post", path: "/api/v1/solutions/{key}/start" },
  instantiate: { method: "post", path: "/api/v1/companies/{companyId}/solutions/{key}/instantiate" },
  waiting: { method: "get", path: "/api/v1/companies/{companyId}/waiting" },
  requests: { method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/interactions" },
  accept: { method: "post", path: "/api/v1/companies/{companyId}/interactions/{id}/accept" },
} as const;

export interface SetupPageUrls {
  /** The API server, with no trailing slash. */
  api: string;
  /** The web app, with no trailing slash. */
  web: string;
}

function call(name: keyof typeof SETUP_PAGE_ROUTES, api: string): string {
  const route = SETUP_PAGE_ROUTES[name];
  return `\`${route.method.toUpperCase()} ${api}${route.path}\``;
}

/** The page as Markdown. Each line follows the writing rules in `CLAUDE.md`, because an assistant copies its voice. */
export function setupMarkdown({ api, web }: SetupPageUrls): string {
  return [
    "# Set up Hindsight OS for the boss",
    "",
    "These are instructions for an assistant that can send HTTP requests, such as Claude Code or Codex.",
    "The boss asked you to set up a team in Hindsight OS. This page gives the steps in order.",
    "This page gives no access. On one computer, the API needs no sign-in.",
    "",
    "The boss makes every decision. You ask the questions and send the boss's answers.",
    "",
    "## The server",
    "",
    `- API: ${api}`,
    `- Web app: ${web}`,
    `- Every route and body schema: \`GET ${api}/openapi.json\``,
    "",
    "Send and read JSON. An error body has `error.code` and `error.message`. Read the message and tell the boss.",
    "",
    "## 1. Check the server",
    "",
    `Send ${call("health", api)}. A 200 with \`status\` \`ok\` means the server is ready.`,
    "When the request fails, tell the boss that Hindsight OS is not running. Ask the boss to start it. Then stop.",
    "",
    "## 2. Ask the boss what to run",
    "",
    `Send ${call("entries", api)}. Each item is one entry: a team that runs one business function.`,
    "Show the boss the `name` and the `oneLine` of the entries that match the request of the boss.",
    "The boss picks the entry. Never pick one for the boss. When no entry matches, say so and stop.",
    "",
    "## 3. Read the entry",
    "",
    `Send ${call("entry", api)} with the entry's \`key\`.`,
    "`identity.forWho` says who the entry is for. Before you install, tell the boss what setup asks of the boss:",
    "",
    "- `startingWork.asksWhatToDo`: when `true`, the boss says what the team should do, in the boss's own words. The install needs it.",
    "- `startingWork.asks`: the start questions. The boss may skip each one. `field.kind` is `link`, `links`, `choice` or `text`.",
    "  An ask with `shownWhen` is asked only while the ask it names holds `shownWhen.answer`. A `null` answer means the boss left that ask empty.",
    "- `startingWork.jobs`: what only the boss can do, such as a sign-in. Each one becomes a setup request. One with `blocks` `true` holds the start.",
    "- `startingWork.connections`: the tools. No tool holds the start. `level` `required` says part of the work needs the tool. `fallback` says what the team does without it.",
    "- `identity.variables`: values the install needs, such as `team_name`. Ask the boss for each one.",
    "",
    "## 4. Install",
    "",
    `Send ${call("organizations", api)}. When the boss has one organization, use it.`,
    "When the boss has more than one, ask which one.",
    "",
    `- Into an organization: ${call("instantiate", api)}.`,
    `- When there is no organization: ${call("start", api)}. It makes one.`,
    "",
    "The body is `SolutionInstantiate`. Send `variables` with the boss's values.",
    "Never ask the boss what the team should do when the entry does not ask it. The entry's `name` and `oneLine` say it.",
    "When `startingWork.asksWhatToDo` is `true`, ask the boss what the team should do. Send it as `want`, in the boss's own words.",
    "Send `answers` with the boss's answer to each ask, by the ask's `key`. Each answer is a string, as in `{ \"your-site\": \"example.com\" }`. Never invent an answer. Leave out an ask the boss did not answer, and an ask that is not asked.",
    "For `link`, the value is the address or the handle. For `links`, the value is every address or handle the boss gave. For `choice`, the value is the `key` of an option. For `text`, the value is one short line.",
    "Send `timezone` with the boss's timezone, such as `Europe/London`, when you know it.",
    "Send `harness.kind` only when the boss names the agent program the team runs on. Leave it out for the default.",
    "Install once. When the request times out, send the request in step 5 before you install again.",
    "",
    "## 5. Find the setup requests",
    "",
    `Send ${call("waiting", api)}. Each group is one business function.`,
    "A function that waits for the boss has `businessFunctionStatus` `setting_up`. Its `questions` hold the setup requests.",
    "When the list has no group for the new function, nothing holds it. The team has started, and the lead has its first task.",
    `To read one request in full, send ${call("requests", api)} with its \`taskId\`.`,
    "A setup request has `payload.setup` `true`.",
    "",
    "## 6. Tell the boss about each request",
    "",
    "A setup request is a `confirmation`: something only the boss can do, such as a sign-in.",
    "Tell the boss what the request asks, in the request's own words.",
    `When the boss says it is done, send ${call("accept", api)}.`,
    "",
    "Rules:",
    "",
    "- Never confirm a request the boss did not do. Never answer from the entry's text or from an earlier conversation.",
    "- Send one answer at a time. Read the reply before you send the next one.",
    "",
    "## 7. Tools",
    "",
    "Connecting a tool is the boss's step. Never type a password, a key or a token for the boss.",
    "No tool holds the start. The team does the work that needs no account first, and the lead asks the boss for a tool when a task needs it.",
    "Tell the boss about each tool from step 3, and what the team does without it.",
    "The task for each tool stays open in the web app. Its page lists the ways to connect. The boss connects the tool and confirms it there.",
    "",
    "## 8. Check that setup is done",
    "",
    `Send ${call("waiting", api)} again. Setup is done when no group for the function holds a setup request.`,
    `Then give the boss the team's page: \`${web}/c/{organization slug}/teams/{team slug}\`.`,
    `Requests the boss must still answer are at \`${web}/c/{organization slug}/waiting\`.`,
    "",
    "## What you do not do",
    "",
    "- You do not approve work, send work out, change rules or delete anything. Those are the boss's, in the web app.",
    "- You do not create an organization, a team or a task in any other way.",
    "",
  ].join("\n");
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The same steps for a person who opens the link in a browser. The Markdown is the source; this shows it as text. */
export function setupHtml(urls: SetupPageUrls): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up Hindsight OS for the boss</title></head><body><main>
<p>These steps are for an assistant. Copy the link to this page into your assistant, or open <a href="${escapeHtml(`${urls.api}/setup.md`)}">the Markdown version</a>.</p>
<pre style="white-space:pre-wrap">${escapeHtml(setupMarkdown(urls))}</pre>
</main></body></html>`;
}
