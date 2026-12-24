import React, { useEffect, useRef } from "react";
import { Button } from "../ui";

export interface PxConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

type PxAlertDialogEl = HTMLElement & {
  open?: boolean;
  showModal?: () => void;
  close?: (returnValue?: string) => void;
};

export function PxConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: PxConfirmDialogProps) {
  const ref = useRef<PxAlertDialogEl>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const handleClose = () => {
      if (!busyRef.current) onCancelRef.current();
    };
    el.addEventListener("px-close", handleClose);
    return () => el.removeEventListener("px-close", handleClose);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal?.();
    } else if (!open && el.open) {
      el.close?.("");
    }
  }, [open]);

  return (
    <px-alert-dialog ref={ref} label={title} className="px-confirm-dialog">
      <span slot="title">{title}</span>
      <div>{description}</div>
      <div slot="footer" className="flex w-full items-stretch divide-x divide-edge [&>*]:flex-1">
        <Button flush variant="secondary" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          flush
          variant={danger ? "danger" : "primary"}
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "Working…" : confirmLabel}
        </Button>
      </div>
    </px-alert-dialog>
  );
}
