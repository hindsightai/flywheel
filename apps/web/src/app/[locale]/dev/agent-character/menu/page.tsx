"use client";

import { useTranslations } from "next-intl";

import { ThemeToggle } from "@/components/theme-toggle";
import { AgentCharacter, type AgentCharacterState } from "@/components/agent-character/agent-character";
import { AGENT_PALETTE, agentColorFromHue } from "@/components/agent-character/colors";

/** Five agents of one team, as the rail would list them. */
const AGENTS: { name: string; palette: number; state: AgentCharacterState }[] = [
  { name: "Editor", palette: 0, state: "active" },
  { name: "Analyst", palette: 6, state: "active" },
  { name: "Writer", palette: 3, state: "idle" },
  { name: "Watcher", palette: 8, state: "idle" },
  { name: "Researcher", palette: 1, state: "active" },
];

/** Three sizes in two states, plus the rail, keep the page under the browser limit of about 16 WebGL canvases. */
const SIZES = [20, 24, 32];

const colorOf = (palette: number) => agentColorFromHue(AGENT_PALETTE[palette]!.hue);

/** A development page: the agent character at icon size, in a mock of the rail. No navigation links to it. */
export default function AgentCharacterMenuDevPage() {
  const t = useTranslations("devCharacter.menu");
  return (
    <main className="mx-auto flex w-full max-w-[1024px] flex-col gap-8 px-6 py-10">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[13px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <ThemeToggle />
      </div>

      <div className="flex flex-wrap items-start gap-10">
        <nav aria-label={t("railLabel")} className="w-60 rounded-lg border border-border bg-sidebar p-2">
          <p className="px-2 pt-1 pb-2 text-xs font-medium text-muted-foreground">{t("agents")}</p>
          <ul className="flex flex-col">
            {AGENTS.map((agent) => (
              <li key={agent.name} className="flex h-8 items-center gap-2 rounded-md px-2 text-sm text-foreground hover:bg-accent">
                <AgentCharacter color={colorOf(agent.palette)} state={agent.state} size={24} label={agent.name} />
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                <span className="text-xs text-muted-foreground">{agent.state === "active" ? t("working") : t("idle")}</span>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-labelledby="sizes" className="flex flex-col gap-3">
          <h2 id="sizes" className="text-sm font-medium">{t("sizes")}</h2>
          {(["active", "idle"] as const).map((state) => (
            <div key={state} className="flex items-end gap-5">
              {SIZES.map((size) => (
                <div key={size} className="flex flex-col items-center gap-1">
                  <AgentCharacter color={colorOf(6)} state={state} size={size} label={`${size}px`} />
                  <span className="text-[11px] tabular-nums text-muted-foreground">{size}px</span>
                </div>
              ))}
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
