"use client";

import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import styles from "./chief-home.module.css";

/**
 * The two starter objectives, by message key under `chief.starters`. The keys say what each one is about, not
 * which site it used to name: they read `linkedin` and `youtube` while the copy was a consumer app's.
 */
export const STARTERS = ["competitor", "channel"] as const;

/** Under the composer at the `objective` stage: the game's choice chips — two objectives to start from, or "Something else" to say your own. */
export function Starters({ onPick, onSomethingElse }: { onPick: (text: string) => void; onSomethingElse: () => void }) {
  const t = useTranslations("chief.starters");
  return (
    <div role="group" aria-label={t("label")} className={styles.choices}>
      {STARTERS.map((key) => {
        const text = t(key);
        return (
          <Button key={key} type="button" variant="outline" size="sm" className="rounded-full" onClick={() => onPick(text)}>
            {text}
          </Button>
        );
      })}
      <Button type="button" variant="ghost" size="sm" className="rounded-full text-muted-foreground" onClick={onSomethingElse}>
        {t("somethingElse")}
      </Button>
    </div>
  );
}
