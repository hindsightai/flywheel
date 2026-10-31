import type { Database, Executor } from "@hindsight-os/db";
import {
  Slug,
  composeRoleCharter,
  anyStrategyOn,
  fillVariables,
  findSolution,
  hiresOf,
  type Hire,
  connectionWorkTitle,
  slugify,
  solutionSummaries,
  rolesWanted,
  routinesWanted,
  traitsOfPreset,
  type AgentHarness,
  type CaseCreate,
  type DeliverableTypeCreate,
  type KpiDefine,
  type Measure,
  type MeasureDefine,
  type PipelineStageCreate,
  type PipelineTransition,
  type Solution,
  type SolutionReport,
  type SolutionConnection,
  type SolutionConnectionOption,
  type SolutionInstantiate,
  type SolutionInstantiated,
  type SolutionRole,
  type SolutionSummary,
  type SolutionType,
  STANDARD_GUARDRAILS,
  SYSTEM_ACTOR,
  DEFAULT_AGENT_PERMISSIONS,
  withDelegation,
} from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { findAgent, setAgentPermissions } from "../repos/agents";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { functionSlugsTaken } from "../repos/business-functions";
import { lockCompany } from "../repos/companies";
import type { AccessRequestService } from "./access-requests";
import type { AgentService } from "./agents";
import type { BusinessFunctionService } from "./business-functions";
import type { TeamService } from "./company-teams";
import type { DocumentService } from "./documents";
import type { FactService } from "./facts";
import type { KpiService } from "./kpis";
import type { PipelineService } from "./pipelines";
import type { RoutineService } from "./routines";
import type { SkillService } from "./skills";
import type { TaskService } from "./tasks";
import { modelForHire } from "./harness-model";
import type { RuleService } from "./rules";
import { actKeyOf, type StopInput, type StopService } from "./stops";

/** What a harness can run, read once before the pick opens its transaction. */
export interface HarnessModels {
  ids: readonly string[];
  defaultModel: string | null;
}

export interface SolutionServiceDeps {
  db: Database;
  log: Logger;
  teams: Pick<TeamService, "createWithin" | "setRosterWithin">;
  businessFunctions: Pick<BusinessFunctionService, "createWithin">;
  pipelines: Pick<PipelineService, "createPipelineWithin" | "putTransitionsWithin" | "setPipelineFunctionWithin" | "createCaseWithin" | "linkTaskWithin">;
  agents: Pick<AgentService, "hireWithin">;
  /** The task a BEGINS line becomes. Work with no task is work no agent is ever woken for. */
  tasks: Pick<TaskService, "createWithin">;
  routines: Pick<RoutineService, "createWithin">;
  documents: Pick<DocumentService, "createWithin">;
  /** P2.5: the ask beside a connect work item, which is what opens the browser at the sign-in page. */
  accessRequests: Pick<AccessRequestService, "raiseWithin">;
  /** P3: the measures a REPORTS line becomes, and the KPI that reads each one. */
  facts: Pick<FactService, "defineWithin">;
  kpis: Pick<KpiService, "defineWithin">;
  /** P4.1: the SKILLS lines. `entryFor` reads the general catalog and then the solution's own skills. */
  skills: Pick<SkillService, "installForAgentsWithin" | "entryFor">;
  /** The rules a team starts with: the six standard guardrails, then the entry's own rules. */
  rules: Pick<RuleService, "createWithin">;
  /** The stop the publish hold reads, derived from the rules. Task 1.4 removes this. */
  stops: Pick<StopService, "createWithin">;
  /** The harness a hire gets. The solution's model and effort ride on its config. */
  defaultHarness: () => AgentHarness | Promise<AgentHarness>;
  /**
   * The model ids a harness lists, or [] when it lists none, and the model it runs by default. A role's model the
   * harness cannot run gives way to that default.
   */
  harnessModels: (kind: string) => Promise<HarnessModels>;
}

/**
 * The body a pick takes.
 *
 * `without` is optional here. The route hands over a parsed body where it is always present, and every other
 * caller picks the whole solution, so making it optional keeps those callers honest rather than making them
 * write an empty list they do not mean.
 */
