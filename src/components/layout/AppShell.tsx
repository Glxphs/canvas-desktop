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
    `relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-2.5 text-[10px] font-medium transition ${
      isActive
        ? "bg-white text-canvas-primary shadow-xs"
        : "text-gray-300 hover:bg-canvas-sidebar-hover hover:text-white"
    }`;

  const customColors = colorsData?.custom_colors ?? {};

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas-bg text-canvas-text">
      {/* Left Navigation Rail */}
      <aside className="z-30 flex w-[74px] shrink-0 flex-col items-center justify-between bg-canvas-sidebar px-1.5 py-3 text-white">
        <div className="flex w-full flex-col items-center gap-1.5">
          {/* App Brand Mark */}
          <button
            onClick={() => navigate("/")}
            title="Canvas Desktop"
            className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-canvas-primary font-bold text-white shadow-sm transition hover:bg-canvas-primary-hover"
          >
            C
          </button>

          <NavLink to="/" end className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <LayoutDashboard size={20} />
            <span>Home</span>
          </NavLink>

          <button
            onClick={() => setCoursesDrawerOpen(!coursesDrawerOpen)}
            className={`relative flex w-full flex-col items-center justify-center gap-0.5 rounded-lg py-2.5 text-[10px] font-medium transition ${
              coursesDrawerOpen
                ? "bg-white text-canvas-primary shadow-xs"
                : "text-gray-300 hover:bg-canvas-sidebar-hover hover:text-white"
            }`}
          >
            <BookOpen size={20} />
            <span>Courses</span>
          </button>

          <NavLink to="/calendar" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Calendar size={20} />
            <span>Calendar</span>
          </NavLink>

          <NavLink to="/inbox" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Inbox size={20} />
            <span>Inbox</span>
            {unreadInbox > 0 && (
              <span className="absolute right-2 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-canvas-primary px-1 text-[9px] font-bold text-white">
                {unreadInbox > 99 ? "99+" : unreadInbox}
              </span>
            )}
          </NavLink>

          <NavLink
            to="/notifications"
            className={navBtn}
            onClick={() => setCoursesDrawerOpen(false)}
          >
            <Bell size={20} />
            <span>Alerts</span>
            {unreadNotifications > 0 && (
              <span className="absolute right-2 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-gray-950">
                {unreadNotifications > 99 ? "99+" : unreadNotifications}
              </span>
            )}
          </NavLink>
        </div>

        <div className="flex w-full flex-col items-center gap-1.5">
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title="Toggle theme"
            className="flex w-full flex-col items-center justify-center rounded-lg py-2 text-gray-300 hover:bg-canvas-sidebar-hover hover:text-white"
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <NavLink to="/settings" className={navBtn} onClick={() => setCoursesDrawerOpen(false)}>
            <Settings size={20} />
            <span>Settings</span>
          </NavLink>

          {activeAccount && (
            <button
              onClick={() => navigate("/settings")}
              title={`${activeAccount.user_name} (${activeAccount.base_url})`}
              className="mt-1 flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border-2 border-gray-500 bg-gray-600 text-xs font-semibold text-white"
            >
              {activeAccount.avatar_url ? (
                <img
                  src={activeAccount.avatar_url}
                  alt={activeAccount.user_name}
                  className="h-full w-full object-cover"
                />
              ) : (
                activeAccount.user_name.slice(0, 2).toUpperCase()
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Courses Slide-over Drawer */}
      {coursesDrawerOpen && (
        <>
          <div
            className="fixed inset-0 z-20 bg-black/25"
            onClick={() => setCoursesDrawerOpen(false)}
          />
          <div className="fixed bottom-0 left-[74px] top-0 z-20 flex w-72 flex-col border-r border-canvas-border bg-canvas-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-canvas-border px-4 py-3.5">
              <h2 className="text-base font-semibold">Courses</h2>
              <button
                onClick={() => setCoursesDrawerOpen(false)}
                className="rounded p-1 text-canvas-muted hover:bg-canvas-surface-alt"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {courses.map((c) => {
                const color =
                  customColors[`course_${c.id}`] ?? fallbackCourseColor(c.id);
                return (
                  <button
                    key={c.id}
                    onClick={() => {
                      navigate(`/courses/${c.id}`);
                      setCoursesDrawerOpen(false);
                    }}
                    className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-canvas-surface-alt"
                  >
                    <span
                      className="mt-1 h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-canvas-text">
                        {c.name}
                      </div>
                      <div className="truncate text-xs text-canvas-muted">
                        {c.course_code}
                        {c.term?.name ? ` • ${c.term.name}` : ""}
                      </div>
                    </div>
                  </button>
                );
              })}
              {courses.length === 0 && (
                <p className="px-3 py-6 text-center text-sm text-canvas-muted">
                  No active courses found.
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-canvas-border bg-canvas-surface px-4">
          <button
            onClick={() => setCommandPaletteOpen(true)}
            className="flex w-72 items-center gap-2 rounded-lg border border-canvas-border bg-canvas-surface-alt px-3 py-1.5 text-xs text-canvas-muted transition hover:border-canvas-primary/50"
          >
            <Search size={14} />
            <span className="flex-1 text-left">Search courses or jump...</span>
            <kbd className="rounded border border-canvas-border bg-canvas-surface px-1.5 py-0.5 text-[10px]">
              Ctrl+K
            </kbd>
          </button>

          <div className="flex items-center gap-3 text-xs text-canvas-muted">
            {activeAccount && (
              <span className="hidden truncate sm:inline">
                {activeAccount.base_url.replace(/^https?:\/\//, "")}
              </span>
            )}
            <button
              onClick={handleManualSync}
              disabled={syncStatus.syncing}
              className="flex items-center gap-1.5 rounded-md border border-canvas-border px-2.5 py-1 hover:bg-canvas-surface-alt disabled:opacity-60"
              title={
                syncStatus.error
                  ? `Sync error: ${syncStatus.error}`
                  : syncStatus.last_sync_at
                    ? `Last synced ${formatRelative(syncStatus.last_sync_at)}`
                    : "Check for new grades & announcements"
              }
            >
              <RefreshCw
                size={13}
                className={syncStatus.syncing ? "animate-spin text-canvas-primary" : ""}
              />
              <span>
                {syncStatus.syncing
                  ? "Syncing..."
                  : syncStatus.last_sync_at
                    ? formatRelative(syncStatus.last_sync_at)
                    : "Sync now"}
              </span>
            </button>
          </div>
        </header>

        {/* Scrollable Route Outlet */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      {/* In-app Toast Stack */}
      {toastQueue.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
          {toastQueue.map((t) => (
            <div
              key={t.id}
              onClick={() => {
                dismissToast(t.id);
                if (t.deep_link) navigate(t.deep_link);
              }}
              className="cursor-pointer rounded-xl border border-canvas-border bg-canvas-surface p-3.5 shadow-lg transition hover:border-canvas-primary"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-canvas-primary">
                    {t.title}
                  </div>
                  <div className="mt-0.5 text-xs text-canvas-text">{t.body}</div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    dismissToast(t.id);
                  }}
                  className="text-canvas-muted hover:text-canvas-text"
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
