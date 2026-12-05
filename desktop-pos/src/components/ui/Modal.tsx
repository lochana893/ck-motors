import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { X } from "lucide-react";
import { Button } from "./Button";

export function Modal({ open, onClose, title, subtitle, children, footer, size = "md", dismissable = true }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "full";
  dismissable?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissable) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const first = panel.current?.querySelector<HTMLElement>("[data-autofocus], input:not([type=hidden]), select, textarea");
    first?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, dismissable]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 pt-[env(safe-area-inset-top)] backdrop-blur-[1px] sm:items-center sm:p-6" onMouseDown={(e) => {
      if (e.target === e.currentTarget && dismissable) onClose();
    }}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        className={clsx(
          "flex max-h-full w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-card shadow-2xl sm:rounded-xl",
          size === "sm" && "max-w-md",
          size === "md" && "max-w-xl",
          size === "lg" && "max-w-3xl",
          size === "xl" && "max-w-5xl",
          size === "full" && "h-full max-w-[1400px]",
          size !== "sm" && "max-sm:h-full max-sm:rounded-none",
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3 sm:px-6 sm:py-4">
          <div>
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
          {dismissable && (
            <button onClick={onClose} className="rounded-md p-1 text-subtle hover:bg-card-2 hover:text-ink" aria-label="Close">
              <X className="size-5" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card-2 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", danger, busy, error, onConfirm, onClose, children }: {
  open: boolean; title: string; message?: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean;
  error?: string | null; onConfirm: () => void; onClose: () => void; children?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={danger ? "danger" : "primary"} loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      {message && <div className="text-sm text-muted">{message}</div>}
      {children && <div className="mt-4">{children}</div>}
      {error && <p className="mt-3 rounded-md bg-bad-bg px-3 py-2 text-sm text-bad">{error}</p>}
    </Modal>
  );
}