export type PickInput = Omit<SolutionInstantiate, "strategies" | "harness"> & { strategies?: readonly string[] | null; harness?: SolutionInstantiate["harness"] };

/** One work item to write, and the connector slot it came from. Null for a question and for work nobody owes. */
interface StartingItem {
  item: CaseCreate;
  connection: SolutionConnection | null;
  /**
   * The role that does this work, for a BEGINS line. Null for anything that waits on a person.
   *
   * A work item with nobody on it is a work item nothing does. The BEGINS lines were written as open cases
   * with no agent and no task, so fourteen solutions declared work that never ran.
   */
  ownerRole: string | null;
  /** A BEGINS line that reads the answers. Its task waits in the backlog until setup is done. */
  afterSetup: boolean;
}

/**
 * The tool a slot is filled by, once the person has chosen on the setup screen.
 *
 * Null while nobody has chosen. A slot with exactly one tool is already decided: there is nothing to choose
 * between, so the work item names it.
 */
export function chosenTool(connection: SolutionConnection, picks: Readonly<Record<string, string>>): SolutionConnectionOption | null {
  const picked = picks[connection.key];
  if (picked) return connection.options.find((option) => option.provider === picked) ?? null;
  return connection.options.length === 1 ? (connection.options[0] ?? null) : null;
}

/**
 * What a connect work item tells the person to do.
 *
 * With a tool chosen and a page to sign in on, it is answered in the browser this product runs: the ask opens
 * it at that page, the person signs in as themselves, and the password goes to the site. With no tool chosen
 * it is a choice first, and the work item names what there is to choose between.
 */
export function instructionFor(connection: SolutionConnection, picks: Readonly<Record<string, string>> = {}): string {
  const tool = chosenTool(connection, picks);
  if (!tool) return `${connection.label}: pick one and connect it. ${connection.purpose} Choose from ${connection.options.map((option) => option.label).join(", ")}.`;
  if (!tool.signInUrl) return `${connection.label}: connect ${tool.label}. ${connection.purpose}`;
  return `Sign in to ${tool.label} at ${tool.signInUrl}, in the browser this product opens. We never see the password. ${connection.purpose}`;
}

/** The origin a saved login is matched on. Null when no tool is chosen, or the chosen one names no page. */
export function originOfSlot(connection: SolutionConnection, picks: Readonly<Record<string, string>> = {}): string | null {
  const tool = chosenTool(connection, picks);
  if (!tool?.signInUrl) return null;
  try {
    return new URL(tool.signInUrl).origin;
  } catch {
    return null;
  }
}


/**
 * The types the function gets, from TRACKS and PRODUCES.
 *
 * A solution can track and produce the same type, as a video does, and a function names each type once. So a
 * PRODUCES entry whose key matches the tracked type marks that type a deliverable rather than adding a second
 * row. A type named only under TRACKS is a work product: the function makes it and it never leaves the company.
 */
export function typesOf(solution: Solution): DeliverableTypeCreate[] {
  const toInput = (type: SolutionType, isDeliverable: boolean): DeliverableTypeCreate => ({
    key: type.key,
    label: type.label,
    fields: type.fields,
    completedBy: type.completedBy,
    maxBytes: type.maxBytes,
    isDeliverable,
  });
  const types = [toInput(solution.tracks, false)];
  for (const produced of solution.produces) {
    const tracked = types.find((type) => type.key === produced.key);
    if (!tracked) {
      types.push(toInput(produced, true));
      continue;
    }
    tracked.isDeliverable = true;
    tracked.completedBy = produced.completedBy;
    tracked.maxBytes = produced.maxBytes;
    if (produced.fields.length > 0) tracked.fields = produced.fields;
  }
  return types;
}

/** The key a REPORTS line gets: the slug of its name. A name no slug survives falls back to its position. */
export function measureKeyOf(report: SolutionReport, index: number): string {
  const derived = slugify(report.name);
  return Slug.safeParse(derived).success ? derived : `measure-${index + 1}`;
}

/**
 * The measures the solution's REPORTS lines become. One per line.
 *
 * The timezone is the function's own promise. A number read at 07:00 is read in the zone the function
 * publishes in, and a solution that promises nothing leaves it at UTC.
 */
