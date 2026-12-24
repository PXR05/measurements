import React from "react";
import { Button, ActionBar, cn } from "./Button";
import { EmptyState } from "./Feedback";

export function TableWrap({
  children,
  ariaLabel = "Data table",
  className,
}: {
  children: React.ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={cn("px-table-wrap overflow-x-auto border-b border-edge bg-surface", className)}
      tabIndex={0}
      role="region"
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}

export const TH_CLASS =
  "px-3 py-2.5 text-left font-meta font-normal text-[10.5px] tracking-[0.03em] uppercase text-muted bg-surface-2/40 border-b border-edge whitespace-nowrap";

export const TD_CLASS =
  "px-3 py-2 text-[13px] border-b border-edge text-fg align-middle";

export function ActionCell({
  children,
  minWidth = "min-w-[6.5rem]",
  className,
}: {
  children?: React.ReactNode;
  minWidth?: string;
  className?: string;
}) {
  return (
    <td
      className={cn(
        "relative p-0 w-px border-b border-l border-edge whitespace-nowrap align-middle",
        minWidth,
        className,
      )}
    >
      <div className="h-10" aria-hidden="true" />
      {children && (
        <div className="absolute inset-0 flex items-stretch divide-x divide-edge [&>*]:flex-1 [&>*]:min-h-0">
          {children}
        </div>
      )}
    </td>
  );
}

export function SimpleTable({
  headers,
  rows,
  ariaLabel = "Data table",
}: {
  headers: string[];
  rows: React.ReactNode[][];
  ariaLabel?: string;
}) {
  if (!rows.length) {
    return (
      <p className="m-0 px-4 py-3 text-[13px] text-muted border-b border-edge bg-surface">
        No qualifying records on this rig.
      </p>
    );
  }
  return (
    <TableWrap ariaLabel={ariaLabel}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={h} className={cn(TH_CLASS, i > 0 && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-surface-2/60">
              {r.map((v, j) => (
                <td
                  key={j}
                  className={cn(
                    TD_CLASS,
                    j > 0 && "text-right whitespace-nowrap tabular-nums",
                  )}
                >
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export interface DataColumn<T> {
  key: string;
  label: React.ReactNode;
  align?: "left" | "right";
  sortable?: boolean;
  sortKey?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  sort,
  order,
  onSort,
  emptyTitle = "No matching records",
  emptyDescription,
  ariaLabel = "Data table",
}: {
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string | number;
  sort?: string;
  order?: "asc" | "desc";
  onSort?: (key: string) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  ariaLabel?: string;
}) {
  if (!rows.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }
  return (
    <TableWrap ariaLabel={ariaLabel}>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {columns.map((col) => {
              const sk = col.sortKey || col.key;
              const active = sort === sk;
              return (
                <th
                  key={col.key}
                  className={cn(TH_CLASS, col.align === "right" && "text-right")}
                >
                  {col.sortable && onSort ? (
                    <button
                      type="button"
                      className={cn(
                        "bg-transparent border-0 p-0 cursor-pointer font-inherit uppercase tracking-inherit",
                        active ? "text-accent" : "text-inherit hover:text-fg",
                      )}
                      onClick={() => onSort(sk)}
                    >
                      {col.label}
                      {active ? (order === "asc" ? " ▲" : " ▼") : ""}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={rowKey(row, idx)} className="hover:bg-surface-2/60">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={cn(
                    TD_CLASS,
                    col.align === "right" && "text-right whitespace-nowrap tabular-nums",
                  )}
                >
                  {col.render(row, idx)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  sticky = false,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  sticky?: boolean;
  onPage: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const clamped = Math.min(Math.max(0, page), totalPages - 1);
  if (total <= pageSize) {
    return (
      <div className="flex items-center justify-between px-4 py-2.5 bg-surface border-b border-edge">
        <span className="text-muted font-mono text-[11px]">
          {total.toLocaleString()} total
        </span>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex flex-wrap items-stretch justify-between min-h-[44px] bg-surface border-b border-edge",
        sticky && "sticky bottom-0 z-20 border-t border-edge",
      )}
    >
      <span className="inline-flex items-center px-4 min-h-[44px] text-muted font-mono text-[11px]">
        {(clamped * pageSize + 1).toLocaleString()}–
        {Math.min(total, (clamped + 1) * pageSize).toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <ActionBar className="w-full sm:w-auto border-t sm:border-t-0 sm:border-l border-edge [&>button]:flex-1 sm:[&>button]:flex-none">
        <Button
          flush
          variant="secondary"
          disabled={clamped <= 0}
          onClick={() => onPage(clamped - 1)}
        >
          Previous
        </Button>
        <span className="inline-flex items-center px-4 min-h-[44px] font-mono text-[11px] text-fg bg-surface whitespace-nowrap">
          Page {clamped + 1} of {totalPages}
        </span>
        <Button
          flush
          variant="secondary"
          disabled={clamped >= totalPages - 1}
          onClick={() => onPage(clamped + 1)}
        >
          Next
        </Button>
      </ActionBar>
    </div>
  );
}
