"use client";
import { useEffect, useRef } from "react";

/** Prints once, as soon as the document is ready, when the page was opened with ?print=1 (from a Print menu). */
export function usePrintOnLoad(ready: boolean) {
  const printed = useRef(false);
  useEffect(() => {
    if (!ready || printed.current || new URLSearchParams(window.location.search).get("print") !== "1") return;
    printed.current = true;
    const timer = window.setTimeout(() => window.print(), 300);
    return () => window.clearTimeout(timer);
  }, [ready]);
}
