import React, { useEffect, useRef } from "react";
import { cn } from "../ui";

export interface SelectOption {
  value: string;
  label: string;
}

export interface PxSelectProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  inline?: boolean;
  className?: string;
}

export function PxSelect({
  id,
  name,
  value,
  onChange,
  options,
  placeholder = "Select…",
  ariaLabel,
  disabled,
  inline,
  className,
}: PxSelectProps) {
  const ref = useRef<HTMLElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handle = (e: Event) => {
      const detail = (e as CustomEvent<{ value?: string }>).detail;
      const next = detail?.value ?? (el as HTMLSelectElement).value ?? "";
      onChangeRef.current(next);
    };
    el.addEventListener("px-change", handle);
    return () => el.removeEventListener("px-change", handle);
  }, []);

  useEffect(() => {
    const el = ref.current as (HTMLElement & { value?: string }) | null;
    if (!el) return;
    if (el.value !== value) {
      el.value = value;
    }
  }, [value, options]);

  return (
    <px-select
      ref={ref}
      id={id}
      name={name}
      value={value}
      placeholder={placeholder}
      label={ariaLabel}
      disabled={disabled || undefined}
      className={cn(
        "px-control-select",
        inline && "px-control-select-inline",
        className,
      )}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </px-select>
  );
}