export function measuresOf(solution: Solution): MeasureDefine[] {
  const timezone = solution.promises?.timezone ?? "UTC";
  return solution.reports.map((report, index) => ({
    key: measureKeyOf(report, index),
    name: report.name,
    unit: report.unit,
    source: report.source,
    from: report.from,
    // The page a `browser` number is read on. The server compares it to the origin the agent's browser is on.
    origin: report.origin,
    readAtClock: report.readAt,
    timezone,
  }));
}

/**
 * What a routine that reads numbers tells its agent to do.
 *
 * The solution's instruction names the numbers in words. This adds what the agent needs to write them down:
 * each measure key, the page it is read on, and where to post the reading. A routine that reads no number
 * gets its instruction unchanged.
 *
 * The keys come from the measures this pick just wrote, so a task never names a number the function does not
 * report. The agent reads the measure ids from the measures route, because the ids are new on every pick.
 */
export function readingInstruction(instruction: string, functionId: string, measures: Array<{ key: string; name: string; origin: string | null }>): string {
  if (measures.length === 0) return instruction;
  const lines = measures.map((measure) => `- ${measure.key} (${measure.name})${measure.origin ? `, on ${measure.origin}` : ""}`);
  return [
    instruction,
    "",
    "Read these numbers, one fact each:",
    ...lines,
    "",
    `Read the measure ids from GET /api/v1/companies/{companyId}/business-functions/${functionId}/measures.`,
    "Then post each reading to POST /api/v1/companies/{companyId}/facts.",
    "Give the measure id, the value and the time you read the number.",
    "Open the page in the browser this product runs.",
    "The server records a page read only while that browser is open on the page.",
  ].join("\n");
}

/**
 * The KPI that reads one measure.
 *
 * `latest` over thirty days. A reading is the newest number somebody read, and the tile shows the time beside
 * it, so the reader judges for themselves how old it is. The window drops a reading too old to mean anything;
 * it is not a rule about how fresh a number has to be before it may appear.
 */
export function kpiOf(measure: { id: string; key: string; name: string }, position: number): KpiDefine {
  return {
    key: measure.key,
    name: measure.name,
    measureId: measure.id,
    windowDays: 30,
    combine: "latest",
    ratioDenominatorMeasureId: null,
    dependsOn: [],
    target: null,
    position,
  };
}

/**
 * The stops a pick writes, derived from the rules. Task 1.4 removes this.
 *
 * The publish hold still reads a stop. So each deliverable type gets one stop, keyed by the act that finishes it,
 * when a rule with the act `send_out_deliverable` holds it. A rule with `sampleOneIn` starts the stop at a sample.
 * A function with no such rule gets no stop.
 */
export function stopsFromRules(solution: Solution): StopInput[] {
  const hold = solution.rules.find((rule) => rule.act === "send_out_deliverable");
  if (!hold) return [];
  const sampleOneIn = hold.setting?.sampleOneIn;
  const stops: StopInput[] = [];
  for (const type of typesOf(solution)) {
    if (!type.isDeliverable || !type.completedBy) continue;
    const key = actKeyOf(type.completedBy);
    if (stops.some((stop) => stop.key === key)) continue;
    stops.push({
      key,
      act: `Send out the ${type.label.toLowerCase()}`,
      startsAt: sampleOneIn ? "a_sample" : "every_one",
      // A person turns the hold off by removing the rule, so the stop loosens to a sample and no further.
      canLoosenTo: ["a_sample"],
      ...(sampleOneIn ? { sampleOneIn } : {}),
    });
  }
  return stops;
}

/** The slug a function gets, derived from the name the person gave. The solution's own key is the fallback. */
export function slugFor(name: string, fallback: string): string {
  const derived = slugify(name);
  return Slug.safeParse(derived).success ? derived : fallback;
}

/**
 * The first slug in the series that nothing holds.
 *
 * `generated-genius-ai`, then `generated-genius-ai-2`, and so on. The ordinal goes back with it so the
 * function's name can carry the same number and the two never disagree.
 */
