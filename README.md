<p align="center">
  <img src="apps/web/public/hindsight-wordmark.svg" alt="Hindsight" width="420" />
</p>

<h1 align="center">Hindsight OS</h1>

<p align="center"><strong>A memory-first agentic operating system.</strong></p>

<p align="center">Give an AI team a business outcome to own. Put its experience to work every time it decides what to do next.</p>

[Quick start](#quick-start) · [How it works](#how-it-works) · [Build your own team](#build-your-own-team)

## Outcomes over activities

An agent can do everything you ask and still leave you doing the hardest part. When the work falls short, who figures out what to try next? If you have to remember what failed last month, interpret this week's results, and write the next prompt, you're still running the function.

Hindsight OS gives that responsibility to the team. We built it on **Hindsight**, our open-source agent memory platform, so a team can spend months working toward a goal and bring those months of experience to its next decision. [Explore Hindsight](https://github.com/vectorize-io/hindsight)

Say you want ten qualified sales meetings a week. One audience replies to almost every email but rarely books a meeting. Another barely replies, yet sends buyers who show up. Which audience gets next week's effort? A team that remembers who it contacted, why it chose them, and which replies became meetings has a reason to change course. Without that experience, the same model can make the same perfectly reasonable mistake every Monday.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/feedback-loop.svg">
  <source media="(prefers-color-scheme: light)" srcset=".github/images/feedback-loop-light.svg">
  <img src=".github/images/feedback-loop-light.svg" width="510" alt="The team sets a goal, plans and executes, measures results, runs experiments, remembers what it learns, and adapts the plan.">
</picture>

When a team runs an experiment, the lead picks what to vary, the measure to watch, and a day to review the result. Hindsight OS brings the decision back to the lead on that day. The lead can keep a choice or extend the test if the evidence is thin. [Experiment review tests](apps/server/test/services/experiments.test.ts)

When the team reviews a finished piece of work, its lead can record what happened, what you corrected, and what another agent should know before attempting similar work. Hindsight lets a later lead find that account and open the exact review behind it. That gives the team a way to question an old lesson when the circumstances change. [Review and recall tests](apps/server/test/services/lookback-reports.test.ts)

## Build your own team

Decide what work the team owns, which tools it can use, and which decisions need you. You can give agents your own skills and documents, schedule recurring work, and define the results you want to track. The team dashboard shows work in progress. Its inbox brings you the draft, question, or decision that needs your attention.

The catalog is a shortcut for a team someone has already designed. Inspect its roles, skills, and routines, adapt it to your organization, or package your own setup for others to install. [Browse catalog packages](packages/skills-catalog/entries/hindsight) · [Package authoring guide](packages/skills-catalog/entries/README.md)

## Quick start

You’ll need Node.js 22.19 or newer. Hindsight OS can use Claude Code or Codex with your existing sign-in. It detects the corresponding CLI on your path.

```bash
npx @vectorize-io/hindsight-os onboard
```

Onboarding starts local Postgres and the Hindsight memory service, installs a background service, and opens the [web app](http://localhost:3200). The first local Hindsight startup downloads a few gigabytes. If you already run Hindsight or use Hindsight Cloud, you can select it during onboarding.

In the web app, create a team from scratch or install one from the catalog. For a catalog team, the install preview lists the accounts, downloads, and optional paid services it uses.

## How it runs

Hindsight OS coordinates the team. It keeps plans, tasks, work products, and approval history in Postgres. Agents wake for assignments, replies, and scheduled routines. Between runs, you can inspect what they produced, what they’re waiting on, and what each run cost.

The default installation runs on your own computer. Model providers and connected tools receive the data needed for the work you assign. [Docker setup](docker/app/README.md) · [Kubernetes deployment](deploy/kubernetes/control-plane/README.md)

## Run from source

```bash
pnpm install
pnpm dev
```

The development instance runs the web app on port 3200 and the API on port 4800, or the next available ports. Its configuration is in `~/.hindsight-os/dev/config.json`.

Hindsight OS is open source under the [MIT license](LICENSE).
