import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useBlocker,
  useLocation,
  useMatch,
  useNavigate,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CalendarDays,
  Check,
  ChevronsUpDown,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Inbox,
  Keyboard,
  LayoutDashboard,
  Moon,
  PanelLeftClose,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { CourseSidebar } from "./CourseSidebar";
import { CommandPalette } from "./CommandPalette";
import { ShellContext } from "./ShellContext";
import { TransferManager } from "./TransferManager";
import { AppDialog, ConfirmDialog, hasOpenModal } from "@/components/common/AppDialog";
import { getActivePendingWork, hasActivePendingWork } from "@/hooks/usePendingWork";
import { FilePreviewPanel } from "@/components/common/FilePreviewPanel";
import { WebPagePanel } from "@/components/common/WebPagePanel";
import {
  formatSidebarCourseLabel,
  InitialsAvatar,
} from "@/components/common/LinearGlyphs";
import { InlineFeedback } from "@/components/common/StateViews";
import {
  authApi,
  canvasApi,
  NOTIFICATIONS_LIMIT,
  NOTIFICATIONS_QUERY_KEY,
  notifApi,
} from "@/lib/canvasApi";
import {
  clearCourseSectionPath,
  isListDetailSection,
  resolveCourseSectionTarget,
} from "@/lib/workspaceMemory";
import {
  clampSidebarWidth,
  loadSidebarWidth,
  saveSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "@/lib/courseNavigation";
import {
  COURSE_PALETTE,
  fallbackCourseColor,
  formatRelativeCompact,
} from "@/lib/format";
import {
  loadCustomReminders,
  loadPinnedCourseIds,
  saveCustomReminders,
  savePinnedCourseIds,
} from "@/lib/localData";
import {
  hydrateQueryCacheFromStorage,
  persistQueryCacheToStorage,
} from "@/lib/offlineCache";
import {
  formatPrivateCourseName,
  formatPrivateUserName,
  isCourseHidden,
  isGradeHidden,
  isNameHidden,
} from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import type { CanvasCourse } from "@/types/canvas";

const COURSE_PANEL_KEY = "canvas-desktop-course-panel";

function loadCoursePanelOpen(): boolean {
  try {
    return window.localStorage.getItem(COURSE_PANEL_KEY) === "open";
  } catch {
    return false;
  }
}

function saveCoursePanelOpen(open: boolean) {
  try {
    window.localStorage.setItem(COURSE_PANEL_KEY, open ? "open" : "tabs");
  } catch {
    // ignore storage errors
  }
}

function matchesNarrow(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 1040px)").matches
  );
}

