import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

let openModalCount = 0;

export function getOpenModalCount(): number {
  return openModalCount;
}

export function hasOpenModal(): boolean {
  return openModalCount > 0;
}

const modalStack: symbol[] = [];

function registerModal(token: symbol) {
  modalStack.push(token);
  openModalCount = modalStack.length;
}

function unregisterModal(token: symbol) {
  const idx = modalStack.indexOf(token);
  if (idx !== -1) {
    modalStack.splice(idx, 1);
  }
  openModalCount = modalStack.length;
}

function isTopModal(token: symbol): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1] === token;
}

export type DialogDismissReason = "escape" | "backdrop" | "close-button" | "action";

export interface AppDialogProps {
  open: boolean;
  onClose: (reason: DialogDismissReason) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  preventBackdropClose?: boolean;
  preventEscapeClose?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  bodyClassName?: string;
  hideHeaderClose?: boolean;
  ariaLabel?: string;
}

const SIZE_CLASSES: Record<NonNullable<AppDialogProps["size"]>, string> = {
  sm: "w-[min(380px,94vw)]",
  md: "w-[min(460px,94vw)]",
  lg: "w-[min(560px,94vw)]",
  xl: "w-[min(680px,94vw)]",
};

export const AppDialog: React.FC<AppDialogProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  preventBackdropClose = false,
  preventEscapeClose = false,
  initialFocusRef,
  className = "",
  bodyClassName = "",
  hideHeaderClose = false,
  ariaLabel,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tokenRef = useRef<symbol>(Symbol("AppDialog"));
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    const token = tokenRef.current;
    if (!open || !dialog) return;

    triggerRef.current = document.activeElement as HTMLElement | null;
    registerModal(token);

    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute("open", "");
      }
    }

    const focusTimer = window.setTimeout(() => {
      if (initialFocusRef?.current && dialog.contains(initialFocusRef.current)) {
        initialFocusRef.current.focus();
      } else {
        const auto = dialog.querySelector<HTMLElement>(
          "[data-dialog-initial-focus], [autofocus]"
        );
        if (auto) auto.focus();
      }
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!isTopModal(token)) return;
        e.preventDefault();
        e.stopPropagation();
        if (!preventEscapeClose) {
          onCloseRef.current("escape");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
      unregisterModal(token);
      if (dialog.open) {
        try {
          dialog.close();
        } catch {
          dialog.removeAttribute("open");
        }
      }
      const prev = triggerRef.current;
      triggerRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === "function") {
        window.setTimeout(() => prev.focus(), 0);
      } else {
        const heading = document.querySelector<HTMLElement>("main h1, main h2, header");
        if (heading && typeof heading.focus === "function") {
          heading.focus();
        }
      }
    };
  }, [initialFocusRef, open, preventEscapeClose]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ariaLabel ? undefined : titleId}
      aria-label={ariaLabel}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (isTopModal(tokenRef.current) && !preventEscapeClose) {
          onClose("escape");
        }
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !preventBackdropClose) {
          onClose("backdrop");
        }
      }}
      className={`app-dialog ${SIZE_CLASSES[size]} ${className}`}
    >
      <div className="app-dialog-surface">
        <div className="app-dialog-header">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[14px] font-semibold text-canvas-text">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 text-[12px] text-canvas-muted">
                {description}
              </p>
            )}
          </div>
          {!hideHeaderClose && (
            <button
              type="button"
              onClick={() => onClose("close-button")}
              aria-label="Close dialog"
              className="linear-icon-btn h-7 w-7 shrink-0"
            >
              <X size={15} />
            </button>
          )}
        </div>
        <div className={`app-dialog-body ${bodyClassName}`}>{children}</div>
        {footer && <div className="app-dialog-footer">{footer}</div>}
      </div>
    </dialog>
  );
};

export interface ConfirmDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: React.ReactNode;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  error?: string | null;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  pending = false,
  error = null,
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <AppDialog
      open={open}
      onClose={() => {
        if (!pending) onCancel();
      }}
      title={title}
      size="sm"
      preventBackdropClose
      preventEscapeClose={pending}
      initialFocusRef={cancelRef}
      footer={
        <>
          <button
            ref={cancelRef}
            data-dialog-initial-focus
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="linear-ghost-btn bordered"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className={
              destructive
                ? "inline-flex h-[28px] items-center gap-1.5 rounded-[6px] bg-[#b42318] px-3 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-55 dark:bg-[#dc2626]"
                : "linear-primary-btn"
            }
          >
            {pending ? "Working…" : confirmLabel}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-[13px] leading-relaxed text-canvas-secondary">
        <div>{description}</div>
        {error && (
          <div
            role="alert"
            className="rounded-md border border-[var(--status-urgent-border,var(--status-urgent))] bg-[var(--status-urgent-bg,transparent)] px-3 py-2 text-[12px] text-[var(--status-urgent-text,var(--status-urgent))]"
          >
            {error}
          </div>
        )}
      </div>
    </AppDialog>
  );
};
