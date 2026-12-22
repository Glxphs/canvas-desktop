import React, { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  ClipboardList,
  ExternalLink,
  FilePen,
  FileSearch,
  FileText,
  FolderOpen,
  Globe,
  GraduationCap,
  HelpCircle,
  Home,
  Layers,
  Lock,
  Megaphone,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  RefreshCw,
  ScrollText,
  Users,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { buildCourseNavigationModel } from "@/lib/courseNavigation";
import {
  clearCourseSectionPath,
  isListDetailSection,
  parseCourseSectionRoute,
  resolveCourseSectionTarget,
} from "@/lib/workspaceMemory";
import { fallbackCourseColor } from "@/lib/format";
import { formatPrivateCourseName } from "@/lib/privacy";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { useAppStore } from "@/store/useAppStore";
import { useAnnotatedPdfs } from "@/hooks/useAnnotatedPdfs";
import { CourseGlyph, formatSidebarCourseLabel } from "@/components/common/LinearGlyphs";
import type { CanvasCourse, CanvasTab } from "@/types/canvas";

const TAB_ICONS: Record<string, React.ReactNode> = {
  home: <Home size={13} className="shrink-0 opacity-75" />,
  announcements: <Megaphone size={13} className="shrink-0 opacity-75" />,
  modules: <Layers size={13} className="shrink-0 opacity-75" />,
  assignments: <ClipboardList size={13} className="shrink-0 opacity-75" />,
  grades: <GraduationCap size={13} className="shrink-0 opacity-75" />,
  quizzes: <HelpCircle size={13} className="shrink-0 opacity-75" />,
  discussions: <MessageSquare size={13} className="shrink-0 opacity-75" />,
  files: <FolderOpen size={13} className="shrink-0 opacity-75" />,
  pages: <FileText size={13} className="shrink-0 opacity-75" />,
  syllabus: <ScrollText size={13} className="shrink-0 opacity-75" />,
  people: <Users size={13} className="shrink-0 opacity-75" />,
};

export function stripLeadingCourseCode(code: string | undefined, name: string | undefined): string {
  if (!code || !name || name === code) return "";
  const escaped = code.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = name.replace(new RegExp(`^${escaped}\\s*[:\\-–—·]?\\s*`, "i"), "").trim();
  return stripped || name;
}

async function launchExternalTool(cid: number, url: string, label: string) {
  try {
    const launch = await canvasApi.getSessionlessLaunch(cid, url);
    await authApi.openAuthenticatedWindow(launch.url || url, label);
  } catch {
    await authApi.openAuthenticatedWindow(url, label);
  }
}

export const CourseSidebar: React.FC<{
  cid: number;
  course?: CanvasCourse;
  color?: string;
  orderedCourseIds: number[];
  onCollapse: () => void;
  onCustomize?: () => void;
}> = ({ cid, course, color, orderedCourseIds, onCollapse, onCustomize }) => {
  const { pathname } = useLocation();
  const privacy = useAppStore((s) => s.privacy);
  const hideCourse = privacy.enabled && privacy.blurCourses;
  const lastKnownTabsRef = useRef<Record<number, CanvasTab[]>>({});

  const tabsQ = useQuery({
    queryKey: ["course-tabs", cid],
    queryFn: () => canvasApi.getCourseTabs(cid),
    enabled: Number.isFinite(cid),
    staleTime: 5 * 60 * 1000,
  });

  if (tabsQ.data && tabsQ.data.length > 0) {
    lastKnownTabsRef.current[cid] = tabsQ.data;
  }

  const web = useCourseWebsite(cid, {
    course_code: course?.course_code,
    name: course?.name,
  });

  const activeSubPath = pathname.startsWith(`/courses/${cid}`)
    ? pathname.slice(`/courses/${cid}`.length)
    : "";

  const annotatedCount = useAnnotatedPdfs(cid).records.length;
  const model = buildCourseNavigationModel({
    courseId: cid,
    tabs: tabsQ.data,
    lastKnownTabs: lastKnownTabsRef.current[cid],
    activeSubPath,
  });

  const resolvedColor = color ?? fallbackCourseColor(cid);
  const alias = formatPrivateCourseName(
    privacy,
    course?.name ?? `Course ${cid}`,
    cid,
    orderedCourseIds
  );
  const headerPrimary = hideCourse
    ? alias
    : course
      ? formatSidebarCourseLabel(course.course_code, course.name).primary
      : `Course ${cid}`;
  const headerSecondary = !hideCourse
    ? course?.term?.name || stripLeadingCourseCode(course?.course_code, course?.name)
    : "";
  const headerFullTitle = !hideCourse
    ? stripLeadingCourseCode(course?.course_code, course?.name) || headerPrimary
    : alias;

  return (
    <div
      aria-label={`${headerPrimary} pages`}
      className="course-sidebar"
    >
      {/* Course Header */}
      <div className="course-sidebar-header">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <CourseGlyph
            code={hideCourse ? "C" : course?.course_code}
            name={alias}
            color={resolvedColor}
            size={22}
          />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[13px] font-bold tracking-tight text-canvas-text" title={headerFullTitle}>
              {headerPrimary}
            </div>
            {headerSecondary && (
              <div className="truncate text-[11.5px] text-canvas-muted" title={headerFullTitle}>
                {headerSecondary}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onCustomize && (
            <button
              type="button"
              onClick={onCustomize}
              title={`Customize ${headerPrimary}`}
              aria-label={`Customize ${headerPrimary}`}
              className="linear-icon-btn h-7 w-7 shrink-0"
            >
              <MoreHorizontal size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onCollapse}
            title="Show sections as tabs ([)"
            aria-label="Show sections as tabs"
            className="linear-icon-btn h-7 w-7 shrink-0"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {/* Scrollable Course Sections */}
      <nav aria-label="Course pages" className="course-sidebar-scroll">
        {/* Canvas Tabs */}
        <div className="course-sidebar-group-label">
          <span>Course</span>
        </div>

        {tabsQ.isLoading && !tabsQ.data && !lastKnownTabsRef.current[cid] ? (
          <div className="space-y-1 py-1">
            {[68, 82, 60, 74, 56, 70].map((w, idx) => (
              <div key={idx} className="flex h-[28px] items-center px-2">
                <div
                  className="h-2.5 animate-pulse rounded bg-[var(--bg-badge)]"
                  style={{ width: `${w}%` }}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-0.5">
            {(() => {
              const coreIds = new Set([
                "home",
                "announcements",
                "modules",
                "assignments",
                "quizzes",
                "grades",
                "files",
              ]);
              const coreTabs = model.allInternal.filter((t) => coreIds.has(t.id));
              const extraTabs = model.allInternal.filter((t) => !coreIds.has(t.id));
              const renderTab = (tab: (typeof model.allInternal)[number]) => {
                const target = resolveCourseSectionTarget(cid, tab.id, tab.to, pathname);
                const cur = parseCourseSectionRoute(pathname);
                const clickingDetailBackToList =
                  cur?.courseId === cid &&
                  cur.section === tab.id.toLowerCase() &&
                  cur.hasDetail &&
                  isListDetailSection(tab.id);
                return (
                  <NavLink
                    key={tab.id}
                    to={target}
                    end={tab.isHome}
                    onClick={() => {
                      if (clickingDetailBackToList) {
                        clearCourseSectionPath(cid, tab.id);
                      }
                    }}
                    className="course-sidebar-item"
                  >
                    {TAB_ICONS[tab.id] ?? (
                      <BookOpen size={13} className="shrink-0 opacity-75" />
                    )}
                    <span className="truncate">{tab.label}</span>
                  </NavLink>
                );
              };
              return (
                <>
                  {coreTabs.map(renderTab)}
                  {coreTabs.length > 0 && extraTabs.length > 0 && (
                    <div
                      role="separator"
                      className="my-1.5 border-t border-canvas-border"
                    />
                  )}
                  {extraTabs.map(renderTab)}
                </>
              );
            })()}
            <NavLink to={`/courses/${cid}/search`} className="course-sidebar-item">
              <FileSearch size={13} className="shrink-0 opacity-75" />
              <span className="truncate">Search files</span>
            </NavLink>
            {annotatedCount > 0 && (
              <NavLink to={`/courses/${cid}/annotations`} className="course-sidebar-item">
                <FilePen size={13} className="shrink-0 opacity-75" />
                <span className="truncate">My annotations</span>
                <span className="ml-auto text-[11px] text-canvas-muted tabular-nums">
                  {annotatedCount}
                </span>
              </NavLink>
            )}

            {tabsQ.isError && (
              <button
                type="button"
                onClick={() => tabsQ.refetch()}
                className="course-sidebar-item justify-between text-[var(--status-urgent-text,var(--status-urgent))]"
              >
                <span className="truncate">Retry sections</span>
                <RefreshCw size={12} className="shrink-0" />
              </button>
            )}
          </div>
        )}

        {/* External Course Website Sections */}
        <div className="mt-4 border-t border-canvas-border pt-3">
          <div className="course-sidebar-group-label">
            <span>Website</span>
            {web.config && (
              <NavLink
                to={`/courses/${cid}/website`}
                end
                title="Manage course website sections"
                className="text-[11px] font-medium tracking-normal normal-case text-canvas-muted transition-colors hover:text-canvas-text"
              >
                Manage
              </NavLink>
            )}
          </div>

          <div className="space-y-0.5">
            {!web.config ? (
              <NavLink
                to={`/courses/${cid}/website`}
                end
                className="course-sidebar-item"
              >
                <Globe size={13} className="shrink-0 opacity-75" />
                <span className="truncate">Link course website</span>
              </NavLink>
            ) : web.authRequired ? (
              <NavLink
                to={`/courses/${cid}/website`}
                end
                className="course-sidebar-item text-[var(--accent-text)]"
              >
                <Lock size={13} className="shrink-0" />
                <span className="truncate">Sign in to website</span>
              </NavLink>
            ) : web.isLoading && !web.parsed ? (
              <div className="space-y-1 py-0.5">
                {[70, 56, 64].map((w, i) => (
                  <div key={i} className="flex h-[26px] items-center px-2">
                    <div
                      className="h-2 animate-pulse rounded bg-[var(--bg-badge)]"
                      style={{ width: `${w}%` }}
                    />
                  </div>
                ))}
              </div>
            ) : web.additionalSections.length > 0 ||
              (web.parsed?.allFiles.length ?? 0) > 0 ? (
              <>
                {(web.parsed?.allFiles.length ?? 0) > 0 && (
                  <NavLink
                    to={`/courses/${cid}/website/files`}
                    className="course-sidebar-item justify-between"
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      <FolderOpen size={13} className="shrink-0 opacity-75" />
                      <span className="truncate font-medium">All Files</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-canvas-muted tabular-nums">
                      {web.parsed!.allFiles.length}
                    </span>
                  </NavLink>
                )}
                {web.additionalSections.map((sec) => (
                  <NavLink
                    key={sec.id}
                    to={`/courses/${cid}/website/${sec.id}`}
                    className="course-sidebar-item justify-between"
                  >
                    <span className="truncate">{sec.title}</span>
                    {sec.files.length > 0 && (
                      <span className="shrink-0 font-mono text-[11px] text-canvas-muted tabular-nums">
                        {sec.files.length}
                      </span>
                    )}
                  </NavLink>
                ))}
              </>
            ) : (
              <NavLink
                to={`/courses/${cid}/website`}
                end
                className="course-sidebar-item"
              >
                <Globe size={13} className="shrink-0 opacity-75" />
                <span className="truncate">Course Website</span>
              </NavLink>
            )}
          </div>
        </div>

        {/* External LTI Tools */}
        {model.externalTools.length > 0 && (
          <div className="mt-4 border-t border-canvas-border pt-3">
            <div className="course-sidebar-group-label">
              <span>Tools</span>
            </div>
            <div className="space-y-0.5">
              {model.externalTools.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => launchExternalTool(cid, tool.url, tool.label)}
                  className="course-sidebar-item justify-between"
                >
                  <span className="truncate">{tool.label}</span>
                  <ExternalLink size={11} className="shrink-0 opacity-65" />
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>
    </div>
  );
};

interface CourseTabEntry {
  key: string;
  label: string;
  to?: string;
  end?: boolean;
  onClick?: () => void;
  external?: boolean;
}

const CORE_TAB_ORDER = [
  "home",
  "announcements",
  "modules",
  "assignments",
  "grades",
  "quizzes",
  "files",
  "syllabus",
  "discussions",
  "people",
  "pages",
];

/**
 * Course section tabs. Every section is always one click away: when they do not
 * fit on one line they wrap. The course website's own sections get a second row
 * that only shows while the website is open.
 */
export const CourseCompactStrip: React.FC<{
  cid: number;
  course?: CanvasCourse;
}> = ({ cid, course }) => {
  const { pathname } = useLocation();
  const tabsQ = useQuery({
    queryKey: ["course-tabs", cid],
    queryFn: () => canvasApi.getCourseTabs(cid),
    enabled: Number.isFinite(cid),
    staleTime: 5 * 60 * 1000,
  });

  const web = useCourseWebsite(cid, {
    course_code: course?.course_code,
    name: course?.name,
  });

  const annotatedCount = useAnnotatedPdfs(cid).records.length;
  const model = buildCourseNavigationModel({
    courseId: cid,
    tabs: tabsQ.data,
    activeSubPath: pathname.startsWith(`/courses/${cid}`)
      ? pathname.slice(`/courses/${cid}`.length)
      : "",
  });

  const rank = (id: string) => {
    const idx = CORE_TAB_ORDER.indexOf(id);
    return idx === -1 ? CORE_TAB_ORDER.length : idx;
  };
  const cur = parseCourseSectionRoute(pathname);

  const entries: CourseTabEntry[] = [
    ...model.allInternal
      .slice()
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((tab) => ({
        key: tab.id,
        label: tab.label,
        to: resolveCourseSectionTarget(cid, tab.id, tab.to, pathname),
        end: tab.isHome,
        onClick:
          cur?.courseId === cid &&
          cur.section === tab.id.toLowerCase() &&
          cur.hasDetail &&
          isListDetailSection(tab.id)
            ? () => clearCourseSectionPath(cid, tab.id)
            : undefined,
      })),
    { key: "website", label: "Website", to: `/courses/${cid}/website` },
    ...(annotatedCount > 0
      ? [{ key: "annotations", label: "My annotations", to: `/courses/${cid}/annotations` }]
      : []),
    ...model.externalTools.map((tool) => ({
      key: `tool-${tool.id}`,
      label: tool.label,
      external: true,
      onClick: () => void launchExternalTool(cid, tool.url, tool.label),
    })),
  ];

  const websiteEntries: CourseTabEntry[] =
    pathname.startsWith(`/courses/${cid}/website`) && web.parsed
      ? [
          { key: "website-home", label: "Overview", to: `/courses/${cid}/website`, end: true },
          ...(web.parsed.allFiles.length > 0
            ? [{ key: "website-files", label: "All files", to: `/courses/${cid}/website/files` }]
            : []),
          ...web.additionalSections.map((sec) => ({
            key: `website-${sec.id}`,
            label: sec.title,
            to: `/courses/${cid}/website/${sec.id}`,
          })),
        ]
      : [];

  const rowRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    rowRef.current
      ?.querySelector(".active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname, entries.length]);

  const renderEntry = (entry: CourseTabEntry, className: string) =>
    entry.to ? (
      <NavLink
        key={entry.key}
        to={entry.to}
        end={entry.end}
        onClick={entry.onClick}
        className={className}
      >
        <span className="truncate">{entry.label}</span>
      </NavLink>
    ) : (
      <button key={entry.key} type="button" onClick={entry.onClick} className={className}>
        <span className="truncate">{entry.label}</span>
        <ExternalLink size={12} className="shrink-0 opacity-65" />
      </button>
    );

  return (
    <div className="course-compact-strip">
      <nav
        ref={rowRef}
        aria-label="Course pages"
        className="course-tab-row"
        onWheel={(e) => {
          // Only scrolls when the row is too narrow to wrap (see .course-tab-row)
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {tabsQ.isError && !tabsQ.data && (
          <button type="button" onClick={() => tabsQ.refetch()} className="course-compact-pill">
            <RefreshCw size={12} />
            <span>Retry sections</span>
          </button>
        )}
        {entries.map((entry) => renderEntry(entry, "course-compact-pill"))}
      </nav>
      {websiteEntries.length > 1 && (
        <nav aria-label="Course website sections" className="course-subtab-row">
          {websiteEntries.map((entry) => renderEntry(entry, "course-subtab"))}
        </nav>
      )}
    </div>
  );
};
