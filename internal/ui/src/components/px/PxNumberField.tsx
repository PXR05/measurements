import React from "react";
import { cn } from "../ui";

export interface PxNumberFieldProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number | "any";
  placeholder?: string;
  unit?: string;
  ariaLabel?: string;
  disabled?: boolean;
  readOnly?: boolean;
  invalid?: boolean;
  error?: string;
  className?: string;
  onBlur?: () => void;
}

export function PxNumberField({
  id,
  name,
  value,
  onChange,
  min,
  max,
  step = "any",
  placeholder = "Any",
  unit,
  ariaLabel,
  disabled,
  readOnly,
  invalid,
  error,
  className,
  onBlur,
}: PxNumberFieldProps) {
  const num = value.trim() === "" ? null : Number(value);
  const outOfRange =
    num != null &&
    (!Number.isFinite(num) ||
      (min != null && num < min) ||
      (max != null && num > max));
  const isInvalid = Boolean(invalid || error || outOfRange);

  return (
    <div className={cn("flex flex-col flex-1 h-full w-full min-w-0", className)}>
      <div
        className={cn(
          "px-input-group px-input-group-flush flex items-stretch flex-1 w-full min-h-11 bg-input",
          isInvalid && "ring-1 ring-inset ring-danger",
        )}
      >
        <input
          id={id}
          name={name}
          type="number"
          inputMode="decimal"
          value={value}
          min={min}
          max={max}
          step={step}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={isInvalid || undefined}
          disabled={disabled}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className="px-input px-input-flush flex-1 min-w-0 min-h-11 h-full px-4 rounded-none bg-transparent text-fg text-[13.5px] tabular-nums placeholder:text-muted/70 focus:outline-2 focus:outline-focus focus:-outline-offset-2"
        />
        {unit && (
          <span className="px-input-addon inline-flex items-center px-3 border-l border-edge bg-surface-2 text-muted font-meta text-[11px] flex-none">
            {unit}
          </span>
        )}
      </div>
      {error && <span className="block px-4 py-1 text-[11px] text-danger">{error}</span>}
    </div>
  );
}
