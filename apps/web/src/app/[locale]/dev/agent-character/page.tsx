"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Label, Slider, Tabs, TabsList, TabsTrigger } from "@hindsight-os/ui";

import { ThemeToggle } from "@/components/theme-toggle";
import { AgentCharacter, type AgentCharacterState } from "@/components/agent-character/agent-character";
import { AGENT_PALETTE, agentColorFromHue, oklchToSrgb, rgbToHex } from "@/components/agent-character/colors";

const swatchFill = (hue: number) => rgbToHex(oklchToSrgb(agentColorFromHue(hue)));

/** A development page for the 3D agent character. No navigation links to it. */
export default function AgentCharacterDevPage() {
  const t = useTranslations("devCharacter");
  const [state, setState] = useState<AgentCharacterState>("active");
  const [hue, setHue] = useState(AGENT_PALETTE[0]!.hue);
  const picked = AGENT_PALETTE.find((p) => p.hue === hue);
  const stateName = (s: AgentCharacterState) => (s === "idle" ? t("idle") : t("active"));

  return (
    <main className="mx-auto flex w-full max-w-[1024px] flex-col gap-6 px-6 py-10 xl:max-w-[1280px]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[18px] font-semibold leading-[22.5px] tracking-[-0.02em]">{t("title")}</h1>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("subtitle")}</p>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("themeNote")}</p>
        </div>
        <ThemeToggle />
      </div>

      <Card>
        <CardContent className="flex flex-col items-center gap-8 pt-6 md:flex-row md:items-center md:justify-center">
          <AgentCharacter
            color={agentColorFromHue(hue)}
            state={state}
            size={360}
            label={t("characterLabel", { name: picked ? t(`colors.${picked.name}`) : t("custom"), state: stateName(state) })}
          />
          <div className="flex w-full max-w-[320px] flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Label>{t("state")}</Label>
              <Tabs value={state} onValueChange={(v) => setState(v as AgentCharacterState)}>
                <TabsList>
                  <TabsTrigger value="idle">{t("idle")}</TabsTrigger>
                  <TabsTrigger value="active">{t("active")}</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            <div className="flex flex-col gap-2">
              <Label>{t("color")}</Label>
              <div className="flex flex-wrap gap-2">
                {AGENT_PALETTE.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    aria-label={t("useColor", { name: t(`colors.${p.name}`) })}
                    aria-pressed={p.hue === hue}
                    onClick={() => setHue(p.hue)}
                    className="h-7 w-7 rounded-full ring-offset-2 ring-offset-background transition-shadow aria-pressed:ring-2 aria-pressed:ring-foreground"
                    style={{ background: swatchFill(p.hue) }}
                  />
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label>{t("hue")}</Label>
                <span className="text-[13px] tabular-nums text-muted-foreground">{t("hueValue", { hue })}</span>
              </div>
              <Slider aria-label={t("hue")} min={0} max={359} step={1} value={[hue]} onValueChange={([v]) => setHue(v ?? 0)} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("paletteHeading")}</CardTitle>
          <CardDescription>{t("paletteDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {AGENT_PALETTE.map((p, i) => {
              const s: AgentCharacterState = i % 2 === 0 ? "idle" : "active";
              const name = t(`colors.${p.name}`);
              return (
                <div key={p.name} className="flex flex-col items-center gap-1">
                  <AgentCharacter color={agentColorFromHue(p.hue)} state={s} size={180} label={t("characterLabel", { name, state: stateName(s) })} />
                  <span className="text-[13px] font-medium">{name}</span>
                  <span className="text-[12px] tabular-nums text-muted-foreground">
                    {stateName(s)} · {swatchFill(p.hue)}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
