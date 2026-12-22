import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { getFileDisplayMeta } from "@/lib/format";
import { recordRecentHistory } from "@/lib/localData";
import type {
  AccountRecord,
  CanvasFile,
  NotificationItem,
  SyncStatusEvent,
} from "@/types/canvas";

export type ThemeMode = "light" | "dark" | "system";

export interface TransferItem {
  id: string;
  kind: "download" | "upload";
  name: string;
  destPath?: string;
  bytes: number;
  total?: number | null;
  status: "active" | "done" | "skipped" | "error" | "stopped";
  error?: string;
  updatedAt: number;
}

/** Error text the backend returns for a transfer stopped by the user. */
export const TRANSFER_STOPPED = "Transfer stopped";

export function isTransferStopped(e: unknown): boolean {
  return (e instanceof Error ? e.message : String(e)).includes(TRANSFER_STOPPED);
}

/** For bulk download loops: returns a check that turns true once "Stop all" is pressed. */
export function watchStopAll(): () => boolean {
  const start = useAppStore.getState().transferStopEpoch;
  return () => useAppStore.getState().transferStopEpoch !== start;
}

export type LiveSyncItemState = "queued" | "downloading" | "error";

export interface ActiveCourseSyncState {
  status: string;
  done: number;
  total: number;
  /** Stop was requested; the run ends after the current file. */
  stopping?: boolean;
}

export interface PreviewWebPage {
  url: string;
  title: string;
  courseBaseUrl: string;
  courseId: number;
}

export interface PrivacySettings {
  enabled: boolean;
  hideName: boolean;
  blurGrades: boolean;
  blurCourses: boolean;
}

const DEFAULT_PRIVACY: PrivacySettings = {
  enabled: false,
  hideName: true,
  blurGrades: true,
  blurCourses: false,
};

function loadInitialPrivacy(): PrivacySettings {
  if (typeof window === "undefined") return DEFAULT_PRIVACY;
  try {
    const raw = window.localStorage.getItem("canvas-desktop-privacy");
    if (!raw) return DEFAULT_PRIVACY;
    const parsed = JSON.parse(raw) as Partial<PrivacySettings>;
    return {
      enabled: Boolean(parsed.enabled),
      hideName: parsed.hideName !== undefined ? Boolean(parsed.hideName) : true,
      blurGrades:
        parsed.blurGrades !== undefined ? Boolean(parsed.blurGrades) : true,
      blurCourses: Boolean(parsed.blurCourses),
    };
  } catch {
    return DEFAULT_PRIVACY;
  }
}

function savePrivacy(next: PrivacySettings) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem("canvas-desktop-privacy", JSON.stringify(next));
  } catch {
    // ignore
  }
}

interface AppStoreState {
  activeAccount: AccountRecord | null;
  accounts: AccountRecord[];
  authChecked: boolean;
  theme: ThemeMode;
  commandPaletteOpen: boolean;
  coursesDrawerOpen: boolean;
  unreadNotifications: number;
  unreadInbox: number;
  syncStatus: SyncStatusEvent;
  toastQueue: NotificationItem[];
  oauthStatus: string | null;
  oauthError: string | null;
  previewFile: CanvasFile | null;
  previewPlaylist: CanvasFile[];
  previewWebPage: PreviewWebPage | null;
  previewWebPageHistory: PreviewWebPage[];
  previewWebPageHistoryIndex: number;
  returnToWebPage: PreviewWebPage | null;
  transfers: TransferItem[];
  /** Bumped by "Stop all"; bulk download loops stop when it changes. */
  transferStopEpoch: number;
  isOffline: boolean;
  liveSyncStates: Record<string, LiveSyncItemState>;
  activeSyncCourses: Record<number, ActiveCourseSyncState | undefined>;
  syncManifestVersion: number;
  /** Bumped whenever an annotated PDF is saved or discarded. */
  annotationsVersion: number;
  privacy: PrivacySettings;

