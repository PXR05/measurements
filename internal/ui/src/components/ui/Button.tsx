import React from "react";
import { Link, type LinkProps } from "react-router-dom";

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const PX_VARIANT: Record<ButtonVariant, string | undefined> = {
  primary: "accent",
  secondary: undefined,
  outline: "outline",
  ghost: "ghost",
  danger: "danger",
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  secondary: "bg-surface-2/60 text-fg hover:bg-surface-2",
  outline: "bg-surface text-fg hover:bg-surface-2",
  ghost: "bg-transparent text-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger text-white hover:opacity-90",
};

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

export function buttonClass({
  variant = "secondary",
  size = "md",
  flush = false,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  flush?: boolean;
  className?: string;
} = {}): string {
  return cn(
    "px-btn inline-flex items-center justify-center whitespace-nowrap font-meta font-normal cursor-pointer transition-colors no-underline hover:no-underline disabled:opacity-45 disabled:cursor-not-allowed rounded-none select-none",
    flush
      ? "px-btn-flush min-h-[44px] self-stretch px-4 text-[11px] tracking-[0.02em]"
      : size === "sm"
        ? "h-8 px-2.5 text-[11px] border border-edge"
        : "h-9 px-3.5 text-xs border border-edge",
    VARIANT_CLASSES[variant],
    className,
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  flush?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  flush = false,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      data-variant={PX_VARIANT[variant]}
      className={buttonClass({ variant, size, flush, className })}
      {...rest}
    />
  );
}

export interface ActionLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  flush?: boolean;
}

export function ActionLink({
  variant = "secondary",
  size = "md",
  flush = false,
  className,
  ...rest
}: ActionLinkProps) {
  return (
    <Link
      data-variant={PX_VARIANT[variant]}
      className={buttonClass({ variant, size, flush, className })}
      {...rest}
    />
  );
}

export function ActionBar({
  children,
  className,
  ariaLabel,
}: {
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={cn(
        "flex items-stretch divide-x divide-edge flex-none",
        className,
      )}
    >
      {children}
    </div>
  );
}