export function freeSlug(base: string, taken: ReadonlySet<string>): { slug: string; ordinal: number } {
  for (let ordinal = 1; ordinal <= 999; ordinal += 1) {
    const slug = ordinal === 1 ? base : `${base.slice(0, 59).replace(/-+$/, "")}-${ordinal}`;
    if (!taken.has(slug)) return { slug, ordinal };
  }
  throw new ConflictError("This organization has too many teams from that solution", { base });
}

/** The team's slug: the function's, with room left for the suffix, so a long name still produces a valid slug. */
export function teamSlugFor(functionSlug: string): string {
  return `${functionSlug.slice(0, 59).replace(/-+$/, "")}-team`;
}

/**
 * Picking a solution.
 *
 * One transaction. The person presses one button. Either the whole function exists or none of it does. A team
 * with four of its six agents, or a function whose stages nobody owns, gives the person a screen that cannot
 * say which half is missing.
 *
 * The company lock comes first, before anything is minted under it. `hireWithin` takes the same lock and reads
 * the slugs already taken, so two roles whose names suggest the same slug get numbered rather than colliding.
 *
 * What it writes, in order:
 *
 * 1. The team, with no members yet. A function needs a team and a hire needs no team.
 * 2. The agents, one per role instance, each on the model and effort the solution declares. The lead first.
 * 3. The team's lead and its membership, now that the ids exist, and the skills each role was promised.
 * 4. The pipeline, its stages owned by the agents just hired, and the transitions between them.
 * 5. The business function, its traits expanded from the preset, its types and its promise.
 * 6. The pipeline's own link back to the function.
 * 7. The six standard guardrails and the entry's own rules. Then one stop per deliverable a rule holds.
 * 8. One measure per REPORTS line, and one KPI that reads each measure. No facts: something has to read one.
 * 9. The routines, one per repeating piece of work, each owned by the agent that starts it. A routine that
 *    reads numbers names their keys and the page they are read on, so its task says what to post.
 * 10. The documents, owned by the pipeline, each with the template the solution ships.
 * 11. One work item per line of STARTING WORK. A question and a connection carry an ask, so a person owes them.
 */
