"use client";

import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { IconButton } from "@hindsight-os/ui";
import { useTheme } from "@/lib/theme-context";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const t = useTranslations("theme");
  return (
    <IconButton aria-label={t("toggle")} onClick={toggleTheme}>
      {theme === "dark" ? <Sun /> : <Moon />}
    </IconButton>
  );
}
