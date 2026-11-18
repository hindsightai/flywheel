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
  respond: { method: "post", path: "/api/v1/companies/{companyId}/interactions/{id}/respond" },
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
    "# Set up Hindsight OS for a person",
    "",
    "These are instructions for an assistant that can send HTTP requests, such as Claude Code or Codex.",
    "The person asked you to set up a team in Hindsight OS. This page gives the steps in order.",
    "This page gives no access. On one computer, the API needs no sign-in.",
    "",
    "The person makes every decision. You ask the questions and send the person's answers.",
    "",
    "## The server",
    "",
    `- API: ${api}`,
    `- Web app: ${web}`,
    `- Every route and body schema: \`GET ${api}/openapi.json\``,
    "",
    "Send and read JSON. An error body has `error.code` and `error.message`. Read the message and tell the person.",
    "",
    "## 1. Check the server",
    "",
    `Send ${call("health", api)}. A 200 with \`status\` \`ok\` means the server is ready.`,
    "When the request fails, tell the person that Hindsight OS is not running. Ask them to start it. Then stop.",
    "",
    "## 2. Ask the person what to run",
    "",
    `Send ${call("entries", api)}. Each item is one entry: a team that runs one business function.`,
    "Show the person the `name` and the `oneLine` of the entries that match their request.",
    "The person picks the entry. Never pick one for them. When no entry matches, say so and stop.",
    "",
    "## 3. Read the entry",
    "",
    `Send ${call("entry", api)} with the entry's \`key\`.`,
    "`identity.forWho` says who the entry is for. Before you install, tell the person what setup asks of them:",
    "",
    "- `goals`: what the person can be trying to do. Each goal sets the north star and the defaults. The first goal is the default.",
    "- `startingWork.asks`: the questions. Each one is optional unless `required` is `true`. An empty answer takes the `default`.",
    "- `startingWork.jobs`: what only a person can do, such as a sign-in. Each one becomes a setup request.",
    "- `startingWork.connections`: the tools. `level` says if a tool is required or recommended. `fallback` says what the team does without it.",
    "- `identity.variables`: values the install needs, such as `team_name`. Ask the person for each one.",
    "",
    "## 4. Install",
    "",
    `Send ${call("organizations", api)}. When the person has one organization, use it.`,
    "When they have more than one, ask which one.",
    "",
    `- Into an organization: ${call("instantiate", api)}.`,
    `- When there is no organization: ${call("start", api)}. It makes one.`,
    "",
    "The body is `SolutionInstantiate`. Send `variables` with the person's values.",
    "Send `goal` with the key of the goal the person picked. Send `answers` with the person's answer to each ask, by the ask's `key`. Leave out an ask the person did not answer.",
    "Send `timezone` with the person's timezone, such as `Europe/London`, when you know it.",
    "Send `harness.kind` only when the person names the agent program the team runs on. Leave it out for the default.",
    "Install once. When the request times out, send the request in step 5 before you install again.",
    "",
    "## 5. Find the setup requests",
    "",
    `Send ${call("waiting", api)}. Each group is one business function.`,
    "The new function has `businessFunctionStatus` `setting_up`. Its `questions` hold the setup requests.",
    `To read one request in full, send ${call("requests", api)} with its \`taskId\`.`,
    "A setup request has `payload.setup` `true`.",
    "",
    "## 6. Ask each question and send the answer",
    "",
    "Ask the person each question in the request's own words. Send what the person says.",
    "",
    `- \`kind\` \`questions\`: send ${call("respond", api)}. The body is \`{ "answers": [{ "questionId": "answer", "optionIds": [...] }] }\`. Use the option ids from \`payload.questions[0].options\`. When the person answers in their own words, send \`otherText\` and no option.`,
    `- \`kind\` \`confirmation\` with \`payload.inWords\` \`true\`: send ${call("accept", api)} with \`{ "note": "<the person's words>" }\`. An empty note is refused.`,
    "- `kind` `confirmation` for a tool: see step 7.",
    "",
    "Rules:",
    "",
    "- Never invent an answer. Never answer from the entry's text or from an earlier conversation.",
    "- When the person does not know, tell them what the team does without the answer. Do not send a guess.",
    "- Send one answer at a time. Read the reply before you send the next one.",
    "",
    "## 7. Tools",
    "",
    "Connecting a tool is the person's step. Never type a password, a key or a token for them.",
    `For each tool request, give the person the link to its task: \`${web}/c/{organization slug}/tasks/{taskIdentifier}\`.`,
    "The task page lists the ways to connect. The person connects the tool and confirms it there.",
    "A recommended tool, and an ask with `blocks: false`, is not in the waiting list. The team starts without it.",
    "Tell the person about each one from step 3, and what the team does without it. The task for it stays open in the web app.",
    "",
    "## 8. Check that setup is done",
    "",
    `Send ${call("waiting", api)} again. Setup is done when no group for the function holds a setup request.`,
    `Then give the person the team's page: \`${web}/c/{organization slug}/teams/{team slug}\`.`,
    `Requests the person must still answer are at \`${web}/c/{organization slug}/waiting\`.`,
    "",
    "## What you do not do",
    "",
    "- You do not approve work, send work out, change rules or delete anything. Those are the person's, in the web app.",
    "- You do not create an organization, a team or a task in any other way.",
    "",
  ].join("\n");
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The same steps for a person who opens the link in a browser. The Markdown is the source; this shows it as text. */
export function setupHtml(urls: SetupPageUrls): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up Hindsight OS for a person</title></head><body><main>
<p>These steps are for an assistant. Copy the link to this page into your assistant, or open <a href="${escapeHtml(`${urls.api}/setup.md`)}">the Markdown version</a>.</p>
<pre style="white-space:pre-wrap">${escapeHtml(setupMarkdown(urls))}</pre>
</main></body></html>`;
}
