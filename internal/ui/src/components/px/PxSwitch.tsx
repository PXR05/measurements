import React, { useEffect, useRef } from "react";
import { cn } from "../ui/Button";

export interface PxSwitchProps {
  id?: string;
  label: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  fill?: boolean;
  cell?: boolean;
  className?: string;
}

export function PxSwitch({
  id,
  label,
  checked,
  onChange,
  disabled,
  fill,
  cell,
  className,
}: PxSwitchProps) {
  const ref = useRef<HTMLElement & { checked?: boolean }>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handle = (e: Event) => {
      const detail = (e as CustomEvent<{ checked?: boolean }>).detail;
      onChangeRef.current(Boolean(detail?.checked ?? el.checked));
    };
    el.addEventListener("px-change", handle);
    return () => el.removeEventListener("px-change", handle);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.toggleAttribute("checked", Boolean(checked));
  }, [checked]);

  return (
    <px-switch
      ref={ref}
      id={id}
      disabled={disabled || undefined}
      className={cn(
        cell ? "px-switch-cell" : fill && "px-switch-fill",
        className,
      )}
    >
      {label}
    </px-switch>
  );
}
