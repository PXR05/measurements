import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Model, full, link, useApp } from "../model";

const PALETTE_ROUTES = [
  { label: "Home", to: "/" },
  { label: "Overview", to: "/overview", shortcut: "Alt 1" },
  { label: "Explorer", to: "/explorer", shortcut: "Alt 2" },
  { label: "Compare", to: "/compare", shortcut: "Alt 3" },
  { label: "Analysis", to: "/analysis", shortcut: "Alt 4" },
  { label: "Analysis · Brands", to: "/analysis/brands" },
  { label: "Analysis · Sources", to: "/analysis/sources" },
  { label: "Analysis · Alternatives", to: "/analysis/alternatives" },
  { label: "Analysis · Spread", to: "/analysis/spread" },
  { label: "Analysis · Outliers", to: "/analysis/outliers" },
  { label: "Analysis · Tuning signatures", to: "/analysis/tuning" },
  { label: "Tuning map", to: "/research", shortcut: "Alt 5" },
  { label: "Data quality", to: "/quality", shortcut: "Alt 6" },
  { label: "Find matches", to: "/recommendations", shortcut: "Alt 7" },
  { label: "Parametric EQ", to: "/eq", shortcut: "Alt 8" },
  { label: "Management · Jobs", to: "/manage/jobs", shortcut: "Alt 9" },
  { label: "Management · Schedule", to: "/manage/schedule" },
  { label: "Management · Review", to: "/manage/review" },
  { label: "Management · Snapshots", to: "/manage/snapshots" },
  { label: "Management · Curation", to: "/manage/curation" },
  { label: "Management · Sources", to: "/manage/sources" },
  { label: "Management · Cache", to: "/manage/cache" },
  { label: "Management · Runs & issues", to: "/manage/runs" },
  { label: "Management · Settings", to: "/manage/settings" },
  { label: "Management · Audit", to: "/manage/audit" },
  { label: "Help · FAQ", to: "/help/faq" },
  { label: "Help · Glossary", to: "/help/glossary" },
  { label: "Help · Methodology", to: "/help/methodology" },
];

type PxDialogEl = HTMLElement & {
  open?: boolean;
  showModal?: () => void;
  close?: (returnValue?: string) => void;
};

export function CommandPalette({
  open,
  onClose,
  models,
}: {
  open: boolean;
  onClose: () => void;
  models: Model[];
}) {
  const navigate = useNavigate();
  const { adminEnabled } = useApp();
  const [query, setQuery] = useState("");
  const dialogRef = useRef<PxDialogEl>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      setQuery("");
      onCloseRef.current();
    };
    dlg.addEventListener("px-close", handleClose);
    return () => dlg.removeEventListener("px-close", handleClose);
  }, []);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal?.();
      setTimeout(() => inputRef.current?.focus(), 0);
    } else if (dlg.open) {
      dlg.close?.("");
    }
  }, [open]);

  const qLower = query.toLowerCase().trim();
  const matchedRoutes = PALETTE_ROUTES.filter(
    (r) =>
      (adminEnabled || !r.to.startsWith("/manage")) &&
      r.label.toLowerCase().includes(qLower),
  ).slice(0, 10);
  const matchedModels = qLower
    ? models.filter((m) => full(m).toLowerCase().includes(qLower)).slice(0, 8)
    : [];

  return (
    <px-dialog
      ref={dialogRef}
      size="sm"
      closedby="any"
      label="Quick search"
      className="px-palette-dialog"
    >
      <span slot="title">Quick search</span>
      <div className="border-b border-edge bg-surface">
        <input
          ref={inputRef}
          type="search"
          placeholder="Jump to page or model…"
          aria-label="Page or model"
          className="px-input px-input-flush w-full h-11 px-4 bg-input text-fg text-[13.5px] focus:outline-2 focus:outline-focus focus:-outline-offset-2"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              dialogRef.current?.querySelector<HTMLElement>("[data-choice]")?.click();
            }
          }}
        />
      </div>
      <div className="max-h-[60vh] overflow-y-auto divide-y divide-edge">
        {matchedRoutes.map((r) => (
          <button
            key={r.to}
            type="button"
            data-choice
            onClick={() => {
              onClose();
              navigate(r.to);
            }}
            className="flex items-center justify-between gap-3 w-full min-h-11 px-4 border-0 bg-surface hover:bg-surface-2 text-fg text-[13px] text-left cursor-pointer"
          >
            <span>{r.label}</span>
            {r.shortcut && <kbd className="px-kbd">{r.shortcut}</kbd>}
          </button>
        ))}
        {!matchedRoutes.length && !matchedModels.length && (
          <p className="m-0 px-4 py-3 text-muted text-[13px]">No results</p>
        )}
        {matchedModels.map((m) => (
          <button
            key={m.id}
            type="button"
            data-choice
            onClick={() => {
              onClose();
              navigate(link(m.id));
            }}
            className="flex items-center justify-between gap-3 w-full min-h-11 px-4 border-0 bg-surface hover:bg-surface-2 text-fg text-[13px] text-left cursor-pointer"
          >
            <span>{full(m)}</span>
            <small className="text-muted text-[11px]">Model</small>
          </button>
        ))}
      </div>
    </px-dialog>
  );
}
