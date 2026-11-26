import type { PromptInput } from "./input";

/** The business function section. It prints only on a run with a task. */
export function functionSection(input: PromptInput, plan: { planShown: boolean; initiative: string }): string[] {
  const lines: string[] = [];
  if (!input.task) return lines;
  const { planShown, initiative } = plan;
  const fn = input.businessFunction;
  if (fn) {
    lines.push("", "## Your business function", `- Name: ${JSON.stringify(fn.name)}`);
    lines.push('- What the person told the team, and the team\'s own documents, are under Documents below. Read "What the person told the team" before you ask the person anything.');
    if (fn.pipelineId) lines.push(`- More documents: list_documents with ownerKind "pipeline" and ownerId ${fn.pipelineId}.`);
    // Part 4: the Plan section carries this line. A function with no plan still needs it.
    if (!planShown) lines.push(`- ${initiative}`);
    // Task 6.6: the server's own counts. An agent that counted lines in its own document reported 0 after 3.
    const counts = fn.counts ?? [];
    if (counts.length > 0) lines.push(`- Counted by the server today: ${counts.map((count) => `${count.name} ${count.unit === "percent" ? `${count.value}%` : count.value}`).join("; ")}.`);
    // A move to a stage with an owner assigns the task to that owner. A Writer in a live walk tried to reassign its
    // cards for review and was refused: it had no claim to assign, and nothing told it that a move hands work on.
    const stages = fn.stages ?? [];
    if (stages.length > 0) {
      // One line: a name with a line break in it cannot open a section.
      const flat = (text: string) => text.replace(/\s+/g, " ").trim();
      lines.push(`- Stages: ${stages.map((stage) => (stage.owner ? `${flat(stage.name)} (${flat(stage.owner)})` : flat(stage.name))).join(" → ")}`);
      // Spec 2026-11-03: a work product moves through the stages. A task is one step of it.
      lines.push("- A work product moves through these stages. Entering a stage opens a task for its owner. Done on the last open task of a stage moves the work product on.");
      lines.push("- A new work product starts in the first stage. The owner of that stage gets its task.");
      // Run six: the Writer wrote each whole card before the Watcher's stage.
      lines.push("- Create a new work product when its work begins, with its required fields only. Write the rest with update_work_product when its task reaches your stage.");
      lines.push("- To send a work product back, move it with move_work_product to the earlier stage. Give a note that says what must change.");
    }
    // A document is not a work product. Only a work product of a declared type reaches Published work, and only the
    // done that sends it out is the act a rule holds. So the prompt hands over the ids that creating one takes.
    // Only the role that creates a type reads these lines, and the owner of its first stage. Run three's Watcher read
    // them and filed its baseline as three Battlecards. An agent hired by hand has no role key and reads every line.
    const role = input.agent.solutionRoleKey ?? null;
    const creates = (type: { filedBy?: string | null | undefined; firstStageOwnerId?: string | null | undefined }) =>
      !type.filedBy || role === null || type.filedBy === role || (input.agent.id !== undefined && type.firstStageOwnerId === input.agent.id);
    for (const type of fn.functionId ? (fn.deliverables ?? []) : []) {
      const fields = type.fields.map((f) => (f.required ? `${f.name} (required)` : f.name)).join(", ");
      const verb = type.sendsOut === false ? "tracks" : "sends out";
      // Part 9 pass test, M2: the lead assigns the work of a type another role creates, so it needs the IDs.
      if (!creates(type)) {
        if (!fn.byLead) continue;
        lines.push(`- This function ${verb} ${JSON.stringify(type.label)}: businessFunctionId ${fn.functionId}, typeId ${type.id}. The ${type.filedBy} role creates one per piece. Give these IDs when you create or assign its work.`);
        if (fields) lines.push(`  Fields: ${fields}.`);
        continue;
      }
      lines.push(`- This function ${verb} ${JSON.stringify(type.label)}. Create one per ${stages.length > 0 ? "piece" : "finished piece"} with create_work_product with businessFunctionId ${fn.functionId}, typeId ${type.id} and its fields.`);
      if (fields) lines.push(`  Fields: ${fields}.`);
      if (type.sendsOut !== false) lines.push("  It goes out when it reaches its last stage. A rule may hold the last done for the person first.");
    }
  }
  return lines;
}
