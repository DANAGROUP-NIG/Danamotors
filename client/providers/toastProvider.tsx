"use client";

import { Toaster } from "sonner";
import { useDarkMode } from "@/hooks/use-theme";

export function ToastProvider() {
  const dark = useDarkMode();
  return <Toaster theme={dark ? "dark" : "light"} richColors position="top-right" offset={{ top: "5rem", right: "1rem" }} mobileOffset={{ top: "4.5rem" }} />;
}
