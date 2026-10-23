"use client";

import { createContext, useContext, useEffect, useState } from "react";

import { THEME_STORAGE_KEY as STORAGE_KEY } from "./theme-init-script";

type Theme = "light" | "dark";
/** What the viewer chose: a theme, or to follow the system. */
export type ThemeMode = Theme | "system";

const ThemeContext = createContext<{ theme: Theme; mode: ThemeMode; setMode: (mode: ThemeMode) => void; toggleTheme: () => void } | undefined>(undefined);

function systemTheme(): Theme {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const [mode, setModeState] = useState<ThemeMode>("system");

  useEffect(() => {
    let saved: ThemeMode = "system";
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === "light" || raw === "dark") saved = raw;
    } catch {}
    const initial = saved === "system" ? systemTheme() : saved;
    setModeState(saved);
    setTheme(initial);
    document.documentElement.classList.toggle("dark", initial === "dark");
  }, []);

  // Following the system means following it as it changes, not only at load.
  useEffect(() => {
    if (mode !== "system") return;
    let media: MediaQueryList | null = null;
    try {
      media = window.matchMedia("(prefers-color-scheme: dark)");
    } catch {
      return;
    }
    const onChange = (event: MediaQueryListEvent) => {
      const next: Theme = event.matches ? "dark" : "light";
      setTheme(next);
      document.documentElement.classList.toggle("dark", next === "dark");
    };
    media.addEventListener?.("change", onChange);
    return () => media?.removeEventListener?.("change", onChange);
  }, [mode]);

  const setMode = (next: ThemeMode) => {
    setModeState(next);
    const resolved = next === "system" ? systemTheme() : next;
    setTheme(resolved);
    try {
      if (next === "system") localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    document.documentElement.classList.toggle("dark", resolved === "dark");
  };

  const toggleTheme = () => setMode(theme === "light" ? "dark" : "light");

  return <ThemeContext.Provider value={{ theme, mode, setMode, toggleTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}