export function createSolutionService(deps: SolutionServiceDeps) {
  const { db, log } = deps;

  function solutionOr404(key: string): Solution {
    const solution = findSolution(key);
    if (!solution) throw new NotFoundError("No solution with that key", { solutionKey: key });
    return solution;
  }

  /** The stages, each owned by the agent that holds that step. */
  function stagesOf(solution: Solution, agentOfRole: Map<string, string>, values: Record<string, string>): PipelineStageCreate[] {
    return solution.steps.map((step, index) => ({
      key: step.key,
      name: fillVariables(step.name, values),
      description: fillVariables(step.description, values),
      position: index,
      ownerAgentId: agentOfRole.get(step.ownerRole) ?? null,
      automation: { kind: "none" as const },
      isTerminal: step.next.length === 0,
      slaMinutes: null,
    }));
  }

  /** The edges the solution drew. A step with no `next` is where the work finishes. */
  function transitionsOf(solution: Solution, stageIds: Map<string, string>): PipelineTransition[] {
    const edges: PipelineTransition[] = [];
    for (const step of solution.steps) {
      const from = stageIds.get(step.key);
      for (const next of step.next) {
        const to = stageIds.get(next);
        if (from && to) edges.push({ fromStageId: from, toStageId: to });
      }
    }
    return edges;
  }

  /**
   * Every work item the solution starts with, in the order a person reads them.
   *
   * A connector slot carries its slot back out, because that work item gets an access request as well: the
   * ask is what opens the browser at the sign-in page, and the work item is what the person reads.
   */
  function startingWork(solution: Solution, functionId: string, values: Record<string, string>): StartingItem[] {
    const { asks, connections, begins } = solution.startingWork;
    const items: StartingItem[] = [];
    for (const ask of asks) {
      items.push({
        item: {
          title: fillVariables(ask.title, values),
          description: fillVariables(ask.detail, values),
          fields: {},
          // A question that blocks everything is read first.
          priority: ask.blocks ? 3 : 2,
          pipelineId: null,
          parentCaseId: null,
          labelIds: [],
          businessFunctionId: functionId,
          deliverableTypeId: null,
          asks: ask.ask,
        },
        connection: null,
        ownerRole: null,
        afterSetup: false,
      });
    }
    for (const connection of connections) {
      // One tool and no choice to make, so the work item can name it. Several, and the person chooses first.
      const tool = chosenTool(connection, {});
      // One product with a page: "Connect Slack". A job with no product: "Pick where your leads live". A screen
      // finds the work item again by this title, so both read it from one function.
      const title = connectionWorkTitle(connection);
      const where = tool?.signInUrl ? ` Sign in at ${tool.signInUrl}.` : "";
      items.push({
        item: {
          title,
          description: `${connection.purpose}${where} We never see the password: you sign in yourself, in the browser the product opens.`,
          fields: {},
          priority: connection.required ? 3 : 1,
          pipelineId: null,
          parentCaseId: null,
          labelIds: [],
          businessFunctionId: functionId,
          deliverableTypeId: null,
          asks: { verb: "do", instruction: instructionFor(connection), confirmLabel: "I connected it" },
        },
        connection,
        ownerRole: null,
        afterSetup: false,
      });
    }
    for (const begin of begins) {
      items.push({
        item: {
          title: fillVariables(begin.title, values),
          description: fillVariables(begin.instruction, values),
          fields: {},
          priority: 1,
          pipelineId: null,
          parentCaseId: null,
          labelIds: [],
          businessFunctionId: functionId,
          deliverableTypeId: null,
          // No ask: this work needs nobody's answer, so nobody owes it.
          asks: null,
        },
        connection: null,
        ownerRole: begin.ownerRole,
        afterSetup: begin.afterSetup,
      });
    }
    return items;
  }

  async function instantiateWithin(
    tx: Executor,
    companyId: string,
    solution: Solution,
    input: PickInput,
    actor: RequestActor,
    harness: AgentHarness,
    known: HarnessModels,
  ): Promise<SolutionInstantiated> {
    // Taken before anything is minted under it: `hireWithin` takes it too, and the agent slugs, the case
    // identifiers and the pipeline's case counter are all read and bumped under this one lock.
    const organization = await lockCompany(tx, companyId);
    if (!organization) throw new NotFoundError("Company not found", { companyId });

    /*
     * One pick per solution per company, checked under the company lock so two picks at once cannot both pass.
     *
     * A second pick derives the same slug and the same pipeline key from the same name, so it would fail on a
     * unique index with rows already written. The person reads the function they already have instead.
     */
    if (!anyStrategyOn(solution, input.strategies ?? null)) {
      throw new ValidationError("Keep at least one of these switched on, or the team has nothing to make", { field: "strategies" });
    }

    /*
     * A solution is a template, so an organization may build it more than once.
     *
     * Two YouTube channels are two teams from one solution. The second one needs its own slug, because a
     * company's function slugs are unique: `freeSlug` takes the next number that is free and the name follows
     * it, so the second team is "Run a YouTube channel 2" rather than a refusal.
     */
    const base = input.name || solution.identity.name;
    const taken = await functionSlugsTaken(tx, companyId);
    const { slug, ordinal } = freeSlug(slugFor(base, solution.key), taken);
    const name = ordinal === 1 ? base : `${base} ${ordinal}`;
    const values = { ...input.variables, function_name: input.variables.function_name ?? name };

    const teamId = await deps.teams.createWithin(tx, companyId, { name, slug: teamSlugFor(slug), leadAgentId: null, agentIds: [] });

    /*
     * What a hire runs on: the harness and model the person chose, else what the solution asks for.
     *
     * The solution knows the job, so it names a model per role. The person knows the machine, so they name the
     * harness, and one model for the whole team when they want one. Effort is never overridden: it is the job's.
     */
    const harnessFor = (hire: Hire) => {
      const model = modelForHire({ picked: input.harness?.model, role: hire.model, known: known.ids, fallback: known.defaultModel });
      return { kind: harness.kind, config: { ...harness.config, ...(model ? { model } : {}), effort: hire.role.effort } };
    };

    // The hires. One per role instance, the lead first, everybody else reporting to it.
    const agentIds: string[] = [];
    const agentOfRole = new Map<string, string>();
    // Every instance of a role, because a skill goes to all of them. Both Editors write a video.
    const agentsOfRole = new Map<string, string[]>();
    let leadAgentId: string | null = null;
    for (const hire of hiresOf(solution, values, input.strategies ?? null)) {
      const agent = await deps.agents.hireWithin(
        tx,
        companyId,
        {
          role: hire.role.role,
          /*
           * The role alone, such as "Writer". Agent names are unique in the organization, so the hire takes the
           * next free number: the second Writer of a team is "Writer 2", and a second team goes on to "Writer 3".
           */
          name: fillVariables(hire.role.name, values),
          title: fillVariables(hire.role.title, values),
          charter: composeRoleCharter({ roleTitle: fillVariables(hire.role.title, values), roleCharter: fillVariables(hire.role.charter, values), job: fillVariables(hire.role.job, values) }),
          status: "active",
          reportsToAgentId: hire.role.lead ? null : leadAgentId,
          /*
           * The effort the solution declares, on the harness the person chose.
           *
           * The model is the solution's own per role, unless the person named one for the whole team. A
           * solution that asks for opus on the producer and sonnet on the second editor means it, so one
           * model for everybody is a choice somebody makes, never a default.
           *
           * An adapter that reads neither key ignores them; `claude_local` declares both.
           */
          harness: harnessFor(hire),
          // The role key, so the prompt tells only the role that files a type to file it.
          solutionRoleKey: hire.role.key,
        },
        actor,
      );
      agentIds.push(agent.id);
      /*
       * A role that may not use the harness's "Agent" tool never delegates. It may not call create_task,
       * reassign_task or hire_agent either, so its agent page shows "Can assign tasks: Off" until a person turns it on.
       */
      if (hire.role.toolsDenied.includes("Agent")) {
        const permissions = (await findAgent(tx, companyId, agent.id))?.permissions ?? { ...DEFAULT_AGENT_PERMISSIONS };
        await setAgentPermissions(tx, companyId, agent.id, { ...permissions, ...withDelegation(permissions, false) });
      }
      if (hire.role.lead) leadAgentId = agent.id;
      // The first instance of a role owns that role's step and its routines. The second Editor does the same
      // work and owns neither.
      if (!agentOfRole.has(hire.role.key)) agentOfRole.set(hire.role.key, agent.id);
      agentsOfRole.set(hire.role.key, [...(agentsOfRole.get(hire.role.key) ?? []), agent.id]);
    }
    await deps.teams.setRosterWithin(tx, companyId, teamId, { leadAgentId, agentIds });

    /**
     * P4.1: the SKILLS lines. One skill per line, given to every instance of every role the line names.
     *
     * A slug is resolved in the general catalog first and then in the skills this solution ships. A slug
     * neither holds stops the pick, naming the slug: a role that was promised eleven skills and hired with
     * ten is an agent that cannot do its job, and the person pressed one button.
     */
    const skillIds: string[] = [];
    for (const declared of solution.skills) {
      const entry = deps.skills.entryFor(declared.slug, solution.key);
      if (!entry) throw new NotFoundError(`${solution.identity.name} declares a skill called ${declared.slug}, and nothing ships one`, { field: "skills", slug: declared.slug });
      const holders = declared.roles.flatMap((role) => agentsOfRole.get(role) ?? []);
      skillIds.push(await deps.skills.installForAgentsWithin(tx, companyId, entry, holders, actor));
    }

    const pipeline = await deps.pipelines.createPipelineWithin(
      tx,
      companyId,
      { key: slug, name, description: fillVariables(solution.identity.oneLine, values), intakeForm: [], stages: stagesOf(solution, agentOfRole, values) },
      actor,
    );
    await deps.pipelines.putTransitionsWithin(tx, companyId, pipeline.id, transitionsOf(solution, pipeline.stageIds));

    const businessFunctionId = await deps.businessFunctions.createWithin(tx, companyId, {
      teamId,
      name,
      slug,
      solutionKey: solution.key,
      // It is setting up until the questions are answered and the tools are connected.
      status: "setting_up",
      pipelineId: pipeline.id,
      traits: traitsOfPreset(solution.behavesLike),
      deliverableTypes: typesOf(solution),
      commitment: solution.promises,
    });
    await deps.pipelines.setPipelineFunctionWithin(tx, companyId, pipeline.id, businessFunctionId);

    // The rules the team starts with. The six standard guardrails come first, then the entry's own rules.
    const ruleIds: string[] = [];
    for (const guardrail of STANDARD_GUARDRAILS) {
      const rule = await deps.rules.createWithin(tx, companyId, { businessFunctionId, text: guardrail.text, reason: null, act: guardrail.act, setting: guardrail.setting ?? null, source: "guardrail", status: "active" }, actor);
      ruleIds.push(rule.id);
    }
    for (const declared of solution.rules) {
      const rule = await deps.rules.createWithin(tx, companyId, { businessFunctionId, text: declared.text, reason: null, act: declared.act ?? null, setting: declared.setting ?? null, source: "entry", status: "active" }, actor);
      ruleIds.push(rule.id);
    }

    // Task 1.4 removes this. The publish hold reads a stop, so the rules that hold a deliverable write one.
    const stopIds: string[] = [];
    for (const declared of stopsFromRules(solution)) {
      const stop = await deps.stops.createWithin(tx, companyId, businessFunctionId, declared);
      stopIds.push(stop.id);
    }

    // P3: the numbers. One measure per REPORTS line, and one KPI that reads each one. No facts: a number
    // reaches a tile when something reads it, so a new function reports three numbers nobody has read yet.
    const measureIds: string[] = [];
    const kpiIds: string[] = [];
    const measureOfKey = new Map<string, Measure>();
    for (const [index, input] of measuresOf(solution).entries()) {
      const measure = await deps.facts.defineWithin(tx, companyId, businessFunctionId, input);
      measureIds.push(measure.id);
      measureOfKey.set(measure.key, measure);
      const kpi = await deps.kpis.defineWithin(tx, companyId, businessFunctionId, kpiOf(measure, index));
      kpiIds.push(kpi.id);
    }

    const routineIds: string[] = [];
    // A routine belonging to a strategy nobody switched on ships disabled: the team is not asked for work the
    // person said they did not want.
    const liveRoutines = routinesWanted(solution, input.strategies ?? null);
    for (const routine of solution.routines) {
      const runs = routine.enabled && (liveRoutines === null || liveRoutines.has(routine.key));
      const owner = agentOfRole.get(routine.ownerRole) ?? null;
      // P3.3: a routine that reads numbers carries the keys and the page into every task it materialises.
      const reads = routine.reads.map((key) => measureOfKey.get(key)).filter((measure): measure is Measure => measure !== undefined);
      const created = await deps.routines.createWithin(
        tx,
        companyId,
        {
          name: fillVariables(routine.name, values),
          description: `Runs for ${name}.`,
          instructions: readingInstruction(fillVariables(routine.instruction, values), businessFunctionId, reads),
          taskTitle: `${fillVariables(routine.name, values)}: {date}`,
          agentId: owner,
          projectId: null,
          // What holds it back while the function still waits on the person.
          businessFunctionId,
          priority: 0,
          enabled: runs,
          skipWhenOpen: true,
          onMissed: "skip",
          skipWhenQuiet: false,
          trigger: { kind: "schedule", schedule: { kind: "cron", expression: routine.cron, timeZone: routine.timezone }, enabled: runs },
        },
        actor,
      );
      routineIds.push(created.id);
    }

    const documentIds: string[] = [];
    for (const document of solution.documents) {
      // Owned by the pipeline: documents have no business function owner kind, and the pipeline is the
      // function's own row in every table that names an owner.
      const row = await deps.documents.createWithin(
        tx,
        companyId,
        { ownerKind: "pipeline", ownerId: pipeline.id, key: document.key, title: fillVariables(document.title, values), body: fillVariables(document.template, values), summary: `Started by ${solution.identity.name}` },
        actor,
      );
      documentIds.push(row.id);
    }

    /*
     * The one document every function has whatever its solution declares.
     *
     * Every answer the person gives lands here, and every run of the function reads it. Before this the answer
     * sat on the closed work item, and the Watcher asked for the competitors the person had already named.
     */
    const answers = await deps.documents.createWithin(
      tx,
      companyId,
      {
        ownerKind: "pipeline",
        ownerId: pipeline.id,
        key: "answers",
        title: "What the person told the team",
        body: "# What the person told the team\n\nEach answer the person gave, under the question that asked for it. Newest last.",
        summary: `Started by ${solution.identity.name}`,
      },
      actor,
    );
    documentIds.push(answers.id);

    const caseIds: string[] = [];
    const taskIds: string[] = [];
    const work = startingWork(solution, businessFunctionId, values);
    // With nothing to ask, no answer ever comes to start held work. So nothing is held.
    const owesThePerson = work.some(({ item }) => item.asks !== null);
    for (const { item, connection, ownerRole, afterSetup } of work) {
      const created = await deps.pipelines.createCaseWithin(tx, companyId, item, actor);
      caseIds.push(created.id);
      // P2.5: the ask beside the connect work item. It names the work item, so saving the login closes it.
      const origin = connection ? originOfSlot(connection) : null;
      if (connection && origin) {
        await deps.accessRequests.raiseWithin(tx, companyId, { account: connection.label, purpose: connection.purpose, origins: [origin] }, actor, created.id);
      }
      /*
       * A BEGINS line gets a task on the agent that owns it, so the team is working while the person answers.
       *
       * Without the task the work item sat open with nobody on it. The scheduler wakes an agent for a task and
       * for nothing else, so every BEGINS line in the catalog was a sentence that described work nobody did.
       */
      const owner = ownerRole ? (agentOfRole.get(ownerRole) ?? null) : null;
      if (ownerRole && owner) {
        // Work that reads the answers waits in the backlog, unwoken. The last answer moves it to todo.
        const held = afterSetup && owesThePerson;
        // P24: the task carries no priority. On the task scale 1 means urgent, and nobody chose that.
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          { title: item.title, description: item.description, status: held ? "backlog" : "todo", priority: 0, assignee: { kind: "agent", id: owner }, parentTaskId: null, projectId: null, dueDate: null },
          actor,
          // B16: the entry wrote the title and the description. The person did not, so the system signs the task.
          { silentAssign: held, createdBy: SYSTEM_ACTOR },
        );
        taskIds.push(task.id);
        await deps.pipelines.linkTaskWithin(tx, companyId, created.id, task.id, "work", actor);
      }
    }

    log.info("solution instantiated", { companyId, solutionKey: solution.key, businessFunctionId, teamId, agents: agentIds.length, routines: routineIds.length, cases: caseIds.length, tasks: taskIds.length, measures: measureIds.length, skills: skillIds.length, rules: ruleIds.length, stops: stopIds.length });
    return { teamId, businessFunctionId, organizationSlug: organization.slug, teamSlug: teamSlugFor(slug), businessFunctionSlug: slug, pipelineId: pipeline.id, agentIds, skillIds, routineIds, documentIds, caseIds, measureIds, kpiIds, ruleIds, stopIds };
  }

  return {
    /** The catalog. One entry in P2. */
    list(): SolutionSummary[] {
      return solutionSummaries();
    },

    get(key: string): Solution {
      return solutionOr404(key);
    },

    /**
     * Picking a solution: a team, a function, its agents, its routines, its documents and its first work
     * items, on one transaction.
     */
    async instantiate(companyId: string, solutionKey: string, input: PickInput, actor: RequestActor): Promise<SolutionInstantiated> {
      const solution = solutionOr404(solutionKey);
      /*
       * What the hires run on.
       *
       * The person chooses it on the discovery screen. With no choice the registry probes the machine for its
       * recommendation, which is what every pick did before the screen offered one.
       *
       * Read before the transaction opens: a probe inside it would hold the company lock while it ran.
       */
      const harness = input.harness ? { kind: input.harness.kind, config: {} } : await deps.defaultHarness();
      const known = await deps.harnessModels(harness.kind);
      try {
        return await db.transaction((tx) => instantiateWithin(tx, companyId, solution, input, actor, harness, known));
      } catch (err) {
        if (err instanceof ConflictError) throw new ConflictError(`${err.message}. Nothing was created.`, err.details);
        throw err;
      }
    },
  };
}

/** Re-exported: the roster lives in shared so the setup screen builds the same one. */
export { hiresOf } from "@hindsight-os/shared";

export type SolutionService = ReturnType<typeof createSolutionService>;
