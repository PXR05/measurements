import React from "react";
import { Link } from "react-router-dom";
import { Button, cn } from "./Button";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-2.5 px-4 py-9 bg-surface border-b border-edge text-center text-muted text-[13px]"
      role="status"
    >
      <span className="px-spinner text-accent" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-2 px-4 py-9 bg-surface border-b border-edge text-center text-muted text-[13px]"
      role="status"
    >
      <strong className="text-fg font-medium">{title}</strong>
      {description && <p className="m-0 max-w-md text-[12.5px]">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      className="flex items-stretch justify-between bg-danger/10 border-b border-danger/40 text-fg text-[13px]"
      role="alert"
    >
      <div className="px-4 py-3 flex-1 min-w-0">
        <strong className="text-danger">Could not load data.</strong>
        <div className="font-mono text-[11.5px] text-muted mt-0.5 break-words">{message}</div>
      </div>
      {onRetry && (
        <Button
          flush
          variant="outline"
          className="border-l border-danger/40"
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </div>
  );
}

export function Alert({
  tone = "warning",
  children,
}: {
  tone?: "warning" | "danger" | "info";
  children: React.ReactNode;
}) {
  return (
    <div
      className="px-alert border-b border-edge text-[13px]"
      data-tone={tone}
      role="alert"
    >
      {children}
    </div>
  );
}

export function Note({
  children,
  role,
}: {
  children: React.ReactNode;
  role?: string;
}) {
  return (
    <p
      role={role}
      className="m-0 px-4 py-2.5 bg-surface border-b border-edge text-[12.5px] leading-relaxed text-muted"
    >
      {children}
    </p>
  );
}

export function HelpTip({
  topic,
  anchor,
  label,
}: {
  topic: "glossary" | "methodology" | "faq";
  anchor: string;
  label?: string;
}) {
  return (
    <Link
      to={`/help/${topic}#${anchor}`}
      className="inline-grid place-items-center w-4 h-4 font-meta text-[10px] font-bold border border-edge text-muted hover:text-fg hover:bg-surface-2 no-underline hover:no-underline align-middle flex-none"
      title={label ? `About ${label}` : "View explanation"}
      aria-label={label ? `About ${label}` : "View explanation"}
    >
      ?
    </Link>
  );
}
