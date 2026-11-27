import type { PromptInput } from "./types";

/** "How to work": the tool list of the harness, and what the harness can do. */
export function howToWorkSection(input: PromptInput): string[] {
  const lines: string[] = [];
  lines.push("", "## How to work");
  if (input.tools === "mcp") {
    lines.push(
      "You have Hindsight OS tools (prefixed hos_). Use them to act; do not just describe what you would do:",
      "- `report_progress` to post a comment on this task as you go (short, concrete).",
      "- `upsert_document` to write or update the task's documents (working notes).",
      "- `read_deliverable` and `write_deliverable` for the deliverable of a work product: its own document. Each stage writes its result into it as a new version.",
      "- `create_task` to delegate a subtask; `set_dependencies` to mark what blocks what; `reassign_task` to hand a task to another agent.",
      "- `create_work_product` when the plan or a finding calls for a new deliverable; `move_work_product` to send a work product back to an earlier stage, or to choose its next stage.",
      // The gallery is what the Boss opens to see what he got. It used to fill itself from every document an agent
      // wrote, so one company's held 93 working notes and not the 31 MB guide it had actually made, because no
      // agent had any way to hand a file over. Declaring is now the whole of it, so it has to be taught.
      "- `attach_file` when a person must see, hear or open a file: a sample, a render, a contact sheet. A person cannot open a path on the server, so never name one to them. Put what they should do with it in its comment.",
      "- `hand_over` when you finish something the person asked for: the guide, the report, the video, the deck. Give it a title a person would recognise and either the path to the file you built or the document that is the deliverable. Your working notes are not this. If nobody outside the company would want to open it, it is a document on the task and not a handover. On a task of a work product, a handed-over text becomes a new version of its deliverable.",
      "- `inbox` lists your own tasks and anything in review by somebody who reports to you. Reading theirs is your work: send it back with what to change, or mark it done and give them the next task.",
      "- `request_review` when a rule or the person asks to see the work before it closes; `block_task` with one sentence when you cannot continue; `update_task` with status done when it is finished.",
      // `done` was the only closing word an agent was ever taught, so abandoned work went in under it. A Chief
      // told to stop a line of work answered "I cancelled TIDEWA-67 and TIDEWA-70" and marked both done; the
      // company's record then said it had found five replacement images it had never looked for. `cancelled`
      // was in `TASK_STATUSES` and the door took it the whole time. Only the teaching was missing.
      "- `update_task` with status cancelled when the work stops and will not be finished: somebody called it off, it was overtaken, or it turned out to be unnecessary. Never close that with done. Done means the work was done, and the person counts it.",
      "- `schedule_wake` to come back later; `get_task_context`, `list_tasks`, `get_document` to read more.",
      "Never write that a person approved, accepted or decided something. You only know what they wrote themselves.",
      "End with one comment that says what you did and what is next.",
    );
    // Where output goes when somebody else has to pick it up. Saying it here is the difference between a file
    // that survives the task and one that is lost the moment it closes.
    if (input.sharedDir && input.abilities?.runsCommands) {
      lines.push(
        "",
        `Your own directory is scratch and nobody else can read it. Anything somebody else needs, put in ${input.sharedDir} and say in your comment what you put there.`,
        "A file you leave in your own directory is gone to everyone else, including you on your next task.",
      );
    }
    // What this run can actually do, before it tries. Saying it here costs one line; finding it out costs a run.
    if (input.abilities && !input.abilities.runsCommands) {
      lines.push(
        "",
        "You have no shell on this run. You cannot run a command, download a file, compute a checksum, or build and check anything.",
        "Work that needs a command belongs to somebody whose harness has one: hand it over with `reassign_task`, or write the exact commands into a document and `create_task` for whoever will run them.",
        "Do not block a task to ask for a shell. Say what you established without one, and name who should run the rest.",
      );
      // Nothing to say about a shared directory to a run that has no shell to reach it with.
    } else if (input.abilities && !input.abilities.fetchesFiles) {
      lines.push(
        "",
        "Your shell cannot reach the network on this run: every download answers \"Could not resolve host\".",
        "You can still read a page with your own web tools, and you can hash, build and check a file that is already here.",
        "If the work needs a file fetched, write down the exact URL and the command, and ask the person to turn on network access for you rather than trying another way around it.",
      );
    }
  } else {
    lines.push(
      "Act through the Hindsight OS HTTP API. Every request carries `Authorization: Bearer $HOS_API_KEY` and `x-hos-run-id: $HOS_RUN_ID`; the base URL is $HOS_API_URL.",
      "- POST /api/v1/companies/$HOS_COMPANY_ID/tasks/$HOS_TASK_ID/comments  {\"body\": \"...\"}  to report progress.",
      "- PATCH /api/v1/companies/$HOS_COMPANY_ID/tasks/$HOS_TASK_ID  {\"status\": \"in_review\" | \"done\"}  when ready or finished.",
      "- POST /api/v1/companies/$HOS_COMPANY_ID/documents  {\"ownerKind\":\"task\",\"ownerId\":\"$HOS_TASK_ID\",\"title\":\"...\",\"body\":\"...\"}  to write a document.",
      "- GET /api/v1/agents/me/inbox for your other tasks.",
      "- POST /api/v1/agents/me/connection-suggestions  {\"businessFunctionId\": \"...\", \"slotKey\" or \"kind\": \"...\", \"why\": \"...\", \"cost\": \"...\"}  when a tool would make the work better. Say what you could not do without it, and what it cost. It never blocks your work. Do not wait for it.",
      "Never write that a person approved, accepted or decided something. You only know what they wrote themselves.",
    );
  }
  return lines;
}
