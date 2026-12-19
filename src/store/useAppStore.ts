import { create } from "zustand";
import type { AccountRecord, NotificationItem, SyncStatusEvent } from "@/types/canvas";

export type ThemeMode = "light" | "dark" | "system";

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
}

const savedTheme = (typeof window !== "undefined"
  ? (localStorage.getItem("canvas-desktop-theme") as ThemeMode | null)
  : null) ?? "system";

export const useAppStore = create<AppStoreState>((set) => ({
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

  setActiveAccount: (activeAccount) => set({ activeAccount }),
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
}));

export function applyThemeToDocument(theme: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const prefersDark =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  root.classList.toggle("dark", isDark);
}
