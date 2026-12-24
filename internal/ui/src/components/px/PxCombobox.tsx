import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "../ui";

export interface ComboboxOption {
  value: string;
  label: string;
  meta?: string;
}

export interface PxComboboxProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  options: ComboboxOption[];
  value?: string;
  selectedLabel?: string;
  onSelect: (value: string) => void;
  onClear?: () => void;
  disabled?: boolean;
  clearOnSelect?: boolean;
  emptyText?: string;
  maxResults?: number;
  className?: string;
}

export function PxCombobox({
  id,
  label,
  ariaLabel,
  placeholder = "Search…",
  options,
  value = "",
  selectedLabel,
  onSelect,
  onClear,
  disabled,
  clearOnSelect = true,
  emptyText = "No matches.",
  maxResults = 10,
  className,
}: PxComboboxProps) {
  const autoId = useId();
  const inputId = id || autoId;
  const listId = `${inputId}-list`;
  const [query, setQuery] = useState(clearOnSelect ? "" : selectedLabel || value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!clearOnSelect && !open) {
      setQuery(selectedLabel ?? "");
    }
  }, [clearOnSelect, selectedLabel, open]);

  const activeQuery = !clearOnSelect && selectedLabel && query === selectedLabel ? "" : query;
  const deferredQuery = useDeferredValue(activeQuery);
  const filtered = useMemo(() => {
    const terms = deferredQuery.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return options
      .filter((opt) => {
        if (!terms.length) return true;
        const hay = `${opt.label} ${opt.meta || ""}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, maxResults);
  }, [options, deferredQuery, maxResults]);

  const pick = (opt: ComboboxOption) => {
    onSelect(opt.value);
    setQuery(clearOnSelect ? "" : opt.label);
    setActive(0);
    setOpen(false);
  };

  return (
    <div
      ref={containerRef}
      className={cn("relative flex flex-col flex-1 h-full w-full min-w-0", className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          if (!clearOnSelect) setQuery(selectedLabel ?? "");
        }
      }}
    >
      {label && (
        <label
          htmlFor={inputId}
          className="flex items-center min-h-8 px-4 border-b border-edge bg-surface-2/45 font-meta text-[11px] text-muted"
        >
          {label}
        </label>
      )}
      <div className="flex items-stretch flex-1 w-full min-h-11 bg-input">
        <input
          id={inputId}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={!label ? ariaLabel : undefined}
          aria-activedescendant={open && filtered[active] ? `${listId}-${active}` : undefined}
          placeholder={placeholder}
          disabled={disabled}
          value={query}
          className="flex-1 min-w-0 min-h-11 h-full px-4 border-0 rounded-none bg-transparent text-fg text-[13.5px] placeholder:text-muted/70 focus:outline-2 focus:outline-focus focus:-outline-offset-2"
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              if (!clearOnSelect) setQuery(selectedLabel ?? "");
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              setActive((i) => Math.max(0, i - 1));
              return;
            }
            if (e.key === "Enter" && open && filtered[active]) {
              e.preventDefault();
              pick(filtered[active]);
            }
          }}
        />
        {!clearOnSelect && onClear && (selectedLabel || value) && (
          <button
            type="button"
            aria-label="Clear selection"
            title="Clear"
            className="px-3.5 border-0 border-l border-edge bg-surface-2 hover:bg-accent hover:text-accent-fg text-fg text-base leading-none cursor-pointer"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery("");
              onClear();
            }}
          >
            ×
          </button>
        )}
      </div>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-40 m-0 p-1 list-none max-h-60 overflow-y-auto bg-surface border border-edge border-t-0 shadow-lg"
        >
          {filtered.length ? (
            filtered.map((opt, i) => (
              <li
                key={opt.value}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn(
                  "px-3 py-2 flex justify-between items-center gap-2 cursor-pointer text-[13px]",
                  i === active ? "bg-accent text-accent-fg" : "text-fg hover:bg-surface-2",
                )}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(opt);
                }}
              >
                <span className="truncate">{opt.label}</span>
                {opt.meta && <small className="opacity-80 flex-none">{opt.meta}</small>}
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-[12.5px] text-muted">{emptyText}</li>
          )}
        </ul>
      )}
    </div>
  );
}
