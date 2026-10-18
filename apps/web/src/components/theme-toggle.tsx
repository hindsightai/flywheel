"use client";

import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconButton } from "@hindsight-os/ui";
import { useTheme } from "@/lib/theme-context";

export function ThemeToggle() {
  const { toggleTheme } = useTheme();
  const t = useTranslations("theme");
  // Both icons render; CSS picks one off the `.dark` class the init script already
  // set, so there is no first-paint flip while the provider hydrates.
  return (
    <IconButton aria-label={t("toggle")} onClick={toggleTheme}>
      <Sun className="hidden dark:block" />
      <Moon className="dark:hidden" />
    </IconButton>
  );
}
