"use client";

import { SkeletonRows } from "@/components/ui/loading-skeleton";
import { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTablePagination } from "./DataTablePagination";
import { DataTableEmptyState } from "./DataTableEmptyState";
import { DataTableBulkToolbar, type BulkAction, type StandardBulkActions } from "./DataTableBulkToolbar";
import { useDataTableSelection } from "@/hooks/use-data-table-selection";

export interface Column<T> {
  header: ReactNode;
  render: (item: T) => ReactNode;
  className?: string;
  headerClassName?: string;
}

export interface DataTableSelectionConfig<T = unknown> {
  selectedIds: Set<string>;
  isAllSelected: boolean;
  isIndeterminate: boolean;
  onToggleAll: () => void;
  onToggle: (id: string) => void;
  /** Needed when the table shows the bulk action bar for this selection. */
  clear?: () => void;
  /** The ticked rows, when the page can tick rows beyond the visible page (client-side lists). */
  selectedItems?: T[];
}

/** Tick boxes plus the bulk action bar: the five standard actions and any this list adds. */
export interface DataTableBulkConfig<T> extends StandardBulkActions<T> {
  /** Actions only this list has (delete, activate); shown after the standard ones. */
  actions?: (BulkAction<T> | false | null | undefined)[];
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  isLoading?: boolean;
  isFetching?: boolean;
  emptyMessage?: string;
  searchQuery?: string;
  rowKey: (item: T) => string | number;
  skeletonRowCount?: number;
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  onPageChange?: (page: number) => void;
  children?: ReactNode;
  /**
   * Tick boxes driven by the page. Pass it with `bulk` only when the page must clear the ticks itself
   * (after a delete, on a filter change); otherwise `bulk` alone lets the table keep track.
   */
  selection?: DataTableSelectionConfig<T>;
  /** Shows tick boxes and the standard bulk action bar. */
  bulk?: DataTableBulkConfig<T>;
  /** Extra classes for one row, e.g. to tint rows waiting on the user. */
  rowClassName?: (item: T) => string | undefined;
}

export function DataTable<T>({
  columns,
  data,
  isLoading,
  isFetching,
  emptyMessage,
  searchQuery,
  rowKey,
  skeletonRowCount = 5,
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  children,
  selection: pageSelection,
  bulk,
  rowClassName,
}: DataTableProps<T>) {
  // Always called (hooks rule); used only when the page shows the bulk bar without tracking ticks itself.
  const ownSelection = useDataTableSelection<T>({ data, rowKey });
  const selection = pageSelection ?? (bulk ? ownSelection : undefined);
  const isEmpty = !isLoading && data.length === 0;
  const effectiveColumns = selection
    ? [selectionColumn<T>(selection, rowKey), ...columns]
    : columns;

  return (
    <div className="grid gap-4">
      {children}

      {bulk && selection && (
        <DataTableBulkToolbar
          selectedCount={selection.selectedIds.size}
          totalCount={total ?? data.length}
          selectedItems={selection.selectedItems ?? data.filter((item) => selection.selectedIds.has(String(rowKey(item))))}
          onClear={selection.clear ?? (() => {})}
          standard={bulk}
          actions={bulk.actions}
        />
      )}

      <div className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-sm transition-shadow hover:shadow-md">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-busy={!!isLoading}>
            {isLoading && <caption className="sr-only">Loading records</caption>}
            <thead className="border-b border-[#e8edf3] bg-[#f8fafc]">
              <tr>
                {effectiveColumns.map((col, i) => (
                  <th
                    key={i}
                    className={cn(
                      "px-4 py-3 text-left text-sm font-semibold text-muted-foreground",
                      col.headerClassName,
                    )}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <SkeletonRows count={skeletonRowCount} columns={effectiveColumns.length} />
              ) : isEmpty ? (
                <DataTableEmptyState
                  colSpan={effectiveColumns.length}
                  searchQuery={searchQuery}
                  message={emptyMessage}
                />
              ) : (
                data.map((item) => {
                  const id = String(rowKey(item));
                  return (
                    <tr
                      key={id}
                      className={cn(
                        "group/row border-t border-border transition-all duration-150 hover:bg-muted/30 hover:shadow-[inset_0_0_0_1px_rgba(5,20,31,0.04)]",
                        rowClassName?.(item),
                      )}
                    >
                      {effectiveColumns.map((col, i) => (
                        <td key={i} className={cn("px-4 py-3", col.className)}>
                          {col.render(item)}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {page != null && pageSize != null && total != null && totalPages != null && onPageChange && total > pageSize && (
          <DataTablePagination
            page={page}
            pageSize={pageSize}
            total={total}
            totalPages={totalPages}
            isFetching={isFetching}
            onPageChange={onPageChange}
          />
        )}
      </div>
    </div>
  );
}

function selectionColumn<T>(
  selection: DataTableSelectionConfig<T>,
  rowKey: (item: T) => string | number,
): Column<T> {
  return {
    header: (
      <Checkbox
        checked={selection.isAllSelected}
        indeterminate={selection.isIndeterminate}
        onCheckedChange={selection.onToggleAll}
        aria-label="Select all rows"
      />
    ),
    headerClassName: "w-10 text-center",
    className: "w-10 text-center align-middle",
    render: (item: T) => {
      const id = String(rowKey(item));
      return (
        <Checkbox
          checked={selection.selectedIds.has(id)}
          onCheckedChange={() => selection.onToggle(id)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Select row ${id}`}
        />
      );
    },
  };
}
