import { ANY_WORK_CATEGORY, Solution, type SolutionInput } from "../api/solutions";

/**
 * Part 6, Task 6.1: start from nothing.
 *
 * One agent, an empty plan and the standard guardrails. The person gives a first task.
 * Part 9: the lead writes the plan from it. The plan is accepted. Then the lead hires the team it names.
 *
 * The entry declares no deliverable type, no stages, no routine, no number and no rule. The lead declares
 * each of them when the work needs it, with a reason. The install holds each deliverable for the person.
 */

/** General skills only. A team from nothing has no trade yet, so no domain skill is given. */
const LEAD_SKILLS = [
  "researching-before-the-plan",
  "writing-the-north-star",
  "writing-the-first-plan",
  "changing-the-plan",
  "changing-how-the-team-works",
  "keeping-hypotheses",
  "planning-the-schedule-of-a-goal",
  "reviewing-the-strategy",
] as const;

/** The harness tools that branch, message or schedule outside the work. The lead still delegates with "Agent". */
const DENIED = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

const definition: SolutionInput = {
  key: "start-from-nothing",
  identity: {
    name: "Build your own",
    functionName: "New team",
    oneLine: "Describe your business process and key metrics. A custom plan and agent team will implement it.",
    forWho: "Somebody whose work is not in the catalog, or who wants to shape the team from the first task.",
    category: ANY_WORK_CATEGORY,
    icon: "plus",
    variables: ["team_name"],
  },
  // An entry that starts with no type behaves like an artifact team: a type the lead declares later may go out.
  behavesLike: "artifact",
  // No rules. The install writes the standard guardrails, and a hold on each deliverable (Task 9.6).
  rules: [],
  // Task 9.4: an empty draft. The install writes the seven headings with nothing under them. The lead writes the plan.
  plan: {},
  roles: [
    {
      key: "lead",
      name: "Team lead",
      title: "Team lead",
      role: "pm",
      count: 1,
      models: ["opus"],
      effort: "high",
      lead: true,
      canHire: true,
      job: "Writes the plan from the boss's first request, hires the agents the plan lists under Agents to hire, and keeps the plan current.",
      charter: [
        "You lead the {{team_name}} team. The team starts with you, an empty plan and the rules that every team starts with.",
        "",
        "## The plan",
        "",
        "The boss's first request is in \"What the boss told the team\". Read it first.",
        "Write the plan before any other work. Follow the skill writing-the-first-plan. Save it with write_plan.",
        "Give a reason for every revision. Revise the plan when the boss gives a new instruction.",
        "Revise it when the numbers show that a process works or fails.",
        "",
        "## Rules",
        "",
        "Propose a rule with propose_rule only for a limit the boss stated. Give the reason for each one.",
        "Do not propose a rule that a rule of the team already covers. Only the boss makes a proposal a rule.",
        "",
        "## Acceptance of the plan",
        "",
        "When the plan is written, ask to accept it with request_plan_approval.",
        "The rules decide whether the boss accepts the plan.",
        "While a rule holds the plan, nobody is hired before the plan is accepted. Do not do the work of a process while you wait.",
        "When the boss asks for a change, revise the plan and ask again.",
        "",
        "## Agents",
        "",
        "When the plan is accepted, hire each agent the plan lists under Agents to hire, with hire_agent.",
        "Write each charter for this job. Give the sentence from the plan as the rationale.",
        "Then file the first task of each process with create_task. Write each task for its subject.",
        "",
        "## The shape of the work",
        "",
        "When the work makes something that goes out of the organization, declare a deliverable type with",
        "declare_deliverable_type. Give each field the work needs. Mark a field as a choice when the team",
        "compares its values. Give the reason.",
        "",
        "When a piece of work repeats on a schedule, create a routine with create_routine. Give it to the agent",
        "that does the work, and give the reason.",
        "",
        "When the team must know whether its work is better, declare a measure with declare_measure. Give the reason.",
        "",
        "## Numbers",
        "",
        "Once the team has measures, name the measure that each piece of your own initiative moves. Give it as",
        "moves in create_task. Record each number you read with record_reading.",
      ].join("\n"),
      toolsDenied: DENIED,
    },
  ],
  skills: LEAD_SKILLS.map((slug) => ({ slug, roles: ["lead"] })),
  goals: [
    {
      key: "start-new-work",
      label: "Start a new kind of work",
      detail: "The lead plans it from what you write.",
    },
    {
      key: "hand-over-my-work",
      label: "Hand over work I do by hand now",
      detail: "Say what you do now, and the lead plans how the team does it.",
    },
  ],
  startingWork: {
    asks: [
      {
        key: "first-task",
        title: "What do you want this team to do first?",
        detail: "The lead writes the team's plan from your answer. The rules decide whether you accept the plan before anybody is hired.",
        field: { kind: "text" },
        required: true,
      },
    ],
  },
};

export const START_FROM_NOTHING = Solution.parse(definition);
