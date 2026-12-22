import React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Loader2,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";

export type OneDriveSyncStatus =
  | "downloading"
  | "queued"
  | "synced"
  | "missing"
  | "error"
  | "unsynced";

/**
 * Compact OneDrive-style sync state indicator for file/quiz/page rows.
 */
export const SyncStatusBadge: React.FC<{
  status: OneDriveSyncStatus;
  localPath?: string;
  showUnsynced?: boolean;
}> = ({ status, localPath, showUnsynced = false }) => {
  if (status === "downloading") {
    return (
      <span
        title="Downloading to sync folder…"
        className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--accent-tint)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]"
      >
        <Loader2 size={11} className="animate-spin" />
        <span className="hidden sm:inline">Downloading</span>
      </span>
    );
  }

  if (status === "queued") {
    return (
      <span
        title="In sync queue"
        className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--bg-badge)] px-1.5 py-0.5 text-[11px] font-medium text-canvas-secondary"
      >
        <Clock size={11} />
        <span className="hidden sm:inline">Queued</span>
      </span>
    );
  }

  if (status === "synced") {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (localPath) canvasApi.revealInFolder(localPath);
        }}
        title={
          localPath
            ? `Synced locally: ${localPath} (click to reveal in folder)`
            : "Synced locally"
        }
        className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-success-text)] hover:opacity-90"
      >
        <CheckCircle2 size={11} />
        <span className="hidden sm:inline">Synced</span>
      </button>
    );
  }

  if (status === "missing") {
    return (
      <span
        title="Synced file was moved or deleted from disk"
        className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--status-progress-border)] bg-[var(--status-progress-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-progress-text)]"
      >
        <AlertTriangle size={11} />
        <span className="hidden sm:inline">Missing</span>
      </span>
    );
  }

  if (status === "error") {
    return (
      <span
        title="Sync failed for this item"
        className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-urgent-text)]"
      >
        <AlertCircle size={11} />
        <span className="hidden sm:inline">Failed</span>
      </span>
    );
  }

  if (!showUnsynced) return null;

  return (
    <span
      title="Cloud only — not synced locally"
      className="inline-flex shrink-0 items-center text-canvas-muted/65"
    >
      <Cloud size={13} />
    </span>
  );
};
