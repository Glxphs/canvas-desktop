import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Navigate,
  Outlet,
  type RouteObject,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { authApi, notifApi } from "@/lib/canvasApi";
import {
  applyThemeToDocument,
  useAppStore,
  type PreviewWebPage,
} from "@/store/useAppStore";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import type {
  AccountRecord,
  CanvasAssignment,
  CanvasCourse,
  CanvasDiscussionTopic,
  CanvasFile,
  CanvasPage,
  CanvasQuiz,
  NotificationItem,
  SyncStatusEvent,
} from "@/types/canvas";

import { Spinner } from "@/components/common/StateViews";
import { AppShell } from "@/components/layout/AppShell";
import {
  WindowTitleBar,
  type DisplayWorkspaceTab,
} from "@/components/layout/WindowTitleBar";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { hasActivePendingWork } from "@/hooks/usePendingWork";
import {
  closeOtherWorkspaceTabs,
  closeRightWorkspaceTabs,
  closeWorkspaceTab,
  createWorkspaceTab,
  duplicateWorkspaceTab,
  reorderWorkspaceTabs,
  resolveWorkspaceTabMeta,
  updateWorkspaceTabPath,
  type WorkspaceTab,
  type WorkspaceTabContext,
} from "@/lib/workspaceTabs";
import {
  captureWorkspaceScroll,
  cloneTabScroll,
  deleteTabScroll,
  getRouteScroll,
  getTabScroll,
  parseCourseSectionRoute,
  rememberCourseSectionPath,
  restoreWorkspaceScroll,
  saveTabScroll,
} from "@/lib/workspaceMemory";
import { LoginPage } from "@/pages/LoginPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { AllAssignmentsPage } from "@/pages/AllAssignmentsPage";
import { CalendarPage } from "@/pages/CalendarPage";
import { InboxPage } from "@/pages/InboxPage";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { SettingsPage } from "@/pages/SettingsPage";

import { CourseLayout } from "@/pages/course/CourseLayout";
import { HomeView } from "@/pages/course/HomeView";
import { AnnouncementsView } from "@/pages/course/AnnouncementsView";
import { ModulesView } from "@/pages/course/ModulesView";
import { AssignmentsView } from "@/pages/course/AssignmentsView";
import { AssignmentDetailView } from "@/pages/course/AssignmentDetailView";
import { GradesView } from "@/pages/course/GradesView";
import { QuizzesView } from "@/pages/course/QuizzesView";
import { QuizTakerView } from "@/pages/course/QuizTakerView";
import { DiscussionsView } from "@/pages/course/DiscussionsView";
import { FilesView } from "@/pages/course/FilesView";
import { AnnotationsView } from "@/pages/course/AnnotationsView";
import { FileSearchView } from "@/pages/course/FileSearchView";
import { PagesView } from "@/pages/course/PagesView";
import { SyllabusView } from "@/pages/course/SyllabusView";
import { PeopleView } from "@/pages/course/PeopleView";
import { CourseWebsiteView } from "@/pages/course/CourseWebsiteView";
import { WebsiteFilesView } from "@/pages/course/WebsiteFilesView";

const TAB_META_QUERY_ROOTS = new Set([
  "courses",
  "course",
  "colors",
  "assignment",
  "assignments",
  "quiz",
  "quizzes",
  "announcements",
  "discussions",
  "discussion-topic",
  "pages",
  "page",
]);

