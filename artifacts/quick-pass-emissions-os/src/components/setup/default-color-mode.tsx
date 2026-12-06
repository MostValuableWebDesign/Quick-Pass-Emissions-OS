"use client";
import { useEffect } from "react";
import { useTheme } from "next-themes";

/**
 * Applies the business's starting light/dark mode once, only for people who have never
 * chosen one on this device. A personal choice always wins afterwards.
 */
export function DefaultColorMode({ mode }: { mode: "system" | "light" | "dark" | null }) {
  const { setTheme } = useTheme();
  useEffect(() => {
    if (!mode) return;
    try {
      if (window.localStorage.getItem("theme")) return;
    } catch {
      return;
    }
    setTheme(mode);
  }, [mode, setTheme]);
  return null;
}
