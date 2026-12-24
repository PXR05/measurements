import React, { useEffect, useRef } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowLeft } from "pixelarticons/react/ArrowLeft.js";
import { MoreHorizontal } from "pixelarticons/react/MoreHorizontal.js";
import { cn } from "./Button";

export interface SectionTab {
  to: string;
  label: string;
}

export function PageHeader({
  title,
  subtitle,
  backTo,
  backLabel = "Back",
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  backTo?: string;
  backLabel?: string;
  children?: React.ReactNode;
}) {
  const popoverRef = useRef<(HTMLElement & { close?: () => void }) | null>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    popoverRef.current?.close?.();
  }, [pathname]);

  return (
    <header className="relative bg-surface border-b border-edge">
      <div className="flex flex-nowrap items-stretch justify-between min-h-[55px]">
        {backTo && (
          <Link
            to={backTo}
            aria-label={backLabel}
            title={backLabel}
            className="inline-grid place-items-center w-[56px] min-h-[55px] border-r border-edge text-fg bg-transparent hover:bg-surface-2 hover:no-underline flex-none"
          >
            <ArrowLeft width={18} height={18} aria-hidden />
          </Link>
        )}
        <div className="flex-1 min-w-0 px-4 py-1 flex flex-col justify-center">
          <h1 className="m-0 font-display font-normal text-[clamp(1.22rem,2.3vw,1.72rem)] leading-[1.15] text-fg truncate">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 mb-0 text-[13px] text-muted leading-snug">{subtitle}</p>
          )}
        </div>
        {children && (
          <>
            <div className="hidden lg:flex items-stretch divide-x divide-edge border-l border-edge flex-none">
              {children}
            </div>
            <px-popover
              ref={popoverRef}
              align="end"
              className="px-header-popover flex lg:hidden"
            >
              <button
                slot="trigger"
                type="button"
                aria-label="Page actions"
                className="inline-grid place-items-center w-14 min-h-14 p-0 border-0 border-l border-edge bg-transparent text-fg hover:bg-surface-2 cursor-pointer transition-colors"
              >
                <MoreHorizontal width={18} height={18} aria-hidden />
              </button>
              <div
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("button, a, px-toggle")) {
                    popoverRef.current?.close?.();
                  }
                }}
                className="flex flex-col gap-1 [&>*]:w-full [&>*]:min-h-9 [&>*]:h-auto [&>*]:py-1.5 [&>*]:px-3 [&>*]:justify-start"
              >
                {children}
              </div>
            </px-popover>
          </>
        )}
      </div>
    </header>
  );
}