export const AppRootLayout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const queryClient = useQueryClient();
  const [tabs, setTabs] = useState<WorkspaceTab[]>(() => [createWorkspaceTab("/")]);
  const [activeTabId, setActiveTabId] = useState(() => tabs[0]?.id ?? "");
  const [closedPaths, setClosedPaths] = useState<string[]>([]);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [tabPanels, setTabPanels] = useState<
    Record<
      string,
      {
        previewFile: CanvasFile | null;
        previewPlaylist: CanvasFile[];
        previewWebPage: PreviewWebPage | null;
      }
    >
  >({});
  const restoringTabPanelRef = useRef(false);
  const [pendingTabAction, setPendingTabAction] = useState<
    | { type: "close"; tabId: string }
    | { type: "closeOthers"; tabId: string }
    | { type: "closeRight"; tabId: string }
    | { type: "switch"; tabId: string }
    | { type: "create"; path?: string }
    | { type: "duplicate"; tabId: string }
    | { type: "reopen" }
    | null
  >(null);
  const tabSwitchPathRef = useRef<string | null>(null);
  const currentTabIdRef = useRef(activeTabId);
  currentTabIdRef.current = activeTabId;
  const currentPathRef = useRef(`${location.pathname}${location.search}${location.hash}`);
  currentPathRef.current = `${location.pathname}${location.search}${location.hash}`;
  const prevPathRef = useRef(currentPathRef.current);
  const isTabSwitchRef = useRef(false);

  const snapshotActiveScroll = () => {
    const tabId = currentTabIdRef.current;
    const path = currentPathRef.current;
    if (!tabId) return;
    saveTabScroll(tabId, path, captureWorkspaceScroll());
  };

  const theme = useAppStore((s) => s.theme);
  const isWindowFullscreen = useLectureSyncStore((s) => s.isWindowFullscreen);
  const privacy = useAppStore((s) => s.privacy);
  const previewFile = useAppStore((s) => s.previewFile);
  const previewPlaylist = useAppStore((s) => s.previewPlaylist);
  const previewWebPage = useAppStore((s) => s.previewWebPage);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const openWebPage = useAppStore((s) => s.openWebPage);
  const closeWebPage = useAppStore((s) => s.closeWebPage);
  const activeAccount = useAppStore((s) => s.activeAccount);
  const authChecked = useAppStore((s) => s.authChecked);
  const setAuthChecked = useAppStore((s) => s.setAuthChecked);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const pushToasts = useAppStore((s) => s.pushToasts);
  const setOAuthStatus = useAppStore((s) => s.setOAuthStatus);
  const setOAuthError = useAppStore((s) => s.setOAuthError);

  // Refresh rich tab metadata whenever relevant cached Canvas entities arrive
  useEffect(() => {
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" && event.type !== "added") return;
      const root = event.query.queryKey[0];
      if (typeof root === "string" && TAB_META_QUERY_ROOTS.has(root)) {
        // Queries can be created while another component renders, so wait for it to finish
        queueMicrotask(() => setCacheVersion((v) => v + 1));
      }
    });
    return unsubscribe;
  }, [queryClient]);

  const tabContext = useMemo<WorkspaceTabContext>(() => {
    void cacheVersion;
    const courses = queryClient.getQueryData<CanvasCourse[]>(["courses"]) ?? [];
    const colors = queryClient.getQueryData<{ custom_colors?: Record<string, string> }>(["colors"]);
    const courseById: Record<number, CanvasCourse | undefined> = {};
    for (const c of courses) courseById[c.id] = c;
    for (const [key, data] of queryClient.getQueriesData<CanvasCourse>({
      queryKey: ["course"],
    })) {
      const cid = Number(key[1]);
      if (Number.isFinite(cid) && data) courseById[cid] = data;
    }

    const assignmentByKey: Record<string, CanvasAssignment | undefined> = {};
    for (const [key, list] of queryClient.getQueriesData<CanvasAssignment[]>({
      queryKey: ["assignments"],
    })) {
      const cid = Number(key[1]);
      if (!Number.isFinite(cid) || !Array.isArray(list)) continue;
      for (const a of list) assignmentByKey[`${cid}:${a.id}`] = a;
    }
    for (const [key, a] of queryClient.getQueriesData<CanvasAssignment>({
      queryKey: ["assignment"],
    })) {
      const cid = Number(key[1]);
      const aid = key[2];
      if (Number.isFinite(cid) && aid != null && a) {
        assignmentByKey[`${cid}:${aid}`] = a;
      }
    }

    const quizByKey: Record<string, CanvasQuiz | undefined> = {};
    for (const [key, list] of queryClient.getQueriesData<CanvasQuiz[]>({
      queryKey: ["quizzes"],
    })) {
      const cid = Number(key[1]);
      if (!Number.isFinite(cid) || !Array.isArray(list)) continue;
      for (const q of list) quizByKey[`${cid}:${q.id}`] = q;
    }
    for (const [key, q] of queryClient.getQueriesData<CanvasQuiz>({
      queryKey: ["quiz"],
    })) {
      const cid = Number(key[1]);
      const qid = key[2];
      if (Number.isFinite(cid) && qid != null && q) {
        quizByKey[`${cid}:${qid}`] = q;
      }
    }

    const discussionByKey: Record<string, CanvasDiscussionTopic | undefined> = {};
    for (const root of ["announcements", "discussions"] as const) {
      for (const [key, list] of queryClient.getQueriesData<CanvasDiscussionTopic[]>({
        queryKey: [root],
      })) {
        const cid = Number(key[1]);
        if (!Number.isFinite(cid) || !Array.isArray(list)) continue;
        for (const t of list) discussionByKey[`${cid}:${t.id}`] = t;
      }
    }
    for (const [key, t] of queryClient.getQueriesData<CanvasDiscussionTopic>({
      queryKey: ["discussion-topic"],
    })) {
      const cid = Number(key[1]);
      const tid = key[2];
      if (Number.isFinite(cid) && tid != null && t) {
        discussionByKey[`${cid}:${tid}`] = t;
      }
    }

    const pageByKey: Record<string, CanvasPage | undefined> = {};
    for (const [key, list] of queryClient.getQueriesData<CanvasPage[]>({
      queryKey: ["pages"],
    })) {
      const cid = Number(key[1]);
      if (!Number.isFinite(cid) || !Array.isArray(list)) continue;
      for (const p of list) pageByKey[`${cid}:${p.url}`] = p;
    }
    for (const [key, p] of queryClient.getQueriesData<CanvasPage>({
      queryKey: ["page"],
    })) {
      const cid = Number(key[1]);
      const slug = key[2];
      if (Number.isFinite(cid) && typeof slug === "string" && p) {
        pageByKey[`${cid}:${slug}`] = p;
      }
    }

    return {
      courses,
      courseById,
      customColors: colors?.custom_colors,
      privacy,
      orderedCourseIds: courses.map((c) => c.id),
      assignmentByKey,
      quizByKey,
      discussionByKey,
      pageByKey,
    };
  }, [cacheVersion, privacy, queryClient]);

  // Keep the active tab's open file/webpage panel state recorded per tab
  useEffect(() => {
    if (!activeTabId) return;
    if (restoringTabPanelRef.current) {
      restoringTabPanelRef.current = false;
      return;
    }
    setTabPanels((prev) => {
      const existing = prev[activeTabId];
      if (
        existing &&
        existing.previewFile === previewFile &&
        existing.previewPlaylist === previewPlaylist &&
        existing.previewWebPage === previewWebPage
      ) {
        return prev;
      }
      return {
        ...prev,
        [activeTabId]: {
          previewFile,
          previewPlaylist,
          previewWebPage,
        },
      };
    });
  }, [activeTabId, previewFile, previewPlaylist, previewWebPage]);

  const restorePanelForTab = (tabId: string) => {
    const saved = tabPanels[tabId];
    restoringTabPanelRef.current = true;
    if (saved?.previewFile) {
      setPreviewFile(saved.previewFile, saved.previewPlaylist, { skipHistory: true });
    } else if (saved?.previewWebPage) {
      setPreviewFile(null);
      openWebPage(saved.previewWebPage, { skipHistory: true });
    } else {
      setPreviewFile(null);
      closeWebPage();
    }
  };

  const displayTabs = useMemo<DisplayWorkspaceTab[]>(
    () =>
      tabs.map((tab) => {
        const panel = tab.id === activeTabId
          ? { previewFile, previewWebPage }
          : tabPanels[tab.id];
        const meta = resolveWorkspaceTabMeta(tab.path, {
          ...tabContext,
          activeFile: panel?.previewFile ?? null,
          activeWebPage: panel?.previewWebPage ?? null,
        });
        return { ...tab, title: meta.title, meta };
      }),
    [activeTabId, previewFile, previewWebPage, tabContext, tabPanels, tabs],
  );

  // Continuously track scroll positions inside the active workspace panel so
  // switching tabs or sections always restores where the user left off.
  useEffect(() => {
    const panel = document.getElementById("workspace-active-panel");
    if (!panel) return;
    let dirty = false;
    let timer: number | null = null;
    const flush = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (!dirty) return;
      dirty = false;
      const tabId = currentTabIdRef.current;
      const path = currentPathRef.current;
      if (!tabId) return;
      saveTabScroll(tabId, path, captureWorkspaceScroll(panel));
    };
    const onScroll = () => {
      dirty = true;
      if (timer === null) {
        timer = window.setTimeout(flush, 100);
      }
    };
    const onPointerDown = () => {
      if (dirty) flush();
    };
    panel.addEventListener("scroll", onScroll, { capture: true, passive: true });
    panel.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    return () => {
      flush();
      panel.removeEventListener("scroll", onScroll, true);
      panel.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [authChecked]);

  useEffect(() => {
    const path = `${location.pathname}${location.search}${location.hash}`;
    if (tabSwitchPathRef.current && tabSwitchPathRef.current !== path) return;
    setTabs((current) => updateWorkspaceTabPath(current, activeTabId, path));
    tabSwitchPathRef.current = null;
    rememberCourseSectionPath(path);

    const wasTabSwitch = isTabSwitchRef.current;
    isTabSwitchRef.current = false;
    const prevPath = prevPathRef.current;
    prevPathRef.current = path;

    const saved = wasTabSwitch
      ? getTabScroll(activeTabId, path)
      : getRouteScroll(activeTabId, path);

    let skipKey: ((key: string) => boolean) | undefined;
    if (!wasTabSwitch && prevPath !== path) {
      const prevParsed = parseCourseSectionRoute(prevPath);
      const nextParsed = parseCourseSectionRoute(path);
      if (
        prevParsed &&
        nextParsed &&
        prevParsed.courseId === nextParsed.courseId &&
        prevParsed.section === nextParsed.section &&
        (nextParsed.section === "pages" || nextParsed.section === "discussions")
      ) {
        // Keep the master list & course sidebar steady when picking another item in the same list.
        skipKey = (key) =>
          key === "sel:course-sidebar" ||
          key === "sel:reader-list" ||
          key.includes("-list-");
      }
    }

    return restoreWorkspaceScroll(saved, { skipKey });
  }, [activeTabId, location.hash, location.pathname, location.search]);

  const pushClosedPaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setClosedPaths((prev) => [...prev, ...paths].slice(-15));
  };

  const finishCloseTab = (tabId: string) => {
    const closingIndex = tabs.findIndex((tab) => tab.id === tabId);
    const closingTab = closingIndex >= 0 ? tabs[closingIndex] : null;
    const remaining = closeWorkspaceTab(tabs, tabId);
    if (remaining === tabs) return;
    if (closingTab) pushClosedPaths([closingTab.path]);
    deleteTabScroll(tabId);
    setTabs(remaining);
    setTabPanels((prev) => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    if (activeTabId === tabId) {
      const next = remaining[Math.max(0, closingIndex - 1)] ?? remaining[0];
      isTabSwitchRef.current = true;
      tabSwitchPathRef.current = next.path;
      setActiveTabId(next.id);
      restorePanelForTab(next.id);
      navigate(next.path);
    }
  };

  const requestCloseTab = (tabId: string) => {
    if (tabs.length <= 1) return;
    if (tabId === activeTabId && hasActivePendingWork()) {
      setPendingTabAction({ type: "close", tabId });
      return;
    }
    finishCloseTab(tabId);
  };

  const finishCloseOtherTabs = (keepTabId: string) => {
    const removed = tabs.filter((t) => t.id !== keepTabId).map((t) => t.path);
    const remaining = closeOtherWorkspaceTabs(tabs, keepTabId);
    if (remaining === tabs) return;
    pushClosedPaths(removed);
    for (const t of tabs) {
      if (t.id !== keepTabId) deleteTabScroll(t.id);
    }
    setTabs(remaining);
    setTabPanels((prev) => (prev[keepTabId] ? { [keepTabId]: prev[keepTabId] } : {}));
    if (activeTabId !== keepTabId) {
      const kept = remaining[0];
      isTabSwitchRef.current = true;
      tabSwitchPathRef.current = kept.path;
      setActiveTabId(kept.id);
      restorePanelForTab(kept.id);
      navigate(kept.path);
    }
  };

  const requestCloseOtherTabs = (keepTabId: string) => {
    if (tabs.length <= 1) return;
    if (keepTabId !== activeTabId && hasActivePendingWork()) {
      setPendingTabAction({ type: "closeOthers", tabId: keepTabId });
      return;
    }
    finishCloseOtherTabs(keepTabId);
  };

  const finishCloseTabsToRight = (tabId: string) => {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1 || idx >= tabs.length - 1) return;
    const removed = tabs.slice(idx + 1);
    const remaining = closeRightWorkspaceTabs(tabs, tabId);
    pushClosedPaths(removed.map((t) => t.path));
    for (const r of removed) deleteTabScroll(r.id);
    setTabs(remaining);
    setTabPanels((prev) => {
      const next = { ...prev };
      for (const r of removed) delete next[r.id];
      return next;
    });
    if (removed.some((t) => t.id === activeTabId)) {
      const target = tabs[idx];
      isTabSwitchRef.current = true;
      tabSwitchPathRef.current = target.path;
      setActiveTabId(target.id);
      restorePanelForTab(target.id);
      navigate(target.path);
    }
  };

  const requestCloseTabsToRight = (tabId: string) => {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1 || idx >= tabs.length - 1) return;
    const removesActive = tabs.slice(idx + 1).some((t) => t.id === activeTabId);
    if (removesActive && hasActivePendingWork()) {
      setPendingTabAction({ type: "closeRight", tabId });
      return;
    }
    finishCloseTabsToRight(tabId);
  };

  const finishSelectTab = (tabId: string) => {
    const tab = tabs.find((item) => item.id === tabId);
    if (!tab || tabId === activeTabId) return;
    snapshotActiveScroll();
    isTabSwitchRef.current = true;
    tabSwitchPathRef.current = tab.path;
    setActiveTabId(tabId);
    restorePanelForTab(tabId);
    navigate(tab.path);
  };

  const selectTab = (tabId: string) => {
    const tab = tabs.find((item) => item.id === tabId);
    if (!tab || tabId === activeTabId) return;
    if (hasActivePendingWork()) {
      setPendingTabAction({ type: "switch", tabId });
      return;
    }
    finishSelectTab(tabId);
  };

  const finishCreateTab = (targetPath = "/") => {
    snapshotActiveScroll();
    const tab = createWorkspaceTab(targetPath);
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    restoringTabPanelRef.current = true;
    setPreviewFile(null);
    closeWebPage();
    isTabSwitchRef.current = true;
    tabSwitchPathRef.current = targetPath;
    navigate(targetPath);
  };

  const createTab = (targetPath = "/") => {
    if (hasActivePendingWork()) {
      setPendingTabAction({ type: "create", path: targetPath });
      return;
    }
    finishCreateTab(targetPath);
  };

  const finishDuplicateTab = (tabId: string) => {
    snapshotActiveScroll();
    const result = duplicateWorkspaceTab(tabs, tabId);
    if (!result.created) return;
    cloneTabScroll(tabId, result.created.id, result.created.path);
    const sourcePanel =
      tabId === activeTabId
        ? { previewFile, previewPlaylist, previewWebPage }
        : tabPanels[tabId];
    if (sourcePanel) {
      setTabPanels((prev) => ({
        ...prev,
        [result.created!.id]: sourcePanel,
      }));
    }
    setTabs(result.tabs);
    setActiveTabId(result.created.id);
    restoringTabPanelRef.current = true;
    if (sourcePanel?.previewFile) {
      setPreviewFile(sourcePanel.previewFile, sourcePanel.previewPlaylist, {
        skipHistory: true,
      });
    } else if (sourcePanel?.previewWebPage) {
      setPreviewFile(null);
      openWebPage(sourcePanel.previewWebPage, { skipHistory: true });
    } else {
      setPreviewFile(null);
      closeWebPage();
    }
    isTabSwitchRef.current = true;
    tabSwitchPathRef.current = result.created.path;
    navigate(result.created.path);
  };

  const duplicateTab = (tabId: string) => {
    if (hasActivePendingWork()) {
      setPendingTabAction({ type: "duplicate", tabId });
      return;
    }
    finishDuplicateTab(tabId);
  };

  const finishReopenClosedTab = () => {
    const lastPath = closedPaths[closedPaths.length - 1];
    if (!lastPath) return;
    setClosedPaths((prev) => prev.slice(0, -1));
    finishCreateTab(lastPath);
  };

  const reopenClosedTab = () => {
    if (closedPaths.length === 0) return;
    if (hasActivePendingWork()) {
      setPendingTabAction({ type: "reopen" });
      return;
    }
    finishReopenClosedTab();
  };

  const reorderTabs = (fromId: string, toId: string) => {
    setTabs((current) => reorderWorkspaceTabs(current, fromId, toId));
  };

  useEffect(() => {
    const onOpenTabEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string }>).detail;
      if (detail?.path) {
        createTab(detail.path);
      }
    };
    window.addEventListener("canvas:open-tab", onOpenTabEvent);
    return () => window.removeEventListener("canvas:open-tab", onOpenTabEvent);
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeAccount) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (!modifier || event.altKey) return;
      const lower = event.key.toLowerCase();
      if (lower === "t" && event.shiftKey) {
        if (closedPaths.length > 0) {
          event.preventDefault();
          reopenClosedTab();
        }
      } else if (lower === "t" && !event.shiftKey) {
        event.preventDefault();
        createTab();
      } else if (lower === "w" && tabs.length > 1) {
        event.preventDefault();
        requestCloseTab(activeTabId);
      } else if (event.key === "Tab" && tabs.length > 1) {
        event.preventDefault();
        const index = tabs.findIndex((tab) => tab.id === activeTabId);
        const next =
          tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
        selectTab(next.id);
      } else if (
        !event.shiftKey &&
        /^[1-9]$/.test(event.key) &&
        tabs.length > 1
      ) {
        const digit = Number(event.key);
        const target =
          digit === 9 ? tabs[tabs.length - 1] : tabs[digit - 1];
        if (target && target.id !== activeTabId) {
          event.preventDefault();
          selectTab(target.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeAccount, activeTabId, closedPaths, navigate, tabs]);

  useEffect(() => {
    applyThemeToDocument(theme);
    if (theme !== "system" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyThemeToDocument("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [accountsResult, activeResult, lastSyncResult] = await Promise.allSettled([
        authApi.listAccounts(),
        authApi.getActiveAccount(),
        notifApi.getLastSyncAt(),
      ]);
      if (!mounted) return;

      if (accountsResult.status === "fulfilled") {
        setAccounts(accountsResult.value);
      }
      if (activeResult.status === "fulfilled") {
        setActiveAccount(activeResult.value);
      }

      const lastSync = lastSyncResult.status === "fulfilled" ? lastSyncResult.value : null;
      const startupError = [accountsResult, activeResult, lastSyncResult]
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason)))
        .filter(Boolean)
        .join("; ");
      setSyncStatus({ syncing: false, last_sync_at: lastSync, error: startupError || null });
      setAuthChecked(true);
    })();

    const unlistenOAuthComplete = listen<AccountRecord>("oauth:complete", async (ev) => {
      setOAuthError(null);
      setOAuthStatus(null);
      const list = await authApi.listAccounts();
      setAccounts(list);
      setActiveAccount(ev.payload);
      queryClient.clear();
      navigateRef.current("/", { replace: true });
      notifApi.pollNow().catch(() => {});
    });

    const unlistenOAuthError = listen<string>("oauth:error", (ev) => {
      setOAuthStatus(null);
      setOAuthError(ev.payload || "OAuth sign-in failed.");
    });

    const unlistenOAuthStatus = listen<string>("oauth:status", (ev) => {
      setOAuthError(null);
      setOAuthStatus(ev.payload);
    });

    const unlistenOAuthCancelled = listen("oauth:cancelled", () => {
      setOAuthStatus(null);
    });

    const unlistenNotif = listen<NotificationItem[]>("notif:new", (ev) => {
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      pushToasts(ev.payload);
    });

    const unlistenSync = listen<SyncStatusEvent>("sync:status", (ev) => {
      setSyncStatus(ev.payload);
    });

    return () => {
      mounted = false;
      unlistenOAuthComplete.then((fn) => fn());
      unlistenOAuthError.then((fn) => fn());
      unlistenOAuthStatus.then((fn) => fn());
      unlistenOAuthCancelled.then((fn) => fn());
      unlistenNotif.then((fn) => fn());
      unlistenSync.then((fn) => fn());
    };
  }, [
    pushToasts,
    queryClient,
    setAccounts,
    setActiveAccount,
    setAuthChecked,
    setOAuthError,
    setOAuthStatus,
    setSyncStatus,
  ]);

  const titleBarProps = {
    tabs: activeAccount ? displayTabs : [],
    activeTabId,
    canReopenClosed: closedPaths.length > 0,
    onSelectTab: selectTab,
    onCreateTab: () => createTab("/"),
    onCloseTab: requestCloseTab,
    onDuplicateTab: duplicateTab,
    onCloseOtherTabs: requestCloseOtherTabs,
    onCloseTabsToRight: requestCloseTabsToRight,
    onReopenClosedTab: reopenClosedTab,
    onReorderTabs: reorderTabs,
  };

  if (!authChecked) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-canvas-bg">
        <WindowTitleBar {...titleBarProps} />
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Spinner label="Starting Canvas Desktop..." />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas-bg">
      {!isWindowFullscreen && <WindowTitleBar {...titleBarProps} />}
      <div
        id="workspace-active-panel"
        className="min-h-0 flex-1 overflow-hidden"
        role="tabpanel"
        aria-label={
          displayTabs.find((tab) => tab.id === activeTabId)?.title ?? "Workspace"
        }
      >
        <Outlet />
      </div>
      <ConfirmDialog
        open={pendingTabAction !== null}
        onCancel={() => setPendingTabAction(null)}
        onConfirm={() => {
          const action = pendingTabAction;
          setPendingTabAction(null);
          if (action?.type === "close") finishCloseTab(action.tabId);
          if (action?.type === "closeOthers") finishCloseOtherTabs(action.tabId);
          if (action?.type === "closeRight") finishCloseTabsToRight(action.tabId);
          if (action?.type === "switch") finishSelectTab(action.tabId);
          if (action?.type === "create") finishCreateTab(action.path ?? "/");
          if (action?.type === "duplicate") finishDuplicateTab(action.tabId);
          if (action?.type === "reopen") finishReopenClosedTab();
        }}
        title="Leave tab with unsaved work?"
        description="This tab has unsaved changes or an active quiz attempt. Leaving it may lose work."
        confirmLabel="Leave anyway"
        cancelLabel="Stay on tab"
        destructive
      />
    </div>
  );
};

