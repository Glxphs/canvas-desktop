import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CircleAlert,
  CirclePause,
  ExternalLink,
  FileSearch,
  FolderSync,
  Loader2,
  Palette,
  PanelLeft,
  WifiOff,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { fallbackCourseColor } from "@/lib/format";
import { loadCourseSyncConfig, loadCourseSyncLastRun } from "@/lib/localData";
import { describeCourseSync } from "@/lib/courseSyncStatus";
import { formatPrivateCourseName } from "@/lib/privacy";
import { runCourseSync } from "@/lib/courseSync";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { useAppStore } from "@/store/useAppStore";
import { CourseGlyph, formatSidebarCourseLabel } from "@/components/common/LinearGlyphs";
import { CourseSyncModal } from "@/components/course/CourseSyncModal";
import { CourseCompactStrip } from "@/components/layout/CourseSidebar";
import { PageHeader } from "@/components/layout/PageHeader";
import { useShell } from "@/components/layout/ShellContext";
import { CourseLayoutSkeleton, ErrorBanner } from "@/components/common/StateViews";

const SECTION_LABELS: Record<string, string> = {
  announcements: "Announcements",
  modules: "Modules",
  assignments: "Assignments",
  grades: "Grades",
  quizzes: "Quizzes",
  discussions: "Discussions",
  files: "Files",
  pages: "Pages",
  syllabus: "Syllabus",
  people: "People",
  website: "Course Website",
  annotations: "My annotations",
  search: "Search files",
};

