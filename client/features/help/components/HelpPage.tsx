"use client";

import { useId, useRef, type KeyboardEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import { PageHeader } from "@/components/headers/page-header";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { cn } from "@/lib/utils";
import { STAFF_GUIDES, type GuideKey } from "../lib/staff-guides";
import { defaultGuideFor, guideByKey, guideFromParam } from "../lib/help.logic";
import { GuideContent } from "./GuideContent";

/**
 * Help: the staff quick guides, one tab per role. It opens on the signed-in person's own guide;
 * the chosen guide is kept in the address bar (?guide=billing) so a link opens the same one.
 */
export function HelpPage() {
  const { role } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = guideFromParam(searchParams.get("guide")) ?? defaultGuideFor(role);
  const guide = guideByKey(current);

  const choose = (key: GuideKey) => router.replace(`${pathname}?guide=${key}`, { scroll: false });

  // Arrow keys, Home and End move between the tabs, as in a standard tab list.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = STAFF_GUIDES.length - 1;
    const next =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    choose(STAFF_GUIDES[next].key);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-5 p-4 md:p-6">
      <PageHeader
        title="Help"
        description="Quick guides for each role on the job card, with the exact buttons to press."
        className="print:hidden"
        actions={
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden="true" />
            Print this guide
          </Button>
        }
      />
      <div className="print:hidden">
        {/* The tabs wrap onto more rows on a phone, so every guide stays in view. */}
        <div role="tablist" aria-label="Guide for" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {STAFF_GUIDES.map((item, index) => {
            const selected = item.key === current;
            return (
              <button
                key={item.key}
                ref={(element) => {
                  tabRefs.current[index] = element;
                }}
                type="button"
                role="tab"
                id={`${tabsId}-${item.key}`}
                aria-selected={selected}
                aria-controls={`${tabsId}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => choose(item.key)}
                onKeyDown={(event) => onKeyDown(event, index)}
                className={cn(
                  "min-h-10 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.title}
              </button>
            );
          })}
        </div>
      </div>
      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${current}`} tabIndex={0} className="focus-visible:outline-none">
        <GuideContent guide={guide} />
      </div>
    </div>
  );
}