const ProtectedShell: React.FC = () => {
  const activeAccount = useAppStore((s) => s.activeAccount);
  return activeAccount ? <AppShell /> : <Navigate to="/login" replace />;
};

export function createAppRoutes(): RouteObject[] {
  return [
    {
      element: <AppRootLayout />,
      children: [
        { path: "/login", element: <LoginPage /> },
        {
          path: "/",
          element: <ProtectedShell />,
          children: [
            { index: true, element: <DashboardPage /> },
            { path: "deadlines", element: <AllAssignmentsPage /> },
            { path: "assignments", element: <Navigate to="/deadlines" replace /> },
            { path: "calendar", element: <CalendarPage /> },
            { path: "inbox", element: <InboxPage /> },
            { path: "notifications", element: <NotificationsPage /> },
            { path: "settings", element: <SettingsPage /> },
            {
              path: "courses/:courseId",
              element: <CourseLayout />,
              children: [
                { index: true, element: <HomeView /> },
                { path: "announcements", element: <AnnouncementsView /> },
                { path: "modules", element: <ModulesView /> },
                { path: "assignments", element: <AssignmentsView /> },
                { path: "assignments/:assignmentId", element: <AssignmentDetailView /> },
                { path: "grades", element: <GradesView /> },
                { path: "quizzes", element: <QuizzesView /> },
                { path: "quizzes/:quizId", element: <QuizTakerView /> },
                { path: "discussions", element: <DiscussionsView /> },
                { path: "discussions/:topicId", element: <DiscussionsView /> },
                { path: "files", element: <FilesView /> },
                { path: "annotations", element: <AnnotationsView /> },
                { path: "search", element: <FileSearchView /> },
                { path: "pages", element: <PagesView /> },
                { path: "pages/:pageSlug", element: <PagesView /> },
                { path: "syllabus", element: <SyllabusView /> },
                { path: "people", element: <PeopleView /> },
                { path: "website", element: <CourseWebsiteView /> },
                { path: "website/files", element: <WebsiteFilesView /> },
                { path: "website/:sectionId", element: <CourseWebsiteView /> },
              ],
            },
          ],
        },
        { path: "*", element: <Navigate to="/" replace /> },
      ],
    },
  ];
}

export default AppRootLayout;
