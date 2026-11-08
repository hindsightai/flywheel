"use client";

import { ThemeToggle } from "@/components/theme-toggle";
import { AgentGlyph } from "@/components/agent-character/agent-glyph";
import { AGENT_PALETTE, agentColorFromHue } from "@/components/agent-character/colors";

const SIZES = [16, 20, 24, 32, 64];

/** A development page: the flat character at every size, in every palette color. No link goes here. */
export default function AgentGlyphDevPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1024px] flex-col gap-8 px-6 py-10">
      <div className="flex justify-end">
        <ThemeToggle />
      </div>
      <section className="flex flex-col gap-4">
          {SIZES.map((size) => (
            <div key={size} className="flex flex-wrap items-center gap-4">
              <span className="w-10 font-mono text-[11px] text-muted-foreground">{size}</span>
              {AGENT_PALETTE.map((entry) => (
                <AgentGlyph key={entry.name} color={agentColorFromHue(entry.hue)} size={size} />
              ))}
            </div>
          ))}
      </section>
      <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
        {["Analyst", "Battlecard Writer", "Editor"].map((name, i) => (
          <div key={name} className="flex items-center gap-2 text-[13px]">
            <AgentGlyph color={agentColorFromHue(AGENT_PALETTE[i * 3]!.hue)} size={20} />
            <span className="font-medium">{name}</span>
            <span className="text-muted-foreground">changed the status</span>
          </div>
        ))}
      </section>
    </main>
  );
}
