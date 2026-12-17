"use client";

import { Toaster } from "sonner";
import { useTheme } from "@/lib/theme-context";

/** Sonner needs the theme passed explicitly; it does not read the `.dark` class. */
export function ThemedToaster() {
  const { theme } = useTheme();
  return <Toaster theme={theme} richColors closeButton position="top-right" />;
}