export const AppShell: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const courseId = Number(useMatch("/courses/:courseId/*")?.params.courseId);
  const hasCourseId = Number.isFinite(courseId) && courseId > 0;
  const hasCourseIdRef = useRef(hasCourseId);
  hasCourseIdRef.current = hasCourseId;
  const courseIdRef = useRef(courseId);
  courseIdRef.current = courseId;
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const activeAccount = useAppStore((s) => s.activeAccount);
  const accounts = useAppStore((s) => s.accounts);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const unreadNotifications = useAppStore((s) => s.unreadNotifications);
  const setUnreadNotifications = useAppStore((s) => s.setUnreadNotifications);
  const unreadInbox = useAppStore((s) => s.unreadInbox);
  const setUnreadInbox = useAppStore((s) => s.setUnreadInbox);
  const syncStatus = useAppStore((s) => s.syncStatus);
  const toastQueue = useAppStore((s) => s.toastQueue);
  const pushToasts = useAppStore((s) => s.pushToasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const isOffline = useAppStore((s) => s.isOffline);
  const setIsOffline = useAppStore((s) => s.setIsOffline);
  const privacy = useAppStore((s) => s.privacy);
  const setPrivacy = useAppStore((s) => s.setPrivacy);
  const theaterActive = useLectureSyncStore((s) => Boolean(s.theaterPath));

  const hideName = isNameHidden(privacy);
  const hideCourse = isCourseHidden(privacy);
  const hideGrade = isGradeHidden(privacy);

  // Resizable sidebar (210px–340px, persisted via single clamped width source)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSidebarWidth());
  const widthRef = useRef<number>(sidebarWidth);
  widthRef.current = sidebarWidth;
  const sbDragRef = useRef<{ pointerId: number; startX: number; startW: number } | null>(null);
  const courseScrollRef = useRef<HTMLDivElement>(null);
  const prefetchTimerRef = useRef<number | null>(null);

  const [privacyOpen, setPrivacyOpen] = useState(false);
  const privacyRef = useRef<HTMLDivElement>(null);
  const privacyBtnRef = useRef<HTMLButtonElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [primarySidebarCollapsed, setPrimarySidebarCollapsed] = useState(false);
  const [courseSidebarCollapsed, setCourseSidebarCollapsed] = useState(false);
  const lastCoursePathRef = useRef<Record<number, string>>({});

  // Course sections show as tabs by default; the side panel is a remembered opt-in
  // that still yields to tabs in half-screen windows.
  const sidebarManualRef = useRef(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => !loadCoursePanelOpen() || matchesNarrow()
  );
  const toggleCoursePanel = useCallback(() => {
    sidebarManualRef.current = true;
    setSidebarCollapsed((collapsed) => {
      saveCoursePanelOpen(collapsed);
      return !collapsed;
    });
  }, []);

  // Hydrate offline cache on account switch + persist periodically
  useEffect(() => {
    if (!activeAccount?.id) return;
    hydrateQueryCacheFromStorage(queryClient, activeAccount.id);
    const id = window.setInterval(() => {
      persistQueryCacheToStorage(queryClient, activeAccount.id);
    }, 15_000);
    return () => {
      persistQueryCacheToStorage(queryClient, activeAccount.id);
      window.clearInterval(id);
    };
  }, [activeAccount?.id, queryClient]);

  // Online / offline listeners
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [setIsOffline]);

  // Cancel any pending debounced hover prefetch on unmount
  useEffect(() => {
    return () => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
    };
  }, []);

  // Custom per-assignment reminders checker (every 45s)
  useEffect(() => {
    if (!activeAccount?.id) return;
    const checkReminders = () => {
      const reminders = loadCustomReminders(activeAccount.id);
      if (reminders.length === 0) return;
      const now = Date.now();
      let changed = false;
      const next = reminders.map((r) => {
        if (r.fired) return r;
        const t = new Date(r.remindAt).getTime();
        if (Number.isFinite(t) && t <= now) {
          changed = true;
          const body = `Due ${new Date(r.dueAt).toLocaleString()}`;
          notifApi.sendCustom(`Reminder: ${r.title}`, body).catch(() => {});
          pushToasts([
            {
              id: `rem-${r.id}`,
              account_id: activeAccount.id,
              category: "deadlines",
              course_id: r.courseId,
              title: `Reminder: ${r.title}`,
              body,
              deep_link: `/courses/${r.courseId}/assignments/${r.assignmentId}`,
              created_at: new Date().toISOString(),
              read: false,
            },
          ]);
          return { ...r, fired: true };
        }
        return r;
      });
      if (changed) saveCustomReminders(activeAccount.id, next);
    };
    checkReminders();
    const timer = window.setInterval(checkReminders, 45_000);
    return () => window.clearInterval(timer);
  }, [activeAccount?.id, pushToasts]);

  // Global G-chord keyboard navigation (suspended whenever a modal dialog owns keyboard)
  useEffect(() => {
    let waitingG = false;
    let gTimer: number | null = null;
    const reset = () => {
      waitingG = false;
      if (gTimer !== null) {
        window.clearTimeout(gTimer);
        gTimer = null;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "b") {
        if (!hasOpenModal()) {
          e.preventDefault();
          if (window.matchMedia("(max-width: 799px)").matches) {
            setMobileOpen((v) => !v);
          } else {
            setPrimarySidebarCollapsed((v) => !v);
          }
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (hasOpenModal()) {
        reset();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement | null)?.isContentEditable
      ) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        const searchEl = document.querySelector<HTMLInputElement>(
          '#workspace-main input[aria-label*="search" i], #workspace-main input[aria-label*="filter" i], #workspace-main input[placeholder*="search" i], #workspace-main input[placeholder*="filter" i]'
        );
        if (searchEl && searchEl.offsetParent !== null) {
          searchEl.focus();
          searchEl.select?.();
        } else {
          setCommandPaletteOpen(true);
        }
        return;
      }
      if (e.key === "[") {
        if (window.matchMedia("(max-width: 799px)").matches) {
          e.preventDefault();
          setMobileOpen((v) => !v);
        } else if (hasCourseIdRef.current) {
          e.preventDefault();
          toggleCoursePanel();
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (!waitingG) {
        if (key === "g") {
          waitingG = true;
          gTimer = window.setTimeout(reset, 900);
        }
        return;
      }
      reset();
      const routes: Record<string, string> = {
        d: "/",
        a: "/deadlines",
        c: "/calendar",
        i: "/inbox",
        n: "/notifications",
        s: "/settings",
      };
      if (routes[key]) {
        e.preventDefault();
        navigate(routes[key]);
        return;
      }
      if (hasCourseIdRef.current) {
        const cid = courseIdRef.current;
        const courseRoutes: Record<string, [string, string]> = {
          h: ["home", `/courses/${cid}`],
          m: ["modules", `/courses/${cid}/modules`],
          g: ["grades", `/courses/${cid}/grades`],
          f: ["files", `/courses/${cid}/files`],
          q: ["quizzes", `/courses/${cid}/quizzes`],
          p: ["pages", `/courses/${cid}/pages`],
          u: ["announcements", `/courses/${cid}/announcements`],
          w: ["website", `/courses/${cid}/website`],
        };
        const entry = courseRoutes[key];
        if (entry) {
          e.preventDefault();
          const [sec, fallbackTo] = entry;
          const curPath = pathnameRef.current;
          const target = resolveCourseSectionTarget(cid, sec, fallbackTo, curPath);
          if (isListDetailSection(sec) && target === fallbackTo && curPath !== fallbackTo) {
            clearCourseSectionPath(cid, sec);
          }
          navigate(target);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      reset();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navigate, setCommandPaletteOpen, toggleCoursePanel]);

  const {
    data: courses = [],
    isError,
    refetch: refetchCourses,
  } = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

  const { data: colorsData } = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const { data: notifications } = useQuery({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: () => notifApi.list(NOTIFICATIONS_LIMIT),
    refetchInterval: 60_000,
  });

  const { data: inboxUnread } = useQuery({
    queryKey: ["inbox-unread-count"],
    queryFn: () => canvasApi.getUnreadCount(),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    setUnreadNotifications(notifications?.filter((n) => !n.read).length ?? 0);
  }, [notifications, setUnreadNotifications]);

  useEffect(() => {
    const n = parseInt(inboxUnread?.unread_count ?? "0", 10);
    setUnreadInbox(Number.isFinite(n) ? n : 0);
  }, [inboxUnread, setUnreadInbox]);

  const { data: notifSettings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => notifApi.getSettings(),
    refetchInterval: 60_000,
  });

  // Local refresh flag: the backend skips its poll (and emits no sync:status)
  // while background monitoring is off, so the rail still needs feedback.
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const handleManualSync = useCallback(async () => {
    setManualRefreshing(true);
    try {
      await notifApi.pollNow().catch(() => {
        // surfaced through the sync:status event
      });
      await Promise.all(
        [
          "notifications",
          "courses",
          "todo",
          "missing-submissions",
          "planner",
          "upcoming-events",
          "inbox-unread-count",
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
      );
    } finally {
      setManualRefreshing(false);
    }
  }, [queryClient]);

  const [pendingSwitchAccountId, setPendingSwitchAccountId] = useState<string | null>(null);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    return (
      currentLocation.pathname !== nextLocation.pathname &&
      hasActivePendingWork()
    );
  });

  const executeSwitchAccount = async (id: string) => {
    setWsOpen(false);
    const list = await authApi.switchAccount(id);
    setAccounts(list);
    setActiveAccount(list.find((a) => a.is_active) ?? null);
    queryClient.clear();
    navigate("/", { replace: true });
  };

  const handleSwitchAccount = (id: string) => {
    if (id === activeAccount?.id) {
      setWsOpen(false);
      return;
    }
    if (hasActivePendingWork()) {
      setWsOpen(false);
      setPendingSwitchAccountId(id);
      return;
    }
    executeSwitchAccount(id);
  };

  // Pinned courses + inline customize modal
  const [pinnedIds, setPinnedIds] = useState<number[]>(() =>
    loadPinnedCourseIds(activeAccount?.id)
  );
  useEffect(() => {
    setPinnedIds(loadPinnedCourseIds(activeAccount?.id));
  }, [activeAccount?.id]);

  const togglePinCourse = (cid: number) => {
    setPinnedIds((prev) => {
      const next = prev.includes(cid)
        ? prev.filter((id) => id !== cid)
        : [cid, ...prev];
      savePinnedCourseIds(activeAccount?.id, next);
      window.dispatchEvent(new Event("canvas-desktop:pins-changed"));
      return next;
    });
  };

  const [editingCourse, setEditingCourse] = useState<CanvasCourse | null>(null);
  const [editNickname, setEditNickname] = useState("");
  const [editColor, setEditColor] = useState("#1f3fa8");
  const [savingCourse, setSavingCourse] = useState(false);
  const [saveCourseError, setSaveCourseError] = useState<string | null>(null);

  const openCourseCustomizer = (c: CanvasCourse) => {
    setSaveCourseError(null);
    setEditingCourse(c);
    setEditNickname(c.name);
    setEditColor(
      colorsData?.custom_colors?.["course_" + c.id] ?? fallbackCourseColor(c.id)
    );
  };

  const handleSaveCourseCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse || savingCourse) return;
    setSavingCourse(true);
    setSaveCourseError(null);
    try {
      const trimmed = editNickname.trim();
      if (trimmed && trimmed !== editingCourse.name) {
        await canvasApi.setCourseNickname(editingCourse.id, trimmed);
      }
      await canvasApi.setCourseColor(editingCourse.id, editColor);
      queryClient.invalidateQueries({ queryKey: ["courses"] });
      queryClient.invalidateQueries({ queryKey: ["colors"] });
      setEditingCourse(null);
    } catch (err) {
      setSaveCourseError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCourse(false);
    }
  };

  const sortedCourses = useMemo(() => {
    const pinSet = new Set(pinnedIds);
    return courses.slice().sort((a, b) => {
      const ap = pinSet.has(a.id) ? 0 : 1;
      const bp = pinSet.has(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (ap === 0) return pinnedIds.indexOf(a.id) - pinnedIds.indexOf(b.id);
      return 0;
    });
  }, [courses, pinnedIds]);
  const orderedCourseIds = useMemo(
    () => sortedCourses.map((c) => c.id),
    [sortedCourses]
  );

  const activeCourseMissingFromList =
    hasCourseId && !sortedCourses.some((c) => c.id === courseId);

  const fallbackCourseQ = useQuery({
    queryKey: ["course", courseId],
    queryFn: () => canvasApi.getCourse(courseId),
    enabled: activeCourseMissingFromList,
    staleTime: 5 * 60 * 1000,
  });

  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 1040px)");
    const onChange = (ev: MediaQueryListEvent) => {
      if (!sidebarManualRef.current) {
        setSidebarCollapsed(ev.matches || !loadCoursePanelOpen());
      }
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef<HTMLDivElement>(null);
  const wsBtnRef = useRef<HTMLButtonElement>(null);

  const [darkSystem, setDarkSystem] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const isDark = theme === "dark" || (theme === "system" && darkSystem);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDarkSystem(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Reset panels cleanly on account switch
  useEffect(() => {
    lastCoursePathRef.current = {};
    setEditingCourse(null);
    setWsOpen(false);
    setPrivacyOpen(false);
    setMobileOpen(false);
  }, [activeAccount?.id]);

  useEffect(() => {
    setMobileOpen(false);
    setWsOpen(false);
    setPrivacyOpen(false);
  }, [location.pathname, location.search]);

  // Remember last visited section per course and scroll active course into view in rail
  useEffect(() => {
    if (!hasCourseId) return;
    lastCoursePathRef.current[courseId] = location.pathname;
    const timer = window.setTimeout(() => {
      const container = courseScrollRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-course-id="${courseId}"]`
      );
      target?.scrollIntoView({ block: "nearest" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [courseId, hasCourseId, location.pathname]);

  // Escape & outside-pointer dismissal for ordinary non-modal popovers and drawer
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hasOpenModal()) return;
      if (wsOpen) {
        setWsOpen(false);
        wsBtnRef.current?.focus();
      } else if (privacyOpen) {
        setPrivacyOpen(false);
        privacyBtnRef.current?.focus();
      } else if (mobileOpen) {
        setMobileOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (wsRef.current && !wsRef.current.contains(e.target as Node)) {
        setWsOpen(false);
      }
      if (privacyRef.current && !privacyRef.current.contains(e.target as Node)) {
        setPrivacyOpen(false);
      }
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [mobileOpen, privacyOpen, wsOpen]);

  const togglePrimarySidebar = useCallback(() => {
    if (window.matchMedia("(max-width: 799px)").matches) {
      setMobileOpen((v) => !v);
    } else {
      setPrimarySidebarCollapsed((v) => !v);
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    if (window.matchMedia("(max-width: 799px)").matches) {
      setMobileOpen((v) => !v);
    } else {
      toggleCoursePanel();
    }
  }, [toggleCoursePanel]);

  const openMobileSidebar = useCallback(() => {
    if (window.matchMedia("(max-width: 799px)").matches) {
      setMobileOpen(true);
    } else {
      setPrimarySidebarCollapsed(false);
    }
  }, []);

  const toggleCourseSidebar = useCallback(() => {
    setCourseSidebarCollapsed((v) => !v);
  }, []);

  // Intent-based debounced hover/focus prefetch (cancels on leave/blur)
  const scheduleCoursePrefetch = (cid: number) => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
    }
    prefetchTimerRef.current = window.setTimeout(() => {
      queryClient.prefetchQuery({
        queryKey: ["course-tabs", cid],
        queryFn: () => canvasApi.getCourseTabs(cid),
        staleTime: 5 * 60 * 1000,
      });
    }, 180);
  };

  const cancelCoursePrefetch = () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (e.key === "ArrowLeft") next = sidebarWidth - 10;
    else if (e.key === "ArrowRight") next = sidebarWidth + 10;
    else if (e.key === "Home") next = SIDEBAR_MIN_WIDTH;
    else if (e.key === "End") next = SIDEBAR_MAX_WIDTH;
    else if (e.key === "Enter") next = SIDEBAR_DEFAULT_WIDTH;
    if (next !== null) {
      e.preventDefault();
      const clamped = saveSidebarWidth(next);
      setSidebarWidth(clamped);
    }
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    sbDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startW: widthRef.current,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = sbDragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const next = clampSidebarWidth(st.startW + (e.clientX - st.startX));
    setSidebarWidth(next);
  };

  const finishResizeDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = sbDragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    sbDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    saveSidebarWidth(widthRef.current);
  };

  const userName = formatPrivateUserName(privacy, activeAccount?.user_name ?? "Account");

  const isSyncing = syncStatus.syncing || manualRefreshing;
  const lastSyncText = syncStatus.last_sync_at
    ? `Synced ${formatRelativeCompact(syncStatus.last_sync_at)}`
    : "Not synced yet";
  const syncState: "offline" | "syncing" | "error" | "off" | "muted" | "ok" = isOffline
    ? "offline"
    : isSyncing
      ? "syncing"
      : syncStatus.error
        ? "error"
        : notifSettings && !notifSettings.enabled
          ? "off"
          : notifSettings?.paused
            ? "muted"
            : "ok";
  const syncLabel = {
    offline: `Offline · showing cached data`,
    syncing: "Syncing…",
    error: `Sync failed: ${syncStatus.error}`,
    off: `Background sync off · ${lastSyncText}`,
    muted: `Notifications paused · ${lastSyncText}`,
    ok: lastSyncText,
  }[syncState];

  const activeCourseObj = hasCourseId
    ? sortedCourses.find((c) => c.id === courseId) ??
      (fallbackCourseQ.data?.id === courseId ? fallbackCourseQ.data : undefined)
    : undefined;
  const activeCourseColor = hasCourseId
    ? colorsData?.custom_colors?.["course_" + courseId] ??
      fallbackCourseColor(courseId)
    : undefined;

  return (
    <ShellContext.Provider
      value={{
        sidebarCollapsed,
        primarySidebarCollapsed,
        courseSidebarCollapsed,
        mobileOpen,
        toggleSidebar,
        togglePrimarySidebar,
        toggleCourseSidebar,
        openMobileSidebar,
        syncStatus,
        handleManualSync,
        customizeActiveCourse: activeCourseObj
          ? () => openCourseCustomizer(activeCourseObj)
          : undefined,
      }}
    >
      <div
        className={[
          "linear-app",
          hasCourseId && sidebarCollapsed ? "sidebar-collapsed" : "",
          primarySidebarCollapsed ? "primary-sidebar-collapsed" : "",
          mobileOpen ? "mobile-open" : "",
          theaterActive ? "lecture-theater-active" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ "--sb-width": `${sidebarWidth}px` } as React.CSSProperties}
      >
        <a href="#workspace-main" className="skip-link">
          Skip to main content
        </a>
        {mobileOpen && (
          <button
            type="button"
            aria-label="Close navigation"
            className="nav-shade"
            onClick={() => setMobileOpen(false)}
          />
        )}

        {/* Collapsible primary sidebar */}
        <nav aria-label="Primary navigation" className="app-sidebar">
          <div className="shell-top">
            <button
              type="button"
              className="shell-search"
              aria-label="Search courses and shortcuts"
              onClick={() => setCommandPaletteOpen(true)}
            >
              <Search size={14} className="shrink-0 opacity-80" />
              <span className="truncate">Search…</span>
              <kbd className="shell-search-kbd">Ctrl K</kbd>
            </button>
            <button
              type="button"
              className="shell-icon-btn"
              onClick={togglePrimarySidebar}
              aria-label="Collapse navigation sidebar"
              title="Collapse navigation sidebar (Ctrl B)"
            >
              <PanelLeftClose size={16} />
            </button>
          </div>

          <div
            ref={courseScrollRef}
            className="shell-scroll"
          >
            <div className="shell-nav-list">
              <Link
                to="/"
                className="shell-nav-item"
                aria-current={location.pathname === "/" ? "page" : undefined}
                title="Dashboard (G then D)"
              >
                <LayoutDashboard />
                <span className="truncate">Dashboard</span>
              </Link>
              <NavLink
                to="/deadlines"
                className="shell-nav-item"
                title="Deadlines (G then A)"
              >
                <Clock />
                <span className="truncate">Deadlines</span>
              </NavLink>
              <NavLink
                to="/calendar"
                className="shell-nav-item"
                title="Calendar (G then C)"
              >
                <CalendarDays />
                <span className="truncate">Calendar</span>
              </NavLink>
              <NavLink
                to="/inbox"
                className="shell-nav-item"
                title="Inbox (G then I)"
              >
                <Inbox />
                <span className="truncate">Inbox</span>
                {unreadInbox > 0 && (
                  <span className="shell-badge" aria-label={`${unreadInbox} unread`}>
                    {Math.min(unreadInbox, 99)}
                  </span>
                )}
              </NavLink>
              <NavLink
                to="/notifications"
                className="shell-nav-item"
                title="Notifications (G then N)"
              >
                <Bell />
                <span className="truncate">Notifications</span>
                {unreadNotifications > 0 && (
                  <span className="shell-badge" aria-label={`${unreadNotifications} unread`}>
                    {Math.min(unreadNotifications, 99)}
                  </span>
                )}
              </NavLink>
            </div>

            <div className="shell-section-label">
              <span>Courses</span>
              {sortedCourses.length > 0 && (
                <span className="text-[11px] font-medium tabular-nums opacity-75">
                  {sortedCourses.length}
                </span>
              )}
            </div>

            <div className="shell-courses-list" aria-label="Courses quick switcher">
              {!sortedCourses.length && isError && (
                <button
                  type="button"
                  className="shell-nav-item"
                  onClick={() => refetchCourses()}
                >
                  <RefreshCw size={14} />
                  <span>Retry loading courses</span>
                </button>
              )}

              {sortedCourses.map((c) => {
                const color =
                  colorsData?.custom_colors?.["course_" + c.id] ??
                  fallbackCourseColor(c.id);
                const isActive = hasCourseId && c.id === courseId;
                const isPinned = pinnedIds.includes(c.id);
                const alias = formatPrivateCourseName(
                  privacy,
                  c.name,
                  c.id,
                  orderedCourseIds
                );
                const formatted = hideCourse
                  ? { primary: alias, secondary: null }
                  : formatSidebarCourseLabel(c.course_code, c.name);
                const tipLabel = hideCourse
                  ? alias
                  : c.course_code && c.name && !c.name.startsWith(c.course_code)
                    ? `${c.course_code} · ${c.name}`
                    : c.name || c.course_code || `Course ${c.id}`;
                const targetTo = isActive
                  ? `/courses/${c.id}`
                  : lastCoursePathRef.current[c.id] || `/courses/${c.id}`;

                return (
                  <Link
                    key={c.id}
                    data-course-id={c.id}
                    to={targetTo}
                    className="shell-course-item"
                    data-active={isActive}
                    title={`${tipLabel} · Right-click to customize`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openCourseCustomizer(c);
                    }}
                    onMouseEnter={() => scheduleCoursePrefetch(c.id)}
                    onMouseLeave={cancelCoursePrefetch}
                    onFocus={() => scheduleCoursePrefetch(c.id)}
                    onBlur={cancelCoursePrefetch}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        window.dispatchEvent(
                          new CustomEvent("canvas:open-tab", {
                            detail: { path: targetTo },
                          }),
                        );
                      }
                    }}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        authApi
                          .openAppWindow(`/courses/${c.id}`, alias)
                          .catch(() => {});
                      }
                    }}
                  >
                    <span
                      className="shell-course-swatch"
                      style={{ background: color }}
                      aria-hidden="true"
                    />
                    <span className="shell-course-meta">
                      <span className="flex items-center gap-1.5">
                        <span className="shell-course-code">{formatted.primary}</span>
                        {isPinned && (
                          <Pin
                            size={10}
                            aria-hidden="true"
                            className="shrink-0 text-[var(--shell-accent)]"
                          />
                        )}
                      </span>
                      {formatted.secondary && (
                        <span className="shell-course-sub">{formatted.secondary}</span>
                      )}
                    </span>
                  </Link>
                );
              })}

              {activeCourseMissingFromList && (() => {
                const fallbackAlias = hideCourse
                  ? `Course ${courseId}`
                  : fallbackCourseQ.data?.name ?? `Course ${courseId}`;
                const formatted = hideCourse
                  ? { primary: fallbackAlias, secondary: null }
                  : formatSidebarCourseLabel(
                      fallbackCourseQ.data?.course_code,
                      fallbackCourseQ.data?.name
                    );
                return (
                  <Link
                    to={`/courses/${courseId}`}
                    className="shell-course-item"
                    data-active="true"
                  >
                    <span
                      className="shell-course-swatch"
                      style={{ background: fallbackCourseColor(courseId) }}
                      aria-hidden="true"
                    />
                    <span className="shell-course-meta">
                      <span className="shell-course-code">{formatted.primary}</span>
                      {formatted.secondary && (
                        <span className="shell-course-sub">{formatted.secondary}</span>
                      )}
                    </span>
                  </Link>
                );
              })()}
            </div>
          </div>

          {/* Footer: Settings, privacy and transfers, then the account menu */}
          <div className="shell-footer">
            <div className="shell-footer-tools">
              <NavLink
                to="/settings"
                className="shell-nav-item min-w-0 flex-1"
                title="Settings (G then S)"
              >
                <Settings />
                <span className="truncate">Settings</span>
              </NavLink>

              <TransferManager />

              <div className="relative" ref={privacyRef}>
                <button
                  ref={privacyBtnRef}
                  type="button"
                  onClick={() => setPrivacyOpen((v) => !v)}
                  aria-expanded={privacyOpen}
                  aria-label="Privacy mode settings"
                  title={privacy.enabled ? "Privacy mode: ON" : "Privacy mode: OFF"}
                  className="shell-icon-btn"
                  data-active={privacy.enabled || undefined}
                >
                  {privacy.enabled ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>

                {privacyOpen && (
                  <div className="linear-menu fixed bottom-16 left-3 right-auto top-auto z-75 w-[248px] p-3 text-[12.5px] text-canvas-text md:left-[244px]">
                    <div className="flex items-center justify-between pb-2.5">
                      <span className="font-semibold text-canvas-text">
                        Privacy mode
                      </span>
                      <button
                        type="button"
                        aria-pressed={privacy.enabled}
                        onClick={() => setPrivacy({ enabled: !privacy.enabled })}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                          privacy.enabled
                            ? "bg-[var(--accent)] text-white"
                            : "bg-[var(--bg-badge)] text-canvas-secondary"
                        }`}
                      >
                        {privacy.enabled ? "On" : "Off"}
                      </button>
                    </div>
                    <div className="space-y-2 border-t border-canvas-border pt-2.5">
                      <label className="flex cursor-pointer items-center justify-between gap-2 text-canvas-text">
                        <span>Hide my name</span>
                        <input
                          type="checkbox"
                          checked={privacy.hideName}
                          onChange={(e) =>
                            setPrivacy({
                              hideName: e.target.checked,
                              enabled: true,
                            })
                          }
                          className="accent-[var(--accent)]"
                        />
                      </label>
                      <label className="flex cursor-pointer items-center justify-between gap-2 text-canvas-text">
                        <span>Hide grades &amp; scores</span>
                        <input
                          type="checkbox"
                          checked={privacy.blurGrades}
                          onChange={(e) =>
                            setPrivacy({
                              blurGrades: e.target.checked,
                              enabled: true,
                            })
                          }
                          className="accent-[var(--accent)]"
                        />
                      </label>
                      <label className="flex cursor-pointer items-center justify-between gap-2 text-canvas-text">
                        <span>Hide course names</span>
                        <input
                          type="checkbox"
                          checked={privacy.blurCourses}
                          onChange={(e) =>
                            setPrivacy({
                              blurCourses: e.target.checked,
                              enabled: true,
                            })
                          }
                          className="accent-[var(--accent)]"
                        />
                      </label>
                    </div>
                    <p className="mt-2.5 border-t border-canvas-border pt-2 text-[11px] text-canvas-muted">
                      Use the eye button next to a masked value to reveal it temporarily.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="relative" ref={wsRef}>
              <button
                ref={wsBtnRef}
                type="button"
                className="shell-account-btn"
                aria-expanded={wsOpen}
                aria-haspopup="menu"
                aria-label={
                  hideName ? "Accounts (Privacy mode active)" : `Accounts: ${userName}`
                }
                onClick={() => setWsOpen((v) => !v)}
              >
                <InitialsAvatar
                  name={hideName ? "P" : userName}
                  avatarUrl={hideName ? undefined : activeAccount?.avatar_url}
                  color="#1f3fa8"
                  size={28}
                />
                <span className="min-w-0 flex-1">
                  <span className="shell-account-name block">
                    {hideName ? "Private student" : userName}
                  </span>
                  <span className="shell-account-sync flex items-center gap-1.5" title={syncLabel}>
                    <span
                      aria-hidden="true"
                      className="shell-sync-dot"
                      data-state={syncState}
                    />
                    <span className="truncate">
                    {syncState === "offline"
                      ? "Offline mode"
                      : syncState === "syncing"
                        ? "Syncing…"
                        : syncState === "error"
                          ? "Sync error"
                          : lastSyncText}
                    </span>
                  </span>
                </span>
                <ChevronsUpDown size={14} className="shrink-0 text-[var(--shell-text-3)]" />
              </button>

              {wsOpen && (
                <div className="ws-popover" role="menu">
                  <div className="px-2.5 py-1.5 text-[12px] font-semibold text-canvas-muted">
                    Accounts
                  </div>
                  {accounts.map((acc) => {
                    const host = acc.base_url
                      .replace(/^https?:\/\//, "")
                      .replace(/\/$/, "");
                    const active = acc.id === activeAccount?.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        role="menuitem"
                        onClick={() => handleSwitchAccount(acc.id)}
                        className="nav-item"
                        data-active={active}
                      >
                        <InitialsAvatar
                          name={hideName ? "P" : acc.user_name}
                          avatarUrl={hideName ? undefined : acc.avatar_url}
                          color="#1f3fa8"
                          size={20}
                        />
                        <span className="min-w-0 flex-1 truncate text-left">
                          <span className="block truncate leading-tight text-canvas-text">
                            {formatPrivateUserName(privacy, acc.user_name)}
                          </span>
                          <span className="block truncate text-[11px] font-normal text-canvas-muted">
                            {hideName ? "Hidden host" : host}
                          </span>
                        </span>
                        {active && (
                          <Check size={14} className="shrink-0 text-[var(--accent-text)]" />
                        )}
                      </button>
                    );
                  })}
                  <div className="my-1 border-t border-canvas-border" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setWsOpen(false);
                      handleManualSync();
                    }}
                    disabled={isSyncing || isOffline}
                    className="nav-item"
                  >
                    <RefreshCw
                      size={14}
                      className={isSyncing ? "animate-spin" : ""}
                    />
                    <span>{isSyncing ? "Syncing…" : syncState === "error" ? "Retry sync" : "Sync now"}</span>
                  </button>
                  {syncState !== "ok" && syncState !== "syncing" && (
                    <p
                      className={`px-2.5 pb-1.5 text-[12px] leading-snug wrap-anywhere ${
                        syncState === "error"
                          ? "text-[var(--status-urgent-text)]"
                          : "text-canvas-muted"
                      }`}
                    >
                      {syncLabel}
                    </p>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setTheme(isDark ? "light" : "dark")}
                    className="nav-item"
                  >
                    {isDark ? <Sun size={14} /> : <Moon size={14} />}
                    <span>{isDark ? "Light theme" : "Dark theme"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setWsOpen(false);
                      setShortcutsOpen(true);
                    }}
                    className="nav-item"
                  >
                    <Keyboard size={14} />
                    <span>Keyboard shortcuts</span>
                    <kbd className="linear-kbd">?</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setWsOpen(false);
                      navigate("/login?add=1");
                    }}
                    className="nav-item"
                  >
                    <Plus size={14} />
                    <span>Add school</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </nav>

        {/* Optional course side panel (opened with [, resizable); tabs are the default */}
        {hasCourseId && (
          <aside
            id="workspace-sidebar"
            className="linear-sidebar relative"
            aria-label="Course navigation"
          >
            {!sidebarCollapsed && (
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-controls="workspace-sidebar"
                aria-label="Resize sidebar"
                aria-valuenow={sidebarWidth}
                aria-valuemin={SIDEBAR_MIN_WIDTH}
                aria-valuemax={SIDEBAR_MAX_WIDTH}
                title="Drag or use arrow keys to resize · Enter or double-click to reset"
                onPointerDown={handleResizePointerDown}
                onPointerMove={handleResizePointerMove}
                onPointerUp={finishResizeDrag}
                onPointerCancel={finishResizeDrag}
                onKeyDown={handleResizeKeyDown}
                onDoubleClick={() => {
                  setSidebarWidth(saveSidebarWidth(SIDEBAR_DEFAULT_WIDTH));
                }}
                className="absolute inset-y-0 -right-1 z-20 hidden w-2 cursor-col-resize touch-none transition-colors hover:bg-[var(--accent)]/35 focus-visible:bg-[var(--accent)]/45 md:block"
              />
            )}

            <CourseSidebar
              cid={courseId}
              course={activeCourseObj}
              color={activeCourseColor}
              orderedCourseIds={orderedCourseIds}
              onCollapse={toggleSidebar}
              onCustomize={
                activeCourseObj
                  ? () => openCourseCustomizer(activeCourseObj)
                  : undefined
              }
            />
          </aside>
        )}

        <main id="workspace-main" tabIndex={-1} className="linear-main outline-none">
          <div className="route-content">
            <Outlet />
          </div>
        </main>

        <FilePreviewPanel />
        <WebPagePanel />

        {/* Keyboard Shortcuts Cheat Sheet (?) */}
        <AppDialog
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
          title={
            <span className="flex items-center gap-2">
              <Keyboard size={15} className="text-[var(--accent-text)]" />
              <span>Keyboard shortcuts</span>
            </span>
          }
          size="md"
        >
          <div className="space-y-4 text-[12.5px]">
            {(
              [
                {
                  group: "Navigation",
                  items: [
                    ["Open command palette", "Ctrl K"],
                    ["Toggle primary navigation sidebar", "Ctrl B"],
                    ["Focus search / filter on page", "/"],
                    ["Go to Dashboard", "G then D"],
                    ["Go to Deadlines", "G then A"],
                    ["Go to Calendar", "G then C"],
                    ["Go to Inbox", "G then I"],
                    ["Go to Notifications", "G then N"],
                    ["Go to Settings", "G then S"],
                  ],
                },
                {
                  group: "Tabs & Windows",
                  items: [
                    ["New workspace tab", "Ctrl T"],
                    ["Close active tab", "Ctrl W"],
                    ["Reopen closed tab", "Ctrl Shift T"],
                    ["Next / previous tab", "Ctrl Tab / Ctrl Shift Tab"],
                    ["Jump to tab 1–9", "Ctrl 1–9"],
                    ["Open course in new tab", "Middle Click"],
                    ["Open course or assignment in new window", "Ctrl + Click"],
                  ],
                },
                {
                  group: "Inside a Course",
                  items: [
                    ["Show course sections as a side panel", "["],
                    [
                      "Jump to Home / Modules / Grades / Files / Quizzes / Announcements / Website",
                      "G then H / M / G / F / Q / U / W",
                    ],
                    ["Resize sidebar (when handle focused)", "← / → · Home / End · Enter"],
                    ["Range select in Modules / Files / Quizzes", "Shift + Click"],
                  ],
                },
                {
                  group: "Files, Lectures & Dialogs",
                  items: [
                    ["Lecture playback: Play-Pause / Seek ±5s / ±10s", "Space or K / ← → / J L"],
                    ["Lecture controls: Theater / Subtitles / Transcript / Speed", "F / C / T / , ."],
                    ["Show this cheat sheet", "?"],
                    ["Close modal / popover / selection mode", "Esc"],
                  ],
                },
              ] as const
            ).map(({ group, items }) => (
              <section key={group}>
                <h3 className="mb-1 text-[13px] font-semibold text-canvas-text">
                  {group}
                </h3>
                <div className="divide-y divide-canvas-border">
                  {items.map(([desc, keys]) => (
                    <div key={desc} className="flex items-center justify-between gap-4 py-1.5">
                      <span className="text-canvas-secondary">{desc}</span>
                      <kbd className="linear-kbd shrink-0">{keys}</kbd>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </AppDialog>

        {/* Customize Course Modal */}
        <AppDialog
          open={editingCourse !== null}
          onClose={() => {
            if (!savingCourse) setEditingCourse(null);
          }}
          title="Customize course"
          size="sm"
          preventBackdropClose
          footer={
            <>
              <button
                type="button"
                disabled={savingCourse}
                onClick={() => setEditingCourse(null)}
                className="linear-ghost-btn bordered"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="customize-course-form"
                disabled={savingCourse}
                className="linear-primary-btn"
              >
                {savingCourse ? "Saving…" : "Save"}
              </button>
            </>
          }
        >
          {editingCourse && (
            <form
              id="customize-course-form"
              onSubmit={handleSaveCourseCustom}
              className="space-y-4"
            >
              {saveCourseError && (
                <InlineFeedback
                  status="error"
                  message={saveCourseError}
                  onDismiss={() => setSaveCourseError(null)}
                />
              )}
              <label className="block space-y-1 text-[12px] font-medium text-canvas-secondary">
                <span>Nickname</span>
                <input
                  data-dialog-initial-focus
                  value={editNickname}
                  onChange={(e) => setEditNickname(e.target.value)}
                  className="linear-input w-full"
                />
              </label>

              <div>
                <div className="mb-1.5 text-[12px] font-medium text-canvas-secondary">
                  Color
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {COURSE_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setEditColor(hex)}
                      aria-label={`Color ${hex}`}
                      aria-pressed={editColor === hex}
                      className="h-6 w-6 rounded-md border transition-transform hover:scale-105"
                      style={{
                        background: hex,
                        borderColor:
                          editColor === hex ? "var(--text-1)" : "transparent",
                        boxShadow:
                          editColor === hex ? "0 0 0 1px var(--text-1)" : undefined,
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-canvas-border pt-3">
                <button
                  type="button"
                  onClick={() => togglePinCourse(editingCourse.id)}
                  className="linear-ghost-btn bordered h-[28px] text-[12px]"
                >
                  <Pin size={12} />
                  <span>
                    {pinnedIds.includes(editingCourse.id)
                      ? "Unpin course"
                      : "Pin to top"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    authApi
                      .openAppWindow(
                        `/courses/${editingCourse.id}`,
                        formatPrivateCourseName(
                          privacy,
                          editingCourse.name,
                          editingCourse.id,
                          orderedCourseIds
                        )
                      )
                      .catch(() => {});
                    setEditingCourse(null);
                  }}
                  className="linear-ghost-btn bordered h-[28px] text-[12px]"
                >
                  <ExternalLink size={12} />
                  <span>New window</span>
                </button>
              </div>
            </form>
          )}
        </AppDialog>

        <div className="toast-stack" aria-live="polite">
          {toastQueue.map((t) => {
            const redactGrade = hideGrade && t.category === "grades";
            const redactCourse = hideCourse && Boolean(t.course_id);
            const toastTitle = redactGrade
              ? "Grade update"
              : redactCourse
                ? "Course notification"
                : t.title;
            const toastBody = redactGrade
              ? "Open Grades to view this update."
              : t.body;
            return (
              <div key={t.id} className="toast-item">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left wrap-anywhere"
                  onClick={() => {
                    dismissToast(t.id);
                    if (t.deep_link) navigate(t.deep_link);
                  }}
                >
                  <strong className="block font-medium text-canvas-text">
                    {toastTitle}
                  </strong>
                  <span className="text-canvas-secondary">{toastBody}</span>
                </button>
                <button
                  type="button"
                  className="linear-icon-btn"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Dismiss notification"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>

        <CommandPalette />

        {/* Unsaved Work Navigation Blocker */}
        <ConfirmDialog
          open={blocker.state === "blocked"}
          onCancel={() => {
            if (blocker.state === "blocked") blocker.reset();
          }}
          onConfirm={() => {
            for (const entry of getActivePendingWork()) {
              entry.onDiscard?.();
            }
            if (blocker.state === "blocked") blocker.proceed();
          }}
          title="Leave with unsaved work?"
          description={
            getActivePendingWork().length > 0
              ? `You have unsaved work (${getActivePendingWork()
                  .map((e) => e.label)
                  .join(", ")}). Leaving now may discard your changes.`
              : "You have unsaved changes. Leaving now may discard them."
          }
          confirmLabel="Discard and leave"
          cancelLabel="Stay here"
          destructive
        />

        {/* Unsaved Work Account Switch Guard */}
        <ConfirmDialog
          open={pendingSwitchAccountId !== null}
          onCancel={() => setPendingSwitchAccountId(null)}
          onConfirm={async () => {
            const targetId = pendingSwitchAccountId;
            setPendingSwitchAccountId(null);
            for (const entry of getActivePendingWork()) {
              entry.onDiscard?.();
            }
            if (targetId) await executeSwitchAccount(targetId);
          }}
          title="Switch account with unsaved work?"
          description="You have unsaved work in the active account. Continuing will discard those changes before switching."
          confirmLabel="Discard and switch"
          cancelLabel="Stay here"
          destructive
        />
      </div>
    </ShellContext.Provider>
  );
};
