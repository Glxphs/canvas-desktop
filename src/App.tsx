import React, { useEffect, useRef } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { authApi, notifApi } from "@/lib/canvasApi";
import { applyThemeToDocument, useAppStore } from "@/store/useAppStore";
import type { AccountRecord, NotificationItem, SyncStatusEvent } from "@/types/canvas";

import { Spinner } from "@/components/common/StateViews";
import { AppShell } from "@/components/layout/AppShell";
import { LoginPage } from "@/pages/LoginPage";
import { DashboardPage } from "@/pages/DashboardPage";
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
import { PagesView } from "@/pages/course/PagesView";
import { SyllabusView } from "@/pages/course/SyllabusView";
import { PeopleView } from "@/pages/course/PeopleView";

export const App: React.FC = () => {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const queryClient = useQueryClient();

  const theme = useAppStore((s) => s.theme);
  const authChecked = useAppStore((s) => s.authChecked);
  const activeAccount = useAppStore((s) => s.activeAccount);
  const setAuthChecked = useAppStore((s) => s.setAuthChecked);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const pushToasts = useAppStore((s) => s.pushToasts);
  const setOAuthStatus = useAppStore((s) => s.setOAuthStatus);
  const setOAuthError = useAppStore((s) => s.setOAuthError);

  useEffect(() => {
    applyThemeToDocument(theme);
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

  if (!authChecked) {
    return (
      <div className="flex h-screen items-center justify-center bg-canvas-bg">
        <Spinner label="Starting Canvas Desktop..." />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route
        path="/"
        element={activeAccount ? <AppShell /> : <Navigate to="/login" replace />}
      >
        <Route index element={<DashboardPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="inbox" element={<InboxPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="settings" element={<SettingsPage />} />

        <Route path="courses/:courseId" element={<CourseLayout />}>
          <Route index element={<HomeView />} />
          <Route path="announcements" element={<AnnouncementsView />} />
          <Route path="modules" element={<ModulesView />} />
          <Route path="assignments" element={<AssignmentsView />} />
          <Route path="assignments/:assignmentId" element={<AssignmentDetailView />} />
          <Route path="grades" element={<GradesView />} />
          <Route path="quizzes" element={<QuizzesView />} />
          <Route path="quizzes/:quizId" element={<QuizTakerView />} />
          <Route path="discussions" element={<DiscussionsView />} />
          <Route path="discussions/:topicId" element={<DiscussionsView />} />
          <Route path="files" element={<FilesView />} />
          <Route path="pages" element={<PagesView />} />
          <Route path="pages/:pageSlug" element={<PagesView />} />
          <Route path="syllabus" element={<SyllabusView />} />
          <Route path="people" element={<PeopleView />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

export default App;
