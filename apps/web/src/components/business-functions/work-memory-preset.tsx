"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { exportWorkMemoryPreset, importWorkMemoryPreset, type BusinessFunction, type WorkMemoryPolicy, type WorkMemorySettings } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";

type Props = {
  type: BusinessFunction["deliverableTypes"][number];
  stages: WorkMemorySettings["terminalStages"];
  policy: WorkMemoryPolicy;
  commitmentKeys: string[];
  onImport: (policy: WorkMemoryPolicy) => void;
};

export function WorkMemoryPreset({ type, stages, policy, commitmentKeys, onImport }: Props) {
  const t = useTranslations("workMemory");
  const [notice, setNotice] = useState<WorkMemoryPolicy["mode"] | "failed" | null>(null);

  function download() {
    try {
      const preset = exportWorkMemoryPreset(type, stages, policy);
      const url = URL.createObjectURL(new Blob([JSON.stringify(preset, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = type.key + "-work-memory.json";
      link.click();
      URL.revokeObjectURL(url);
      setNotice(null);
    } catch { setNotice("failed"); }
  }

  async function load(file: File) {
    try {
      if (file.size > 64_000) throw new Error("Preset too large");
      const input = JSON.parse(await file.text());
      onImport(importWorkMemoryPreset(input, type, stages, commitmentKeys));
      setNotice(input.mode);
    } catch { setNotice("failed"); }
  }

  return <details className="space-y-2">
    <summary className="cursor-pointer">{t("presetTitle")}</summary>
    <Button variant="outline" size="sm" onClick={download}>{t("presetExport")}</Button>
    <label className="grid gap-1">
      {t("presetImport")}
      <input type="file" accept="application/json,.json" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void load(file);
      }} />
    </label>
    {notice && <p role={notice === "failed" ? "alert" : "status"}>{notice === "failed" ? t("presetFailed") : t("presetLoaded", { mode: t(notice) })}</p>}
  </details>;
}
