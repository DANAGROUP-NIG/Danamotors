"use client";

import { Moon, Sun } from "lucide-react";
import { toggleTheme, useDarkMode } from "@/hooks/use-theme";

export function ThemeToggle({ branded = false }: { branded?: boolean }) {
  const dark = useDarkMode();
  const Icon = dark ? Sun : Moon;

  return (
    <button
      type="button"
      aria-label="Dark mode"
      aria-pressed={dark}
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      className={`shrink-0 rounded-lg p-2 transition focus-visible:outline-2 print:hidden ${
        branded
          ? "text-white hover:bg-white/10 focus-visible:outline-white"
          : "text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-ring"
      }`}
      onClick={toggleTheme}
    >
      <Icon aria-hidden className="size-5" />
    </button>
  );
}
