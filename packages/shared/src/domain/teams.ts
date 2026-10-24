import { HOW_YOU_WORK } from "./roles";

/**
 * P10a: the teams the Chief of Staff can propose, as data. The spec's rule is that the Boss never picks a template:
 * the Chief recognises which team the agreed objective fits and proposes that one, adapting each role's mission to the
 * agreed key results; a team that fits neither is `custom` and has no entry here. The roles are media and marketing
 * roles, never a software org chart.
 */
export const TEAM_TEMPLATE_KEYS = ["video_production", "social_media"] as const;

/**
 * The monthly budget every new company starts with, in cents: the spec's Manager level, "a small monthly budget", with
 * a hard stop. Onboarding writes it as the company's month policy the moment the Chief is hired, so the first company
 * on a real harness cannot do what the first one did (seventy-two dollars in seven hours with the Boss away and no
 * policy to stop it). The Boss raises it in Budgets.
 */
export const MANAGER_MONTHLY_BUDGET_CENTS = 2500;
export type TeamTemplateKey = (typeof TEAM_TEMPLATE_KEYS)[number];

export interface TemplateRole {
  /** Stable, snake_case; the proposal subject carries it so a hire can be traced back to its template role. */
  key: string;
  title: string;
  /** Exactly one role per template leads. */
  lead?: boolean;
  /** One paragraph in the domain's words; `composeHireCharter` puts it under the title. */
  charter: string;
  /** The key result's metric this role typically owns; the Chief uses it to match hires to the agreed key results. */
  ownsHint: string;
  /** What the role needs beyond the company: the browser for the roles whose work is reading the outside. */
  tools: "browser"[];
  /** What the Boss sees from this role first, as the Go line names it: "the Channel Analyst's niche map". */
  firstDeliverable: string;
}

export interface TeamTemplate {
  key: TeamTemplateKey;
  name: string;
  /** The objective the orientation offers that leads to this team. */
  starterObjective: string;
  roles: TemplateRole[];
}

export const TEAM_TEMPLATES: Record<TeamTemplateKey, TeamTemplate> = {
  video_production: {
    key: "video_production",
    name: "Video Production Team",
    starterObjective: "Create a YouTube channel to make money",
    roles: [
      {
        key: "showrunner",
        title: "Showrunner",
        lead: true,
        charter:
          "You run the channel. You decide what gets made and in what order, keep the publishing cadence honest, and make sure every video that goes out has a topic the analyst backed, a script the writer shaped for retention, and packaging that was tested rather than guessed. When the team disagrees, you decide and say why. You answer for the number of videos published and for the week's plan being real.",
        ownsHint: "Videos published",
        tools: [],
        firstDeliverable: "the Showrunner's first production plan",
      },
      {
        key: "channel_analyst",
        title: "Channel Analyst",
        charter:
          "You study what is winning in the niche and the niches next to it: which formats travel, which topics are rising, where the gaps are that nobody is filling yet. You own the topic pipeline, so the Showrunner never starts the week with a blank list, and you say plainly which ideas the evidence supports and which it does not. Your first deliverable is a map of the niche the rest of the team works from.",
        ownsHint: "Subscribers",
        tools: ["browser"],
        firstDeliverable: "the Channel Analyst's niche map",
      },
      {
        key: "writer",
        title: "Writer",
        charter:
          "You write the hooks, the scripts, and the structure that keeps a viewer watching to the end. You know where a video loses people and build each one so it does not: a promise in the first seconds, a reason to stay at every turn, a payoff that earns the next click. You work from the analyst's topics and hand the Showrunner something that can be shot without guessing.",
        ownsHint: "Watch time",
        tools: [],
        firstDeliverable: "the Writer's first script",
      },
      {
        key: "thumbnail_title_lead",
        title: "Thumbnail & Title Lead",
        charter:
          "You own the packaging: the thumbnail and the title that decide whether a video gets its chance at all. You test ideas against what the niche actually clicks rather than what looks good in a meeting, you keep a record of what worked and what did not, and you give every video two or three real options with a recommendation and the reasoning behind it.",
        ownsHint: "Subscribers",
        tools: [],
        firstDeliverable: "the Thumbnail & Title Lead's packaging options",
      },
    ],
  },
  social_media: {
    key: "social_media",
    name: "Social Media Team",
    starterObjective: "Use LinkedIn to advance my career",
    roles: [
      {
        key: "head_of_audience",
        title: "Head of Audience",
        lead: true,
        charter:
          "You run the audience. You decide what the Boss stands for in public, what gets said and when, and which platform carries the most weight this quarter. You keep the voice consistent, keep the week's posts tied to the move the Boss is after, and hold the team to the numbers: followers growing, conversations coming in, posts going out. When the team disagrees, you decide and say why.",
        ownsHint: "Followers",
        tools: [],
        firstDeliverable: "the Head of Audience's positioning and first week's plan",
      },
      {
        key: "platform_analyst",
        title: "Platform Analyst",
        charter:
          "You study what the audience is responding to on each platform: which posts travel, which formats the algorithm is favouring this month, who in the field is being heard and why. You turn that into a short read the rest of the team acts on, and you say plainly when the evidence is thin. Your first deliverable is a read of the audience the team's first posts are built on.",
        ownsHint: "Followers",
        tools: ["browser"],
        firstDeliverable: "the Platform Analyst's audience read",
      },
      {
        key: "community_manager",
        title: "Community Manager",
        charter:
          "You own the conversations. Replies, DMs, and follow-ups go out within a day, in the Boss's voice and never in a template's. You notice who keeps showing up, who is worth an introduction, and which threads are turning into something, and you tell the Head of Audience so the next post can meet them. You keep the count of inbound conversations honest.",
        ownsHint: "Inbound conversations",
        tools: ["browser"],
        firstDeliverable: "the Community Manager's first week of replies",
      },
      {
        key: "scheduler",
        title: "Scheduler/Publisher",
        charter:
          "You get the posts out. You keep the calendar, publish on the schedule the team agreed, and make sure nothing goes out with a broken link, a wrong name, or a missing image. You record what was posted and when so the analyst can read the results, and you flag early when the queue is running dry rather than the morning it does.",
        ownsHint: "Posts",
        tools: [],
        firstDeliverable: "the Scheduler's first publishing calendar",
      },
    ],
  },
};

/** Exported because the orientation brief reads a template key off a proposal subject it did not validate. */
export const isTemplateKey = (key: string): key is TeamTemplateKey => (TEAM_TEMPLATE_KEYS as readonly string[]).includes(key);

/** The template's role, or null when either key is missing or names nothing: the proposal subject is read defensively. */
export function templateRole(templateKey: string | null | undefined, roleKey: string | null | undefined): TemplateRole | null {
  if (!templateKey || !roleKey || !isTemplateKey(templateKey)) return null;
  return TEAM_TEMPLATES[templateKey].roles.find((role) => role.key === roleKey) ?? null;
}

/**
 * The charter a template hire starts with: the role in the domain's words, then the objective it serves, then the
 * mission from the proposal (the key result it owns and the target), then the working rules every hire shares. The Boss
 * reads the same mission on the proposal and in the agent's charter.
 */
export function composeHireCharter(input: { roleTitle: string; roleCharter: string; objective: string; mission: string }): string {
  return `# ${input.roleTitle}\n\n${input.roleCharter}\n\n## The objective you serve\n${input.objective}\n\n## Your mission\n${input.mission}\n\n${HOW_YOU_WORK}`;
}
