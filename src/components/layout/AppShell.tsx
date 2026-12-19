import React, { useEffect } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookOpen,
  Calendar,
  Inbox,
  LayoutDashboard,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { canvasApi, notifApi } from "@/lib/canvasApi";
import { fallbackCourseColor, formatRelative } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import { CommandPalette } from "./CommandPalette";

export const AppShell: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeAccount = useAppStore((s) => s.activeAccount);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const coursesDrawerOpen = useAppStore((s) => s.coursesDrawerOpen);
  const setCoursesDrawerOpen = useAppStore((s) => s.setCoursesDrawerOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const unreadNotifications = useAppStore((s) => s.unreadNotifications);
  const setUnreadNotifications = useAppStore((s) => s.setUnreadNotifications);
  const unreadInbox = useAppStore((s) => s.unreadInbox);
  const setUnreadInbox = useAppStore((s) => s.setUnreadInbox);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const toastQueue = useAppStore((s) => s.toastQueue);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const { data: courses = [] } = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

  const { data: colorsData } = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => notifApi.list(100),
    refetchInterval: 60_000,
  });

  const { data: inboxUnread } = useQuery({
    queryKey: ["inbox-unread-count"],
    queryFn: () => canvasApi.getUnreadCount(),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    setUnreadNotifications(notifications.filter((n) => !n.read).length);
  }, [notifications, setUnreadNotifications]);

  useEffect(() => {
    const n = parseInt(inboxUnread?.unread_count ?? "0", 10);
    setUnreadInbox(Number.isFinite(n) ? n : 0);
  }, [inboxUnread, setUnreadInbox]);

  const handleManualSync = async () => {
    try {
      await notifApi.pollNow();
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["todo"] });
    } catch {
      // handled by syncStatus event
    }
  };

  const navBtn = ({ isActive }: { isActive: boolean }) =>
    `relative flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[10px] font-medium transition ${
      isActive
        ? "bg-white text-canvas-primary shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
        : "text-slate-300 hover:bg-canvas-sidebar-hover hover:text-white"
    }`;

  const customColors = colorsData?.custom_colors ?? {};

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas-bg text-canvas-text">
      <aside className="z-30 flex w-[82px] shrink-0 flex-col items-center justify-between bg-canvas-sidebar px-2 py-4 text-white">
        <div className="flex w-full flex-col items-center gap-1.5">
          <button
            onClick={() => navigate("/")}
            title="Canvas Desktop home"
            aria-label="Canvas Desktop home"
            className="mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] bg-canvas-primary text-sm font-bold tracking-tight text-white shadow-[0_5px_14px_rgb(194_65_63/0.28)] transition hover:bg-canvas-primary-hover"
          >
            CD
          </button>

          <NavLink to="/" end className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <LayoutDashboard size={19} strokeWidth={1.8} />
            <span>Home</span>
          </NavLink>

          <button
            onClick={() => setCoursesDrawerOpen(!coursesDrawerOpen)}
            aria-pressed={coursesDrawerOpen}
            className={`relative flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[10px] font-medium transition ${
              coursesDrawerOpen
                ? "bg-white text-canvas-primary shadow-[0_1px_3px_rgb(0_0_0/0.18)]"
                : "text-slate-300 hover:bg-canvas-sidebar-hover hover:text-white"
            }`}
          >
            <BookOpen size={19} strokeWidth={1.8} />
            <span>Courses</span>
          </button>

          <NavLink to="/calendar" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Calendar size={19} strokeWidth={1.8} />
            <span>Calendar</span>
          </NavLink>

          <NavLink to="/inbox" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Inbox size={19} strokeWidth={1.8} />
            <span>Inbox</span>
            {unreadInbox > 0 && (
              <span className="absolute right-2 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-canvas-primary px-1 text-[9px] font-bold text-white">
                {unreadInbox > 99 ? "99+" : unreadInbox}
              </span>
            )}
          </NavLink>

          <NavLink to="/notifications" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Bell size={19} strokeWidth={1.8} />
            <span>Alerts</span>
            {unreadNotifications > 0 && <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-canvas-primary ring-2 ring-canvas-sidebar" />}
          </NavLink>
        </div>

        <div className="flex w-full flex-col items-center gap-1.5">
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            className="flex w-full flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-slate-300 transition hover:bg-canvas-sidebar-hover hover:text-white"
          >
            {theme === "dark" ? <Sun size={18} strokeWidth={1.8} /> : <Moon size={18} strokeWidth={1.8} />}
            <span className="text-[10px]">Theme</span>
          </button>

          <NavLink to="/settings" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Settings size={19} strokeWidth={1.8} />
            <span>Settings</span>
          </NavLink>

          {activeAccount && (
            <button
              onClick={() => navigate("/settings")}
              title={`${activeAccount.user_name} (${activeAccount.base_url})`}
              aria-label={`Open settings for ${activeAccount.user_name}`}
              className="mt-3 flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-white/25 bg-slate-600 text-[11px] font-semibold text-white transition hover:border-white/60"
            >
              {activeAccount.avatar_url ? (
                <img src={activeAccount.avatar_url} alt={activeAccount.user_name} className="h-full w-full object-cover" />
              ) : (
                activeAccount.user_name.slice(0, 2).toUpperCase()
              )}
            </button>
          )}
        </div>
      </aside>

      {coursesDrawerOpen && (
        <>
          <div className="fixed inset-0 z-20 bg-slate-950/20 backdrop-blur-[1px]" onClick={() => setCoursesDrawerOpen(false)} />
          <div className="fixed bottom-0 left-[82px] top-0 z-20 flex w-[320px] flex-col border-r border-canvas-border bg-canvas-surface shadow-[12px_0_32px_rgb(15_23_42/0.1)]">
            <div className="flex items-center justify-between border-b border-canvas-border px-5 py-5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-canvas-muted">Your workspace</p>
                <h2 className="mt-1 text-lg font-semibold tracking-tight">Courses</h2>
              </div>
              <button
                onClick={() => setCoursesDrawerOpen(false)}
                aria-label="Close courses drawer"
                className="rounded-lg p-2 text-canvas-muted transition hover:bg-canvas-surface-alt hover:text-canvas-text"
              >
                <X size={17} />
              </button>
            </div>
            <div className="overscroll-contain flex-1 overflow-y-auto p-3">
              {courses.map((c) => {
                const color = customColors[`course_${c.id}`] ?? fallbackCourseColor(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() => {
                      navigate(`/courses/${c.id}`);
                      setCoursesDrawerOpen(false);
                    }}
                    className="interactive-row flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left hover:bg-canvas-surface-alt"
                  >
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full ring-4 ring-canvas-surface-alt" style={{ backgroundColor: color }} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-canvas-text">{c.name}</div>
                      <div className="mt-1 truncate text-xs text-canvas-muted">
                        {c.course_code}
                        {c.term?.name ? ` · ${c.term.name}` : ""}
                      </div>
                    </div>
                  </button>
                );
              })}
              {courses.length === 0 && <p className="px-3 py-10 text-center text-sm text-canvas-muted">No active courses found.</p>}
            </div>
          </div>
        </>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-canvas-border bg-canvas-surface px-4 sm:px-6">
          <button
            onClick={() => setCommandPaletteOpen(true)}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-canvas-border bg-canvas-surface-alt px-3.5 py-2 text-xs text-canvas-muted transition hover:border-canvas-primary/45 hover:bg-canvas-surface sm:max-w-[360px]"
          >
            <Search size={15} strokeWidth={1.8} />
            <span className="flex-1 truncate text-left">Search courses or jump...</span>
            <kbd className="hidden rounded-md border border-canvas-border bg-canvas-surface px-1.5 py-0.5 text-[10px] font-medium sm:inline">Ctrl K</kbd>
          </button>

          <div className="ml-3 flex items-center gap-2 text-xs text-canvas-muted sm:gap-3">
            {activeAccount && (
              <div className="hidden max-w-[210px] items-center gap-2 truncate rounded-lg bg-canvas-surface-alt px-3 py-2 sm:flex">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                <span className="truncate">{activeAccount.base_url.replace(/^https?:\/\//, "")}</span>
              </div>
            )}
            <button
              onClick={handleManualSync}
              disabled={syncStatus.syncing}
              className="flex shrink-0 items-center gap-2 rounded-xl border border-canvas-border px-3 py-2 font-medium transition hover:bg-canvas-surface-alt disabled:opacity-60"
              title={
                syncStatus.error
                  ? `Sync error: ${syncStatus.error}`
                  : syncStatus.last_sync_at
                    ? `Last synced ${formatRelative(syncStatus.last_sync_at)}`
                    : "Check for new grades & announcements"
              }
            >
              <RefreshCw size={14} className={syncStatus.syncing ? "animate-spin text-canvas-primary" : ""} />
              <span className="hidden sm:inline">
                {syncStatus.syncing ? "Syncing" : syncStatus.last_sync_at ? formatRelative(syncStatus.last_sync_at) : "Sync"}
              </span>
            </button>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      {toastQueue.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex w-[min(21rem,calc(100vw-2rem))] flex-col gap-2">
          {toastQueue.map((t) => (
            <div
              key={t.id}
              onClick={() => {
                dismissToast(t.id);
                if (t.deep_link) navigate(t.deep_link);
              }}
              className="surface-elevated cursor-pointer rounded-xl border border-canvas-border bg-canvas-surface p-4 transition hover:border-canvas-primary/50"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-canvas-primary">{t.title}</div>
                  <div className="mt-1 text-xs leading-5 text-canvas-text">{t.body}</div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissToast(t.id);
                  }}
                  aria-label="Dismiss notification"
                  className="rounded-md p-1 text-canvas-muted transition hover:bg-canvas-surface-alt hover:text-canvas-text"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <CommandPalette />
    </div>
  );
};
