import { arr, str } from "./payload";
import { fence } from "./safe-text";
import type { AnsweredAccount, AnsweredInteraction, OpenQuestion, PromptInput } from "./types";

/** The label the asking agent wrote for an id, quoted; an id whose option the payload no longer carries shows as the id. */
function labelFor(options: unknown, id: string): string {
  const hit = arr(options).find((o) => typeof o === "object" && o !== null && str((o as { id?: unknown }).id) === id) as { label?: unknown } | undefined;
  return JSON.stringify(hit ? str(hit.label) : id);
}

/**
 * Rendered the way every section renders people's text: our labels on the outside, and every sentence a person typed
 * in its own `fence`. Titles, names and the labels the asking agent wrote are `JSON.stringify`d on their label line, so
 * none of them can open a section of its own.
 */
function renderAnswer(a: AnsweredInteraction): string[] {
  const out: string[] = ["", `### ${JSON.stringify(a.title)}: ${a.status} by ${JSON.stringify(a.answeredBy)} (${a.answeredAt})`];
  switch (a.kind) {
    case "questions": {
      for (const raw of arr(a.payload.questions)) {
        const q = raw as { id?: unknown; prompt?: unknown; options?: unknown };
        const given = arr(a.result.answers).find((x) => str((x as { questionId?: unknown }).questionId) === str(q.id)) as { optionIds?: unknown; otherText?: unknown } | undefined;
        out.push("", `You asked: ${JSON.stringify(str(q.prompt))}`);
        const chosen = arr(given?.optionIds).map((id) => labelFor(q.options, str(id)));
        out.push(chosen.length > 0 ? `The boss chose: ${chosen.join(", ")}` : "The boss chose none of the options.");
        const other = str(given?.otherText).trim();
        if (other) out.push("The boss typed this instead:", fence(other));
      }
      break;
    }
    case "confirmation":
    case "checkbox_confirmation": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`, a.status === "rejected" ? "The boss declined." : "The boss approved.");
      if (a.kind === "checkbox_confirmation") {
        const ticked = arr(a.result.selectedOptionIds).map((id) => labelFor(a.payload.options, str(id)));
        out.push(ticked.length > 0 ? `The boss ticked: ${ticked.join(", ")}` : "The boss ticked nothing.");
      }
      break;
    }
    case "item_verdicts": {
      out.push("", `You asked: ${JSON.stringify(str(a.payload.prompt))}`);
      for (const raw of arr(a.result.verdicts)) {
        const v = raw as { id?: unknown; verdict?: unknown; reason?: unknown };
        const label = labelFor(a.payload.items, str(v.id));
        out.push(`- ${label}: ${str(v.verdict)}`);
        const why = str(v.reason).trim();
        // The fence opens at column 0, never indented under the bullet, so the backtick run is the only thing that ends it.
        if (why) out.push(`Why the boss said that about ${label}:`, fence(why));
      }
      break;
    }
    case "suggested_tasks": {
      // `accept` with no `selectedClientKeys` created every suggestion (the service's `selected ?? payload.tasks`).
      const keys = a.result.selectedClientKeys === undefined ? null : arr(a.result.selectedClientKeys).map((k) => str(k));
      const taken = arr(a.payload.tasks)
        .filter((t) => keys === null || keys.includes(str((t as { clientKey?: unknown }).clientKey)))
        .map((t) => JSON.stringify(str((t as { title?: unknown }).title)));
      out.push("", a.status === "rejected" || taken.length === 0 ? "The boss created none of the tasks you suggested." : `The boss created these as subtasks of this task: ${taken.join(", ")}`);
      break;
    }
    case "approve": {
      out.push("", `You asked for approval: ${JSON.stringify(str(a.payload.title))}`, a.status === "rejected" ? "The boss refused it. The act did not happen." : "The boss approved it.");
      if (a.result.effectState === "failed" && a.status !== "rejected") out.push(`The act failed: ${str(a.result.effectError)}`);
      const note = str(a.result.note).trim();
      if (note) out.push("The boss wrote:", fence(note));
      break;
    }
  }
  // Every verb but `verdicts` can carry one reason, and a decline usually does; `item_verdicts` carries one per item instead.
  const reason = str(a.result.reason).trim();
  if (reason) out.push("The reason of the boss, in the words of the boss:", fence(reason));
  return out;
}

/** One answered request for an account: who answered, and how the account is connected or that the boss said no. */
function renderAccount(a: AnsweredAccount): string[] {
  const account = JSON.stringify(a.account);
  const out: string[] = ["", `### The account ${account}: ${a.status} by ${a.answeredBy === null ? "the server" : JSON.stringify(a.answeredBy)} (${a.answeredAt})`, "", `You asked the boss for the account ${account}.`];
  if (a.status === "declined") out.push("The boss said no. The account is not connected.");
  else if (a.status === "answered") out.push("The reply supplied the requested information. Account access is unverified.");
  else if (a.savedLogin && a.connection) out.push(`The account is connected through the browser. The saved login ${JSON.stringify(a.savedLogin.name)} on the connection ${JSON.stringify(a.connection)} signs in at ${a.savedLogin.sites.join(", ")}.`);
  else if (a.connection) out.push(`The account is connected through the connection ${JSON.stringify(a.connection)}.`);
  else out.push("The boss connected the account. The connection that answered is no longer in the organization.");
  if (a.verifiedResource) {
    out.push(`Access was verified for ${JSON.stringify(a.verifiedResource.name)} (${a.verifiedResource.resourceId}).`);
    if (a.verifiedResource.identityId) out.push(`Use saved browser identity ${a.verifiedResource.identityId} for this resource.`);
    if (a.verifiedResource.accountId) out.push(`Use connected account ${a.verifiedResource.accountId} for this resource.`);
  } else if (a.status === "connected" && a.savedLogin) {
    if (a.seenInBrowser !== null) out.push(`When you asked, you said what the browser showed: ${JSON.stringify(a.seenInBrowser)}`);
    out.push(
      "Open the browser with that saved login. Check that the page shows the account that the work needs before you rely on it. If the sign-in cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed. If the wake identifies a request thread, include that threadId in the draft so the boss sees what changed.",
    );
  }
  return out;
}

/** One ask that waits: who asked, when, each question with its options, and that no answer has come. */
function renderOpenQuestion(open: OpenQuestion): string[] {
  const out: string[] = ["", `### ${JSON.stringify(open.title)}: asked by ${open.askedBy === null ? "you" : JSON.stringify(open.askedBy)} (${open.askedAt}), no answer yet`];
  for (const question of open.questions) {
    out.push("", `The question: ${JSON.stringify(question.prompt)}`);
    if (question.options.length > 0) out.push(`The options: ${question.options.map((label) => JSON.stringify(label)).join(", ")}`);
  }
  out.push("", open.stopsTheTask ? "This task waits for the answer." : "This task does not wait for the answer.");
  // Issue #9: the asker can take its own question back, so it needs the id.
  if (open.askedBy === null) out.push(`Its id for withdraw_question: ${JSON.stringify(open.id)}`);
  return out;
}

/** What the boss answered, and what the boss has not answered yet. */
export function answersSection(input: PromptInput): string[] {
  const lines: string[] = [];
  const accounts = input.accountAnswers ?? [];
  if (input.answers.length > 0 || accounts.length > 0) {
    // For a `question_answered` run this is why the run exists.
    lines.push("", "## What the boss answered", "These are the requests you made, and what the boss did with each.");
    for (const a of input.answers) lines.push(...renderAnswer(a));
    for (const a of accounts) lines.push(...renderAccount(a));
  }
  const open = input.openQuestions ?? [];
  if (open.length > 0) {
    lines.push("", "## What the boss has not answered yet", "These questions are open on this task. The boss sees each one. No answer has come yet.");
    for (const question of open) lines.push(...renderOpenQuestion(question));
  }
  return lines;
}
