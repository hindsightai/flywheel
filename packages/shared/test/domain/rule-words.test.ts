import { describe, expect, it } from "vitest";
import { readsAsPermission } from "../../src/domain/rule-words";

describe("readsAsPermission", () => {
  it.each([
    "The team may run code in Composio without asking first when the code only reads data.",
    "The team may run code in Composio without asking first when the code only reads data, or writes and deletes scratch files inside the Composio sandbox work area; it never deletes, overwrites or changes a file, branch, repository or account outside that sandbox.",
    "The team may commit article drafts and page changes to a new dedicated branch and open a pull request in vectorize-io/vectorize-marketing-site or vectorize-io/hindsight without asking first; it never writes to, deletes from or merges into the main branch, and the person merges each pull request.",
    "After the person approves an article on its send-out task, the Editor may rebase-merge that article's pull request (branch article/{slug}) into main in vectorize-io/vectorize-marketing-site; the team merges no other pull request and deletes no branch.",
    "After the person approves an article, the Editor may rebase-merge that article's pull request.",
    "The team may run code in Composio that is read-only.",
    "Agents are allowed to open a pull request.",
    "You can commit to a new branch without asking.",
  ])("reads %s as a permission", (text) => expect(readsAsPermission(text)).toBe(true));
  it.each([
    "Ask me before you delete anything outside Hindsight OS.",
    "Never merge into main without asking me.",
    "The team may not publish on a weekend.",
    "Hold every article for my approval before it goes out.",
    "Do not change a page unless its numbers fall for four weeks.",
    "The Editor may merge only after I approve the preview.",
  ])("does not read %s as a permission", (text) => expect(readsAsPermission(text)).toBe(false));
});
