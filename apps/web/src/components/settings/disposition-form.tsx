"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Company, Disposition } from "@hindsight-os/shared";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Slider } from "@hindsight-os/ui";
import { usePatchCompany } from "@/lib/api/companies";

const TRAITS = ["skepticism", "literalism", "empathy"] as const;

/** Spec §8 disposition sliders (1–5 each, spec §5). Saving sends the whole settings object; the server resyncs the bank (spec §7). */
export function DispositionForm({ company }: { company: Company }) {
  const t = useTranslations("settings.disposition");
  const patch = usePatchCompany(company.id);
  const [disposition, setDisposition] = useState<Disposition>(company.settings.disposition);
  const dirty = TRAITS.some((trait) => disposition[trait] !== company.settings.disposition[trait]);

  return (
    <Card>
      <CardHeader className="p-[21px] pb-0">
        <CardTitle className="text-[16px] leading-[22px]">{t("heading")}</CardTitle>
        <CardDescription className="text-[13px] leading-[19px]">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-[21px] pt-4">
        {TRAITS.map((trait) => (
          <div key={trait} className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[13px]">
              <span id={`disposition-${trait}`} className="font-medium">
                {t(trait)}
              </span>
              <span className="tabular-nums text-muted-foreground">{t("level", { value: disposition[trait] })}</span>
            </div>
            <Slider
              aria-labelledby={`disposition-${trait}`}
              min={1}
              max={5}
              step={1}
              value={[disposition[trait]]}
              onValueChange={(values) => {
                const next = values[0];
                if (next !== undefined) setDisposition((current) => ({ ...current, [trait]: next }));
              }}
            />
          </div>
        ))}
        <div className="flex justify-end">
          <Button variant="outline" disabled={!dirty || patch.isPending} onClick={() => patch.mutate({ settings: { disposition } }, { onSuccess: () => toast.success(t("saved")) })}>
            {patch.isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