  setActiveAccount: (acc: AccountRecord | null) => void;
  setAccounts: (accs: AccountRecord[]) => void;
  setAuthChecked: (v: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setCoursesDrawerOpen: (open: boolean) => void;
  setUnreadNotifications: (count: number) => void;
  setUnreadInbox: (count: number) => void;
  setSyncStatus: (status: SyncStatusEvent) => void;
  pushToasts: (items: NotificationItem[]) => void;
  dismissToast: (id: string) => void;
  setOAuthStatus: (status: string | null) => void;
  setOAuthError: (error: string | null) => void;
  setPreviewFile: (
    file: CanvasFile | null,
    playlist?: CanvasFile[],
    opts?: { fromWebPage?: boolean; skipHistory?: boolean }
  ) => void;
  openWebPage: (page: PreviewWebPage, opts?: { skipHistory?: boolean }) => void;
  navigateWebPageHistory: (delta: -1 | 1) => void;
  closeWebPage: () => void;
  returnFromPreviewToWebPage: () => void;
  upsertTransfer: (item: Partial<TransferItem> & { id: string }) => void;
  stopTransfer: (id: string) => void;
  stopAllTransfers: () => void;
  clearCompletedTransfers: () => void;
  setIsOffline: (offline: boolean) => void;
  setLiveSyncStates: (entries: Record<string, LiveSyncItemState>) => void;
  patchLiveSyncState: (key: string, state: LiveSyncItemState | null) => void;
  clearLiveSyncStatesForCourse: (courseId: number) => void;
  setActiveSyncCourse: (
    courseId: number,
    state: ActiveCourseSyncState | null
  ) => void;
  bumpSyncManifestVersion: () => void;
  bumpAnnotationsVersion: () => void;
  setPrivacy: (patch: Partial<PrivacySettings>) => void;
  togglePrivacyMode: () => void;
}

const savedTheme =
  (typeof window !== "undefined"
    ? (localStorage.getItem("canvas-desktop-theme") as ThemeMode | null)
    : null) ?? "system";

export const useAppStore = create<AppStoreState>((set, get) => ({
  activeAccount: null,
  accounts: [],
  authChecked: false,
  theme: savedTheme,
  commandPaletteOpen: false,
  coursesDrawerOpen: false,
  unreadNotifications: 0,
  unreadInbox: 0,
  syncStatus: { syncing: false, last_sync_at: null, error: null },
  toastQueue: [],
  oauthStatus: null,
  oauthError: null,
  previewFile: null,
  previewPlaylist: [],
  previewWebPage: null,
  previewWebPageHistory: [],
  previewWebPageHistoryIndex: -1,
  returnToWebPage: null,
  transfers: [],
  transferStopEpoch: 0,
  isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
  liveSyncStates: {},
  activeSyncCourses: {},
  syncManifestVersion: 0,
  annotationsVersion: 0,
  privacy: loadInitialPrivacy(),

  setActiveAccount: (activeAccount) =>
    set({
      activeAccount,
      previewFile: null,
      previewPlaylist: [],
      previewWebPage: null,
      previewWebPageHistory: [],
      previewWebPageHistoryIndex: -1,
      returnToWebPage: null,
    }),
  setAccounts: (accounts) => set({ accounts }),
  setAuthChecked: (authChecked) => set({ authChecked }),
  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      localStorage.setItem("canvas-desktop-theme", theme);
    }
    set({ theme });
  },
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setCoursesDrawerOpen: (coursesDrawerOpen) => set({ coursesDrawerOpen }),
  setUnreadNotifications: (unreadNotifications) => set({ unreadNotifications }),
  setUnreadInbox: (unreadInbox) => set({ unreadInbox }),
  setSyncStatus: (syncStatus) => set({ syncStatus }),
  pushToasts: (items) =>
    set((state) => ({
      toastQueue: [...items, ...state.toastQueue].slice(0, 4),
    })),
  dismissToast: (id) =>
    set((state) => ({
      toastQueue: state.toastQueue.filter((t) => t.id !== id),
    })),
  setOAuthStatus: (oauthStatus) => set({ oauthStatus }),
  setOAuthError: (oauthError) => set({ oauthError }),
  setPreviewFile: (previewFile, playlist, opts) =>
    set((state) => {
      if (previewFile && !opts?.skipHistory) {
        const { primaryName, secondaryLabel } = getFileDisplayMeta(previewFile);
        const subtitle = previewFile.is_external
          ? secondaryLabel
            ? `${secondaryLabel} · Course Website File`
            : "Course Website File"
          : "Course File";
        recordRecentHistory(state.activeAccount?.id, {
          id: `file:${previewFile.url || previewFile.id}`,
          kind: "file",
          title: primaryName,
          subtitle,
          file: {
            id: previewFile.id,
            display_name: previewFile.display_name,
            filename: previewFile.filename || primaryName,
            content_type: previewFile["content-type"] ?? previewFile.content_type,
            url: previewFile.url,
            size: previewFile.size,
            is_external: previewFile.is_external,
          },
        });
      }
      return {
        previewFile,
        previewPlaylist:
          previewFile === null
            ? []
            : playlist !== undefined
              ? playlist
              : state.previewPlaylist,
        previewWebPage: previewFile ? null : state.previewWebPage,
        returnToWebPage: previewFile
          ? opts?.fromWebPage
            ? state.previewWebPage ?? state.returnToWebPage
            : null
          : null,
      };
    }),
  openWebPage: (page, opts) =>
    set((state) => {
      if (!opts?.skipHistory) {
        recordRecentHistory(state.activeAccount?.id, {
          id: `webpage:${page.url}`,
          kind: "webpage",
          title: page.title || "Course Subpage",
          subtitle: "Course Website Subpage",
          courseId: page.courseId,
          webPage: page,
        });
      }
      const current = state.previewWebPage;
      if (current && current.url === page.url) {
        return { previewFile: null, returnToWebPage: null };
      }
      const truncated =
        state.previewWebPageHistoryIndex >= 0
          ? state.previewWebPageHistory.slice(0, state.previewWebPageHistoryIndex + 1)
          : [];
      const nextHistory = [...truncated, page].slice(-30);
      return {
        previewFile: null,
        previewPlaylist: [],
        returnToWebPage: null,
        previewWebPage: page,
        previewWebPageHistory: nextHistory,
        previewWebPageHistoryIndex: nextHistory.length - 1,
      };
    }),
  navigateWebPageHistory: (delta) =>
    set((state) => {
      const nextIdx = state.previewWebPageHistoryIndex + delta;
      if (nextIdx < 0 || nextIdx >= state.previewWebPageHistory.length) {
        return {};
      }
      return {
        previewWebPageHistoryIndex: nextIdx,
        previewWebPage: state.previewWebPageHistory[nextIdx],
        previewFile: null,
        returnToWebPage: null,
      };
    }),
  closeWebPage: () =>
    set({
      previewWebPage: null,
      previewWebPageHistory: [],
      previewWebPageHistoryIndex: -1,
      returnToWebPage: null,
    }),
  returnFromPreviewToWebPage: () =>
    set((state) => {
      if (!state.returnToWebPage) return {};
      return {
        previewFile: null,
        previewPlaylist: [],
        previewWebPage: state.returnToWebPage,
        returnToWebPage: null,
      };
    }),
  upsertTransfer: (patch) =>
    set((state) => {
      const idx = state.transfers.findIndex((t) => t.id === patch.id);
      const now = Date.now();
      if (idx === -1) {
        const created: TransferItem = {
          id: patch.id,
          kind: patch.kind ?? "download",
          name: patch.name ?? "File",
          destPath: patch.destPath,
          bytes: patch.bytes ?? 0,
          total: patch.total ?? null,
          status: patch.status ?? "active",
          error: patch.error,
          updatedAt: now,
        };
        return { transfers: [created, ...state.transfers].slice(0, 40) };
      }
      const next = state.transfers.slice();
      const current = next[idx];
      // A stopped transfer stays stopped: late progress events and the caller's
      // "failed" update must not revive it (finishing just before the stop may).
      const stoppedNow =
        patch.status === "error" && patch.error?.includes(TRANSFER_STOPPED);
      if ((current.status === "stopped" && patch.status !== "done") || stoppedNow) {
        next[idx] = { ...current, status: "stopped", error: undefined, updatedAt: now };
        return { transfers: next };
      }
      next[idx] = { ...current, ...patch, updatedAt: now };
      return { transfers: next };
    }),
  stopTransfer: (id) => {
    invoke("cancel_transfer", { id }).catch(() => {});
    get().upsertTransfer({ id, status: "stopped" });
  },
  stopAllTransfers: () => {
    set((state) => ({ transferStopEpoch: state.transferStopEpoch + 1 }));
    for (const t of get().transfers) {
      if (t.status === "active") get().stopTransfer(t.id);
    }
  },
  clearCompletedTransfers: () =>
    set((state) => ({
      transfers: state.transfers.filter((t) => t.status === "active"),
    })),
  setIsOffline: (isOffline) => set({ isOffline }),
  setLiveSyncStates: (entries) =>
    set((state) => ({
      liveSyncStates: { ...state.liveSyncStates, ...entries },
    })),
  patchLiveSyncState: (key, nextState) =>
    set((state) => {
      const next = { ...state.liveSyncStates };
      if (nextState === null) delete next[key];
      else next[key] = nextState;
      return { liveSyncStates: next };
    }),
  clearLiveSyncStatesForCourse: (courseId) =>
    set((state) => {
      const prefix = `${courseId}:`;
      const next: Record<string, LiveSyncItemState> = {};
      for (const [k, v] of Object.entries(state.liveSyncStates)) {
        if (!k.startsWith(prefix)) next[k] = v;
      }
      return { liveSyncStates: next };
    }),
  setActiveSyncCourse: (courseId, nextState) =>
    set((state) => {
      const next = { ...state.activeSyncCourses };
      if (nextState === null) delete next[courseId];
      else next[courseId] = nextState;
      return { activeSyncCourses: next };
    }),
  bumpSyncManifestVersion: () =>
    set((state) => ({ syncManifestVersion: state.syncManifestVersion + 1 })),
  bumpAnnotationsVersion: () =>
    set((state) => ({ annotationsVersion: state.annotationsVersion + 1 })),
  setPrivacy: (patch) =>
    set((state) => {
      const next = { ...state.privacy, ...patch };
      savePrivacy(next);
      return { privacy: next };
    }),
  togglePrivacyMode: () =>
    set((state) => {
      const next = { ...state.privacy, enabled: !state.privacy.enabled };
      savePrivacy(next);
      return { privacy: next };
    }),
}));

export function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const prefersDark =
    window.matchMedia &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  root.classList.toggle("dark", isDark);
}

// Keep privacy preferences synchronized across secondary windows
if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key === "canvas-desktop-privacy") {
      useAppStore.setState({ privacy: loadInitialPrivacy() });
    }
  });
}
