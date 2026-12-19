import React from "react";
import { NavLink, Outlet, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { fallbackCourseColor } from "@/lib/format";
import { ErrorBanner, Spinner } from "@/components/common/StateViews";

const INTERNAL_TAB_ROUTES: Record<string, string> = {
  home: "",
  announcements: "announcements",
  assignments: "assignments",
  discussions: "discussions",
  grades: "grades",
  people: "people",
  pages: "pages",
  files: "files",
  syllabus: "syllabus",
  quizzes: "quizzes",
  modules: "modules",
};

export const CourseLayout: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);

  const courseQ = useQuery({
    queryKey: ["course", cid],
    queryFn: () => canvasApi.getCourse(cid),
    enabled: Number.isFinite(cid),
  });

  const tabsQ = useQuery({
    queryKey: ["course-tabs", cid],
    queryFn: () => canvasApi.getCourseTabs(cid),
    enabled: Number.isFinite(cid),
  });

  const colorsQ = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  if (courseQ.isLoading) return <Spinner label="Loading course..." />;
  if (courseQ.isError) return <div className="p-6"><ErrorBanner error={courseQ.error} /></div>;

  const course = courseQ.data!;
  const color = colorsQ.data?.custom_colors?.[`course_${cid}`] ?? fallbackCourseColor(cid);

  const tabs = (tabsQ.data ?? [])
    .filter((t) => !t.hidden)
    .sort((a, b) => a.position - b.position);

  const visibleInternal = tabs.filter((t) => t.id in INTERNAL_TAB_ROUTES);
  const externalTabs = tabs.filter(
    (t) => !(t.id in INTERNAL_TAB_ROUTES) && (t.type === "external" || t.full_url)
  );

  // Fallback tab list if tabs endpoint fails or returns empty
  const fallbackTabs = [
    { id: "home", label: "Home" },
    { id: "announcements", label: "Announcements" },
    { id: "modules", label: "Modules" },
    { id: "assignments", label: "Assignments" },
    { id: "grades", label: "Grades" },
    { id: "quizzes", label: "Quizzes" },
    { id: "discussions", label: "Discussions" },
    { id: "files", label: "Files" },
    { id: "pages", label: "Pages" },
    { id: "syllabus", label: "Syllabus" },
    { id: "people", label: "People" },
  ];

  const navTabs = visibleInternal.length > 0 ? visibleInternal : fallbackTabs;

  const tabLinkCls = ({ isActive }: { isActive: boolean }) =>
    `block rounded-lg px-3 py-2 text-sm transition ${
      isActive
        ? "bg-canvas-primary/10 font-semibold text-canvas-primary"
        : "text-canvas-muted hover:bg-canvas-surface-alt hover:text-canvas-text"
    }`;

  return (
    <div className="flex h-full flex-col">
      {/* Course Banner */}
      <div
        className="flex shrink-0 items-center justify-between border-b border-canvas-border bg-canvas-surface px-6 py-3"
        style={{ borderTop: `3px solid ${color}` }}
      >
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold uppercase tracking-wide" style={{ color }}>
            {course.course_code}
            {course.term?.name ? ` • ${course.term.name}` : ""}
          </div>
          <h1 className="truncate text-lg font-bold text-canvas-text">{course.name}</h1>
        </div>
      </div>

      {/* Course Navigation + Content */}
      <div className="flex min-h-0 flex-1">
        <nav className="w-48 shrink-0 overflow-y-auto border-r border-canvas-border bg-canvas-surface p-2.5">
          <div className="space-y-0.5">
            {navTabs.map((tab) => {
              const sub = INTERNAL_TAB_ROUTES[tab.id] ?? "";
              const to = sub ? `/courses/${cid}/${sub}` : `/courses/${cid}`;
              return (
                <NavLink
                  key={tab.id}
                  to={to}
                  end={sub === ""}
                  className={tabLinkCls}
                >
                  {tab.label}
                </NavLink>
              );
            })}
          </div>

          {externalTabs.length > 0 && (
            <div className="mt-4 border-t border-canvas-border pt-3">
              <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-canvas-muted">
                External Tools
              </div>
              {externalTabs.map((t) => (
                <button
                  key={t.id}
                  onClick={async () => {
                    const url = t.full_url ?? t.html_url;
                    try {
                      const launch = await canvasApi.getSessionlessLaunch(cid, url);
                      await authApi.openAuthenticatedWindow(launch.url || url, t.label);
                    } catch {
                      await authApi.openAuthenticatedWindow(url, t.label);
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs text-canvas-muted hover:bg-canvas-surface-alt hover:text-canvas-text"
                >
                  <span className="truncate">{t.label}</span>
                  <ExternalLink size={12} className="shrink-0" />
                </button>
              ))}
            </div>
          )}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto">
          <Outlet context={{ course, color }} />
        </div>
      </div>
    </div>
  );
};
