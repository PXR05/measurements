import React from "react";
import { cn } from "./Button";
import { PxSwitch } from "../px/PxSwitch";

const GRID_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
  5: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5",
  6: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6",
  7: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-7",
};

const SPAN_CLASSES: Record<number, string> = {
  2: "sm:col-span-2",
  3: "sm:col-span-2 lg:col-span-3",
  4: "sm:col-span-2 lg:col-span-4",
};

export function FormGrid({
  children,
  className,
  cols = 4,
}: {
  children: React.ReactNode;
  className?: string;
  cols?: number;
}) {
  return (
    <div
      className={cn(
        "grid gap-px bg-edge border-b border-edge items-stretch",
        GRID_COLS[cols] ?? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function FilterBar({
  children,
  className,
  desktopCols = 5,
}: {
  children: React.ReactNode;
  className?: string;
  desktopCols?: number;
  tabletCols?: number;
  phoneCols?: number;
  phoneActionsFull?: boolean;
}) {
  return (
    <section
      aria-label="Filters"
      className={cn(
        "grid gap-px bg-edge border-b border-edge items-stretch",
        GRID_COLS[desktopCols] ?? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function FormField({
  label,
  htmlFor,
  span,
  help,
  error,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  span?: 1 | 2 | 3 | 4;
  help?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col bg-surface min-w-0", span && SPAN_CLASSES[span])}>
      <label
        htmlFor={htmlFor}
        className="flex items-center gap-1.5 min-h-8 px-4 border-b border-edge bg-surface-2/45 font-meta text-[11px] text-muted"
      >
        {label}
      </label>
      <div className="flex flex-col flex-1 min-w-0">{children}</div>
      {error ? (
        <span className="px-4 py-1 text-[11px] text-danger">{error}</span>
      ) : help ? (
        <span className="px-4 py-1 text-[11px] text-muted">{help}</span>
      ) : null}
    </div>
  );
}

export function SwitchCell({
  children,
  label,
  checked,
  onChange,
  disabled,
  span,
  className,
}: {
  children?: React.ReactNode;
  label?: React.ReactNode;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  span?: 1 | 2 | 3 | 4;
  className?: string;
}) {
  if (label !== undefined && onChange !== undefined) {
    return (
      <PxSwitch
        cell
        label={label}
        checked={Boolean(checked)}
        onChange={onChange}
        disabled={disabled}
        className={cn(span && SPAN_CLASSES[span], className)}
      />
    );
  }
  return (
    <div
      className={cn(
        "flex items-center min-h-11 px-4 bg-surface",
        span && SPAN_CLASSES[span],
        className,
      )}
    >
      {children}
    </div>
  );
}

export function FilterActions({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-stretch divide-x divide-edge bg-surface min-h-11 [&>*]:flex-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

export const INPUT_FLUSH =
  "px-input px-input-flush w-full flex-1 self-stretch min-h-[44px] px-4 bg-input text-fg rounded-none font-sans text-[13.5px] placeholder:text-muted/70 focus:outline-2 focus:outline-focus focus:-outline-offset-2 min-w-0";

export const INPUT_BOXED =
  "px-input h-9 px-3 bg-input text-fg border border-edge rounded-none font-sans text-[13.5px] placeholder:text-muted/70 focus:outline-2 focus:outline-focus focus:outline-offset-0 min-w-0";
