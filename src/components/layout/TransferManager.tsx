import React, { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowDownToLine,
  CheckCircle2,
  CircleAlert,
  FolderOpen,
  Loader2,
  Square,
  Trash2,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatBytes } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import type { TransferProgress } from "@/types/canvas";

export const TransferManager: React.FC = () => {
  const transfers = useAppStore((s) => s.transfers);
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const clearCompleted = useAppStore((s) => s.clearCompletedTransfers);
  const stopTransfer = useAppStore((s) => s.stopTransfer);
  const stopAll = useAppStore((s) => s.stopAllTransfers);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    const unlistenDl = listen<TransferProgress>("download:progress", (ev) => {
      const p = ev.payload;
      upsertTransfer({
        id: p.id,
        kind: "download",
        bytes: p.bytes,
        total: p.total ?? null,
        status: p.stage === "done" ? "done" : "active",
      });
    });
    const unlistenUl = listen<TransferProgress>("upload:progress", (ev) => {
      const p = ev.payload;
      upsertTransfer({
        id: p.id,
        kind: "upload",
        bytes: p.bytes,
        total: p.total ?? null,
        status: p.stage === "done" ? "done" : "active",
      });
    });
    return () => {
      unlistenDl.then((fn) => fn()).catch(() => {});
      unlistenUl.then((fn) => fn()).catch(() => {});
    };
  }, [upsertTransfer]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const activeCount = transfers.filter((t) => t.status === "active").length;
  if (transfers.length === 0 && !open) return null;

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="shell-icon-btn relative"
        title={
          activeCount > 0
            ? `${activeCount} active ${activeCount === 1 ? "transfer" : "transfers"}`
            : "Recent downloads & uploads"
        }
        aria-label="Downloads and uploads"
      >
        {activeCount > 0 ? (
          <Loader2 size={15} className="animate-spin text-[var(--shell-accent)]" />
        ) : (
          <ArrowDownToLine size={15} />
        )}
        {activeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--shell-accent)] px-1 text-[11px] font-bold text-[var(--shell-bg)] tabular-nums">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div className="transfer-popover fixed bottom-16 left-3 z-50 w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-canvas-surface md:left-[244px]">
          <div className="flex items-center justify-between border-b border-canvas-border px-3 py-2">
            <span className="text-[12px] font-semibold text-canvas-text">
              Transfers ({transfers.length})
            </span>
            <div className="flex items-center gap-3">
              {activeCount > 0 && (
                <button
                  type="button"
                  onClick={stopAll}
                  title="Stop all transfers, including bulk downloads and syncs"
                  className="inline-flex items-center gap-1 text-[11px] text-canvas-muted hover:text-[var(--status-urgent-text)]"
                >
                  <Square size={10} /> Stop all
                </button>
              )}
              {transfers.some((t) => t.status !== "active") && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  className="inline-flex items-center gap-1 text-[11px] text-canvas-muted hover:text-canvas-text"
                >
                  <Trash2 size={11} /> Clear done
                </button>
              )}
            </div>
          </div>
          <div className="max-h-72 divide-y divide-canvas-border overflow-y-auto">
            {transfers.map((t) => {
              const pct =
                t.total && t.total > 0
                  ? Math.min(100, Math.round((t.bytes / t.total) * 100))
                  : null;
              return (
                <div key={t.id} className="px-3 py-2.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-canvas-text" title={t.name}>
                      {t.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {t.status === "active" && (
                        <>
                          <Loader2 size={12} className="animate-spin text-[var(--accent-text)]" />
                          <button
                            type="button"
                            title="Stop"
                            aria-label={`Stop ${t.name}`}
                            onClick={() => stopTransfer(t.id)}
                            className="linear-icon-btn h-5 w-5 hover:text-[var(--status-urgent-text)]"
                          >
                            <Square size={10} />
                          </button>
                        </>
                      )}
                      {t.status === "done" && (
                        <CheckCircle2 size={12} className="text-[var(--status-success)]" />
                      )}
                      {t.status === "error" && (
                        <CircleAlert size={12} className="text-[var(--status-urgent)]" />
                      )}
                      {t.destPath && t.status !== "active" && t.status !== "stopped" && (
                        <button
                          type="button"
                          title="Show in folder"
                          aria-label={`Show ${t.name} in folder`}
                          onClick={() => canvasApi.revealInFolder(t.destPath!).catch(() => {})}
                          className="linear-icon-btn h-5 w-5"
                        >
                          <FolderOpen size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  {t.status === "active" && (
                    <div className="mt-1.5">
                      <div className="h-1 w-full overflow-hidden rounded-full bg-canvas-surface-alt">
                        <div
                          className={`h-full bg-[var(--accent)] transition-all ${pct == null ? "animate-pulse" : ""}`}
                          style={{ width: pct != null ? `${pct}%` : "40%" }}
                        />
                      </div>
                      <div className="mt-0.5 flex justify-between text-[11px] text-canvas-muted tabular-nums">
                        <span>{formatBytes(t.bytes)}</span>
                        {t.total ? <span>{pct}%</span> : null}
                      </div>
                    </div>
                  )}
                  {t.status === "stopped" && (
                    <div className="mt-0.5 text-[11px] text-canvas-muted">Stopped</div>
                  )}
                  {t.status === "skipped" && (
                    <div className="mt-0.5 text-[11px] text-canvas-muted">
                      Already up to date (skipped)
                    </div>
                  )}
                  {t.status === "error" && t.error && (
                    <div className="mt-0.5 truncate text-[11px] text-[var(--status-urgent-text)]" title={t.error}>
                      {t.error}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