export function SectionTabs({
  label,
  items,
}: {
  label: string;
  items: SectionTab[];
}) {
  return (
    <nav
      className="flex flex-nowrap overflow-x-auto [scrollbar-width:thin] bg-surface border-b border-edge divide-x divide-edge"
      aria-label={label}
    >
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end
          className={({ isActive }) =>
            cn(
              "tab-link font-meta text-[12px] px-4 py-3 whitespace-nowrap no-underline hover:no-underline border-b-2 transition-colors",
              isActive
                ? "active text-accent border-b-accent bg-surface-2/55"
                : "text-muted border-b-transparent hover:text-fg hover:bg-surface-2",
            )
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Panel({
  title,
  actions,
  flush,
  className,
  dataManagePage,
  children,
}: {
  title: React.ReactNode;
  actions?: React.ReactNode;
  flush?: boolean;
  className?: string;
  dataManagePage?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn("bg-surface border-b border-edge min-w-0", className)}
      data-manage-page={dataManagePage}
    >
      <div className="flex items-stretch justify-between min-h-11 bg-surface-2 border-b border-edge">
        <h2 className="m-0 px-4 flex-1 min-w-0 flex items-center gap-2 font-display font-normal text-[14px] text-fg">
          {title}
        </h2>
        {actions && (
          <div className="flex items-stretch divide-x divide-edge border-l border-edge flex-none">
            {actions}
          </div>
        )}
      </div>
      <div className={flush ? "p-0" : "p-4"}>{children}</div>
    </section>
  );
}

export function SectionHeader({
  title,
  actions,
}: {
  title: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-stretch justify-between min-h-11 bg-surface-2 border-b border-edge">
      <h2 className="m-0 px-4 flex-1 min-w-0 flex items-center gap-2 font-display font-normal text-[14px] text-fg">
        {title}
      </h2>
      {actions && (
        <div className="flex items-stretch divide-x divide-edge border-l border-edge flex-none">
          {actions}
        </div>
      )}
    </div>
  );
}

export function Toolbar({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "ui-toolbar flex flex-col lg:flex-row lg:items-stretch lg:justify-between min-h-[44px] bg-surface border-b border-edge",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Grid({
  cols = 2,
  className,
  children,
}: {
  cols?: 2 | 3;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid gap-px bg-edge border-b border-edge items-stretch",
        cols === 3 ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1 md:grid-cols-2",
        "[&>*]:border-b-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

const STAT_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 md:grid-cols-3",
  4: "grid-cols-2 md:grid-cols-4",
};

export function StatGrid({
  items,
}: {
  items: {
    label: React.ReactNode;
    value: React.ReactNode;
    foot?: React.ReactNode;
    color?: string;
  }[];
}) {
  const colsClass = STAT_COLS[items.length] ?? "grid-cols-2 md:grid-cols-4";
  return (
    <div className={cn("grid gap-px bg-edge border-b border-edge", colsClass)}>
      {items.map((item, i) => (
        <div
          key={i}
          className="stat bg-surface px-4 py-3.5 min-w-0"
          style={item.color ? ({ "--stat-color": item.color } as React.CSSProperties) : undefined}
        >
          <div className="font-meta text-[11px] leading-snug text-muted">{item.label}</div>
          <div className="font-display text-[24px] md:text-[28px] leading-tight mt-1 text-fg">
            {item.value}
          </div>
          {item.foot && (
            <div className="text-[12px] leading-snug mt-1 text-muted [&_b]:font-normal [&_b]:text-[var(--stat-color,var(--px-fg))]">
              {item.foot}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function BandStrip({
  items,
}: {
  items: { label: React.ReactNode; value: React.ReactNode }[];
}) {
  return (
    <div className="grid gap-px bg-edge border-b border-edge grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
      {items.map((item, i) => (
        <div key={i} className="bg-surface px-4 py-3 min-w-0 flex flex-col gap-1">
          <span className="inline-flex items-center gap-1.5 font-meta text-[11px] text-muted">
            {item.label}
          </span>
          <strong className="font-display font-normal text-[17px] text-fg">
            {item.value}
          </strong>
        </div>
      ))}
    </div>
  );
}

export function KvGrid({
  items,
}: {
  items: { k: React.ReactNode; v: React.ReactNode }[];
}) {
  return (
    <div className="grid gap-px bg-edge border-b border-edge grid-cols-[repeat(auto-fit,minmax(175px,1fr))]">
      {items.map((item, i) => (
        <div key={i} className="bg-surface px-4 py-3 flex flex-col gap-1 min-w-0">
          <span className="font-meta text-[10px] tracking-[0.02em] text-muted uppercase">
            {item.k}
          </span>
          <span className="text-[14px] text-fg break-words">{item.v}</span>
        </div>
      ))}
    </div>
  );
}

export function StatusTag({
  status,
  children,
}: {
  status: string;
  children?: React.ReactNode;
}) {
  const s = (status || "").toLowerCase();
  const tone =
    s === "complete" || s === "ok" || s === "succeeded" || s === "active"
      ? "success"
      : s === "running"
        ? "accent"
        : s === "failed" || s === "excluded" || s === "invalid"
          ? "danger"
          : undefined;
  return (
    <span
      className="px-badge text-[10.5px] font-normal tracking-[0.02em] py-1 px-2"
      data-tone={tone}
    >
      {children ?? (status || "unknown")}
    </span>
  );
}

export function PanelLink({
  to,
  children,
}: {
  to: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className="inline-flex items-center justify-center min-h-[44px] self-stretch px-4 bg-surface-2/60 hover:bg-surface-2 text-fg font-meta text-[11px] whitespace-nowrap no-underline hover:no-underline"
    >
      {children}
    </Link>
  );
}
