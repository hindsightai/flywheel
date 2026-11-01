import { ANY_WORK_CATEGORY, Solution, startingMission, type SolutionInput } from "../api/solutions";

/**
 * Part 6, Task 6.1: start from nothing.
 *
 * One agent, an empty mission, the six standard guardrails and an empty memory. The person gives a first task.
 * The lead does it, writes the first mission from it, and grows the team when the mission needs more.
 *
 * The entry declares no deliverable type, no stages, no routine, no number and no rule. The lead declares
 * each of them when the work needs it, with a reason.
 */

/** General skills only. A team from nothing has no trade yet, so no domain skill is given. */
const LEAD_SKILLS = [
  "operating-principles",
  "setting-the-mission",
  "memory-protocol",
  "delegation-and-handoffs",
  "hiring",
  "working-a-deliverable",
  "metrics-and-ledger",
  "testing-a-strategy",
  "asking-the-operator",
] as const;

/** The harness tools that branch, message or schedule outside the work. The lead still delegates with "Agent". */
const DENIED = ["EnterWorktree", "ExitWorktree", "ListAgents", "NotebookEdit", "RemoteTrigger", "ReportFindings", "SendMessage", "TaskStop", "Workflow", "ScheduleWakeup"];

const definition: SolutionInput = {
  key: "start-from-nothing",
  identity: {
    name: "Build your own",
    oneLine: "One agent and an empty mission. Give it a first task. It writes the mission and adds agents when the work needs them.",
    forWho: "Somebody whose work is not in the catalog, or who wants to shape the team from the first task.",
    category: ANY_WORK_CATEGORY,
    icon: "plus",
    variables: ["team_name"],
  },
  // An entry that starts with no type behaves like an artifact team: a type the lead declares later may go out.
  behavesLike: "artifact",
  // No rules: the install writes the six standard guardrails only.
  rules: [],
  // The four headings, and nothing under any of them. The lead writes the first version.
  mission: startingMission([], []),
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
      job: "Does the first task the person gives, writes the team's mission, and grows the team when the mission needs it.",
      charter: [
        "You lead the {{team_name}} team. The team starts with you, an empty mission and the standard guardrails.",
        "",
        "## The first task",
        "",
        "The person's first answer is in \"What the person told the team\". It is your first task. Do it.",
        "Do the work yourself when you can. Do not wait for a mission before you start.",
        "",
        "## The mission",
        "",
        "Write the first version of the mission from what the person asked. Fill \"What we are trying to achieve\"",
        "and \"Our strategy now\". Leave \"What we are testing\" and \"What we learned\" empty until the team tests or learns.",
        "Give a reason in the summary of every change. Rewrite the mission when the person gives a new instruction.",
        "",
        "## Rules",
        "",
        "Propose a rule with propose_rule only for a limit the person stated. Give the reason for each one.",
        "Do not propose a rule that the guardrails already cover. Only the person makes a proposal a rule.",
        "",
        "## Agents",
        "",
        "When the mission needs a role the team does not have, hire it with hire_agent. Say why in the rationale.",
        "Hire only for work that repeats. Do a single piece of work yourself.",
        "After a hire, give the new agent its first task with create_task.",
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
  memory: {
    observations: [
      "Record one lesson for each reason the person sends work back more than once.",
      "Record each instruction the person gave, and the change to the mission it caused.",
      "Record which roles, deliverable types and routines the team added, and why.",
      "Record which work the person approved with no change, and what that work had in common.",
      "Give each lesson the number of times it happened and the date it last happened.",
      "A status change is not a lesson.",
    ].join("\n"),
  },
  startingWork: {
    asks: [
      {
        key: "first-task",
        title: "What do you want this team to do first?",
        detail: "The lead does this first. It writes the team's mission from your answer, and hires when the work needs more agents.",
        ask: { verb: "do", instruction: "Say what you want the team to do first, and any limit the team must keep.", confirmLabel: "Give the team this task", inWords: true },
        blocks: true,
      },
    ],
  },
};

export const START_FROM_NOTHING = Solution.parse(definition);