export const CourseLayout: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { pathname } = useLocation();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const privacy = useAppStore((s) => s.privacy);
  const activeSync = useAppStore((s) => s.activeSyncCourses[cid]);
  const isOffline = useAppStore((s) => s.isOffline);
  // Bumped when a sync run finishes, so the persisted last-run record is re-read
  useAppStore((s) => s.syncManifestVersion);
  const { sidebarCollapsed, toggleSidebar, customizeActiveCourse } = useShell();
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const autoSyncedRef = useRef<string | null>(null);

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });
  const orderedCourseIds = (coursesQ.data ?? []).map((c) => c.id);

  const courseQ = useQuery({
    queryKey: ["course", cid],
    queryFn: () => canvasApi.getCourse(cid),
    enabled: Number.isFinite(cid),
  });

  const colorsQ = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const web = useCourseWebsite(cid, {
    course_code: courseQ.data?.course_code,
    name: courseQ.data?.name,
  });

  // Course-wide background auto-sync (once per course visit when enabled)
  useEffect(() => {
    const c = courseQ.data;
    if (!c) return;
    const key = `${accountId ?? "default"}:${c.id}`;
    if (autoSyncedRef.current === key) return;
    const cfg = loadCourseSyncConfig(accountId, c.id);
    if (!cfg.autoSync || !cfg.folderPath) return;
    autoSyncedRef.current = key;
    if (!useAppStore.getState().activeSyncCourses[c.id]) {
      runCourseSync({ accountId, course: c, config: cfg, silentIfNothingNew: true });
    }
  }, [accountId, courseQ.data]);

  if (courseQ.isLoading) {
    return <CourseLayoutSkeleton />;
  }
  if (courseQ.isError) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader title="Course" />
        <div className="p-6">
          <ErrorBanner error={courseQ.error} onRetry={() => courseQ.refetch()} />
        </div>
      </div>
    );
  }

  const course = courseQ.data!;
  const color =
    colorsQ.data?.custom_colors?.[`course_${cid}`] ?? fallbackCourseColor(cid);

  const subPath = pathname.replace(`/courses/${cid}`, "").replace(/^\/+/, "");
  const parts = subPath.split("/");
  const sectionKey = parts[0] || "";
  const websiteSectionId = sectionKey === "website" ? parts[1] : undefined;
  const websiteSectionTitle =
    websiteSectionId === "files"
      ? "Website Files"
      : websiteSectionId
        ? web.parsed?.sections.find((s) => s.id === websiteSectionId)?.title
        : undefined;
  const sectionLabel =
    websiteSectionTitle ?? SECTION_LABELS[sectionKey] ?? "Home";
  const syncView = describeCourseSync({
    folderPath: loadCourseSyncConfig(accountId, cid).folderPath,
    active: activeSync,
    lastRun: loadCourseSyncLastRun(accountId, cid),
    isOffline,
  });
  const syncToneText =
    syncView.tone === "urgent"
      ? "text-[var(--status-urgent-text,var(--status-urgent))]"
      : syncView.tone === "progress"
        ? "text-[var(--status-progress-text,var(--status-progress))]"
        : syncView.tone === "active"
          ? "text-[var(--accent-text)]"
          : "";

  const hideCourseName = privacy.enabled && privacy.blurCourses;
  const courseTitle = formatSidebarCourseLabel(course.course_code, course.name);
  const displayCourseLabel = formatPrivateCourseName(
    privacy,
    course.course_code || course.name,
    course.id,
    orderedCourseIds
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        glyph={
          <span className="course-header-crumb items-center">
            <CourseGlyph
              code={hideCourseName ? "C" : course.course_code}
              name={displayCourseLabel}
              color={color}
              size={24}
            />
          </span>
        }
        title={
          <>
            <Link
              to={`/courses/${cid}`}
              title={hideCourseName ? displayCourseLabel : course.name}
              className="course-header-crumb min-w-0 items-baseline gap-2 hover:text-[var(--accent-text)]"
            >
              <span className="shrink-0">
                {hideCourseName ? displayCourseLabel : courseTitle.primary}
              </span>
              {!hideCourseName && courseTitle.secondary && (
                <span className="truncate text-[14px] font-normal text-canvas-secondary">
                  {courseTitle.secondary}
                </span>
              )}
            </Link>
            <span className="course-header-section truncate">{sectionLabel}</span>
          </>
        }
        actions={
          <div className="flex items-center gap-1.5">
            <NavLink
              to={`/courses/${cid}/search`}
              title="Search inside this course's slides and PDFs"
              className="linear-ghost-btn bordered"
            >
              <FileSearch size={13} />
              <span className="btn-label">Search files</span>
            </NavLink>
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              title={syncView.detail}
              aria-label={`Offline sync: ${syncView.label}. ${syncView.detail}`}
              data-course-sync={syncView.kind}
              className="linear-ghost-btn bordered"
            >
              {syncView.kind === "scanning" ||
              syncView.kind === "syncing" ||
              syncView.kind === "stopping" ? (
                <Loader2 size={13} className={`animate-spin ${syncToneText}`} />
              ) : syncView.kind === "offline" ? (
                <WifiOff size={13} className={syncToneText} />
              ) : syncView.kind === "stopped" ? (
                <CirclePause size={13} className={syncToneText} />
              ) : syncView.kind === "failed" ? (
                <CircleAlert size={13} className={syncToneText} />
              ) : (
                <FolderSync size={13} />
              )}
              <span
                className={`btn-label tabular-nums ${
                  syncView.tone === "urgent" ? syncToneText : ""
                }`}
              >
                {syncView.label}
              </span>
              {syncView.kind === "synced" && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--status-done)]"
                />
              )}
            </button>
            {sidebarCollapsed && customizeActiveCourse && (
              <button
                type="button"
                onClick={customizeActiveCourse}
                title="Rename or recolour this course"
                aria-label="Customize course"
                className="linear-icon-btn"
              >
                <Palette size={15} />
              </button>
            )}
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                title="Show sections as a side panel ([)"
                aria-label="Show sections as a side panel"
                className="linear-icon-btn course-panel-toggle"
              >
                <PanelLeft size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                authApi
                  .openAppWindow(pathname, `${displayCourseLabel} · ${sectionLabel}`)
                  .catch(() => {})
              }
              title="Open in new window"
              aria-label="Open in new window"
              className="linear-icon-btn"
            >
              <ExternalLink size={14} />
            </button>
          </div>
        }
      />
      <CourseCompactStrip cid={cid} course={course} />
      <div key={cid} className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <Outlet context={{ course, color }} />
      </div>
      <CourseSyncModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        course={course}
      />
    </div>
  );
};
