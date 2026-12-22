import { formatRelativeCompact } from "@/lib/format";
import type { CourseSyncLastRun } from "@/lib/localData";
import type { ActiveCourseSyncState } from "@/store/useAppStore";

export type CourseSyncStateKind =
  | "unlinked"
  | "scanning"
  | "syncing"
  | "stopping"
  | "offline"
  | "never"
  | "stopped"
  | "failed"
  | "synced";

export type CourseSyncTone = "neutral" | "active" | "success" | "progress" | "urgent";

export interface CourseSyncStatusView {
  kind: CourseSyncStateKind;
  tone: CourseSyncTone;
  /** Short button label. */
  label: string;
  /** One-line explanation for tooltips and the sync dialog. */
  detail: string;
}

function summarize(run: CourseSyncLastRun): string {
  const parts = [`${run.downloaded} downloaded`];
  if (run.skipped) parts.push(`${run.skipped} up to date`);
  if (run.filtered) parts.push(`${run.filtered} over size limit`);
  if (run.failed) parts.push(`${run.failed} failed`);
  return parts.join(", ");
}

/**
 * Single source of truth for the offline course-folder sync status shown on the
 * course header button and in the sync dialog.
 */
export function describeCourseSync(input: {
  folderPath: string | null | undefined;
  active?: ActiveCourseSyncState | null;
  lastRun?: CourseSyncLastRun | null;
  isOffline?: boolean;
}): CourseSyncStatusView {
  const { folderPath, active, lastRun, isOffline } = input;

  if (active) {
    if (active.stopping) {
      return {
        kind: "stopping",
        tone: "progress",
        label: "Stopping…",
        detail: "Stopping the current file",
      };
    }
    if (active.total <= 0) {
      return {
        kind: "scanning",
        tone: "active",
        label: "Scanning…",
        detail: "Scanning enabled course sections for files",
      };
    }
    const current = Math.min(active.done + 1, active.total);
    return {
      kind: "syncing",
      tone: "active",
      label: `Syncing ${current}/${active.total}`,
      detail: active.status,
    };
  }

  if (!folderPath) {
    return {
      kind: "unlinked",
      tone: "neutral",
      label: "Offline sync",
      detail: "Choose a folder to keep this course's files on your computer",
    };
  }

  if (isOffline) {
    return {
      kind: "offline",
      tone: "progress",
      label: "Offline",
      detail: "Can't sync while offline. Files already synced stay in your folder.",
    };
  }

  if (!lastRun) {
    return {
      kind: "never",
      tone: "neutral",
      label: "Not synced",
      detail: "Folder linked. Run Sync now to download this course's files.",
    };
  }

  const when = formatRelativeCompact(lastRun.finishedAt);

  if (lastRun.error) {
    return {
      kind: "failed",
      tone: "urgent",
      label: "Sync failed",
      detail: `Sync failed ${when}: ${lastRun.error}`,
    };
  }

  if (lastRun.cancelled) {
    return {
      kind: "stopped",
      tone: "progress",
      label: `Stopped ${lastRun.processed}/${lastRun.total}`,
      detail: `Stopped ${when} (${summarize(lastRun)}). Resume picks up where it left off.`,
    };
  }

  if (lastRun.failed > 0) {
    return {
      kind: "failed",
      tone: "urgent",
      label: `${lastRun.failed} failed`,
      detail: `Synced ${when} with errors (${summarize(lastRun)})`,
    };
  }

  return {
    kind: "synced",
    tone: "success",
    label: `Synced ${when}`,
    detail: `Synced ${when} (${summarize(lastRun)})`,
  };
}
