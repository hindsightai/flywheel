import { useTranslations } from "next-intl";

/** The value of 1 field before a change and after it. A field that had no value says so. */
export function EarlierAndNow({ earlier, now }: { earlier: string | null; now: string | null }) {
  const t = useTranslations("pipelines.history");
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 text-[12px] leading-[17px]">
      <dt className="text-muted-foreground">{t("earlier")}</dt>
      <dd className="break-words text-muted-foreground">{earlier ?? t("noValue")}</dd>
      <dt className="text-muted-foreground">{t("now")}</dt>
      <dd className="break-words text-foreground">{now ?? t("noValue")}</dd>
    </dl>
  );
}
