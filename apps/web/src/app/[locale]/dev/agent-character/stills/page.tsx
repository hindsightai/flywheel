"use client";

import { AgentCharacter } from "@/components/agent-character/agent-character";
import { AGENT_PALETTE, agentColorFromHue } from "@/components/agent-character/colors";

/** The size each still is drawn at. The images show at 64 pixels or less, so this is three times that and more. */
const STILL_SIZE = 192;

/**
 * A development page: one still of each palette color, awake, in the icon framing. `scripts/render-agent-stills.mjs`
 * photographs each box into `public/agents/<color>.png`. The flat agent images are these photographs.
 */
export default function AgentStillsDevPage() {
  return (
    <main className="flex flex-wrap gap-6 p-6" style={{ background: "transparent" }}>
      {AGENT_PALETTE.map((entry) => (
        <div key={entry.name} data-still={entry.name} style={{ width: STILL_SIZE, height: STILL_SIZE }}>
          <AgentCharacter color={agentColorFromHue(entry.hue)} state="active" size={STILL_SIZE} compact still label={entry.name} />
        </div>
      ))}
    </main>
  );
}
