"use client";

import { Toaster } from "sonner";

export function ToastProvider() {
  return <Toaster richColors position="top-right" offset={{ top: "5rem", right: "1rem" }} mobileOffset={{ top: "4.5rem" }} />;
}
