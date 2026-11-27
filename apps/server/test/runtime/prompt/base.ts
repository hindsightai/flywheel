export const base = {
  agent: { name: "Wren", slug: "wren", title: "Writer", charter: "# Charter\nBe brief." },
  company: { name: "Acme" },
  task: { identifier: "ACME-7", title: "Write the hook", description: "Open with the offer.", status: "in_progress" as const, priority: 2, parent: { identifier: "ACME-1", title: "Launch video" }, children: [{ identifier: "ACME-8", title: "Draft", status: "todo" as const }] },
  wakeReason: "commented" as const,
  wakeComments: [{ author: "Operator", body: "Shorter please", createdAt: "2026-10-19T10:00:00.000Z" }],
  thread: [{ author: "Wren", body: "Draft is up", createdAt: "2026-10-19T09:00:00.000Z" }],
  answers: [],
  documents: [{ key: "script", title: "Script", body: "# Script v1" }],
  skills: [] as { slug: string; description: string; body: string }[],
  memory: ["The ICP dislikes jargon."],
  publicUrl: "http://localhost:3200/c/acme/tasks/ACME-7",
  tools: "mcp" as const,
};

/** The text from a heading to the next "## " heading. */
export function sectionNamed(prompt: string, heading: string): string {
  const start = prompt.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const next = prompt.indexOf("\n## ", start + heading.length);
  return prompt.slice(start, next === -1 ? undefined : next);
}

export const hold = (text: string) => ({ text, effect: "hold" as const, tool: null });

/** The lines of a prompt that are outside every fence. A fence opens and closes on a line of 3 or more backticks. */
export function outsideFences(prompt: string): string[] {
  const out: string[] = [];
  let open: string | null = null;
  for (const line of prompt.split("\n")) {
    const mark = /^(`{3,})\s*$/.exec(line)?.[1] ?? null;
    if (open) {
      if (mark && mark.length >= open.length) open = null;
      continue;
    }
    if (mark) open = mark;
    else out.push(line);
  }
  return out;
}
