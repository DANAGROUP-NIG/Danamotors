"use client";

import { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, FileSpreadsheet, Mail, MessageCircle, Share2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { downloadCsv, downloadExcel, openMailto, openWhatsApp, pluralize, shareItems } from "@/lib/table-actions";

export interface BulkAction<T> {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  variant?: "default" | "outline" | "ghost" | "destructive";
  disabled?: boolean;
  hidden?: boolean;
  onClick: (items: T[]) => void;
}

type MaybeBulkAction<T> = BulkAction<T> | false | null | undefined;

export type BulkExportRow = Record<string, string | number | boolean | null | undefined>;

/**
 * The standard bulk actions every list offers: CSV, Excel, Share, Email and WhatsApp.
 * All five are built from the same rows and columns, so the export and the shared text always agree.
 */
export interface StandardBulkActions<T> {
  /** What one row is, singular: "indent", "job card". Used in share titles and email subjects. */
  noun: string;
  /** Plural when it is not noun + "s". */
  nounPlural?: string;
  /** File name without extension; called on each export so it carries the day's date. */
  filename: () => string;
  columns: { key: string; label: string }[];
  rows: (items: T[]) => BulkExportRow[];
  /** Text for one item when shared. Defaults to "Label: value" lines from the export columns. */
  formatText?: (item: T) => string;
}

function buildStandardActions<T>(standard: StandardBulkActions<T>): BulkAction<T>[] {
  const { noun, nounPlural, filename, columns, rows, formatText } = standard;
  const textOf = (items: T[]) => {
    if (formatText) return items.map(formatText).join("\n\n---\n\n");
    return rows(items)
      .map((row) =>
        columns
          .filter((c) => row[c.key] !== null && row[c.key] !== undefined && row[c.key] !== "")
          .map((c) => `${c.label}: ${typeof row[c.key] === "boolean" ? (row[c.key] ? "Yes" : "No") : row[c.key]}`)
          .join("\n"),
      )
      .join("\n\n---\n\n");
  };
  const title = (items: T[]) => `${pluralize(items.length, noun, nounPlural)} from Dana Motors`;
  return [
    { id: "csv", label: "CSV", icon: <Download />, onClick: (items) => downloadCsv(filename(), rows(items), columns) },
    { id: "excel", label: "Excel", icon: <FileSpreadsheet />, onClick: (items) => downloadExcel(filename(), rows(items), columns) },
    { id: "share", label: "Share", icon: <Share2 />, onClick: (items) => void shareItems({ title: title(items), text: textOf(items) }) },
    { id: "email", label: "Email", icon: <Mail />, onClick: (items) => openMailto({ subject: title(items), body: textOf(items) }) },
    { id: "whatsapp", label: "WhatsApp", icon: <MessageCircle />, onClick: (items) => openWhatsApp({ message: textOf(items) }) },
  ];
}

interface DataTableBulkToolbarProps<T> {
  selectedCount: number;
  totalCount: number;
  selectedItems: T[];
  /** Required, so every list offers the same five actions. */
  standard: StandardBulkActions<T>;
  /** Actions only this list has (delete, activate, mark not applicable); shown after the standard ones. */
  actions?: MaybeBulkAction<T>[];
  onClear: () => void;
  className?: string;
}

function isBulkAction<T>(value: MaybeBulkAction<T>): value is BulkAction<T> {
  return Boolean(value);
}

export function DataTableBulkToolbar<T>({
  selectedCount,
  totalCount,
  selectedItems,
  standard,
  actions = [],
  onClear,
  className,
}: DataTableBulkToolbarProps<T>) {
  const visibleActions = [...buildStandardActions(standard), ...actions.filter(isBulkAction)].filter((a) => !a.hidden);

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/10 bg-primary px-3 py-2.5 shadow-lg shadow-primary/10",
            className,
          )}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-sm font-bold text-white">
              {selectedCount}
            </div>
            <div className="leading-tight">
              <p className="text-sm font-semibold text-white">
                {pluralize(selectedCount, "item")} selected
              </p>
              <p className="text-sm text-white/70">
                of {totalCount} total
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {visibleActions.map((action) => {
              // Resolve the default once, so an action without a variant gets the same light-on-dark styling.
              const variant = action.variant ?? "ghost";
              return (
                <Button
                  key={action.id}
                  type="button"
                  size="sm"
                  variant={variant}
                  disabled={action.disabled}
                  onClick={() => action.onClick(selectedItems)}
                  className={cn(
                    "h-8 gap-1.5 text-sm font-semibold",
                    variant === "ghost" &&
                      "bg-white/10 text-white hover:bg-white/20 hover:text-white",
                    variant === "default" &&
                      "bg-white text-primary hover:bg-white/90",
                    variant === "outline" &&
                      "border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white",
                    variant === "destructive" &&
                      "bg-red-500 text-white hover:bg-red-600",
                  )}
                >
                  {action.icon && (
                    <span className="[&_svg]:size-3.5">{action.icon}</span>
                  )}
                  {action.label}
                </Button>
              );
            })}

            <div className="mx-1 h-5 w-px bg-white/20" />

            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onClear}
              className="h-8 w-8 p-0 text-white/80 hover:bg-white/10 hover:text-white"
              aria-label="Clear selection"
            >
              <X className="size-4" />
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
