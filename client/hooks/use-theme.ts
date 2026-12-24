"use client";

import { useSyncExternalStore } from "react";
import { themeKey } from "@/lib/theme";

const eventName = "app-theme-change";

function isDark() {
  return document.documentElement.dataset.theme === "dark";
}

function applyTheme(dark: boolean) {
  if (dark) document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  window.dispatchEvent(new Event(eventName));
}

function subscribe(refresh: () => void) {
  function sync(event: StorageEvent) {
    if (event.key === themeKey || event.key === null) {
      const dark = event.newValue === "dark";
      if (dark !== isDark()) applyTheme(dark);
    }
  }
  window.addEventListener(eventName, refresh);
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener(eventName, refresh);
    window.removeEventListener("storage", sync);
  };
}

export function toggleTheme() {
  const dark = !isDark();
  applyTheme(dark);
  try {
    localStorage.setItem(themeKey, dark ? "dark" : "light");
    localStorage.removeItem("DanaMotors_finance_dark");
  } catch {
    // Keep the active document usable when browser storage is restricted.
  }
}

export function useDarkMode() {
  return useSyncExternalStore(subscribe, isDark, () => false);
}
