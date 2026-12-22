import {
  extractRawFileNameFromUrl,
  fallbackCourseColor,
  getFileDisplayMeta,
} from "@/lib/format";
import { formatPrivateCourseName, isCourseHidden } from "@/lib/privacy";
import type { PrivacySettings } from "@/store/useAppStore";
import type {
  CanvasAssignment,
  CanvasCourse,
  CanvasDiscussionTopic,
  CanvasPage,
  CanvasQuiz,
} from "@/types/canvas";

export interface WorkspaceTab {
  id: string;
  path: string;
  title: string;
}

export type WorkspaceTabKind =
  | "home"
  | "deadlines"
  | "calendar"
  | "inbox"
  | "notifications"
  | "settings"
  | "login"
  | "course";

export interface WorkspaceTabContext {
  courses?: CanvasCourse[];
  courseById?: Record<number, CanvasCourse | undefined>;
  customColors?: Record<string, string>;
  privacy?: PrivacySettings;
  orderedCourseIds?: number[];
  assignmentByKey?: Record<string, CanvasAssignment | undefined>;
  quizByKey?: Record<string, CanvasQuiz | undefined>;
  discussionByKey?: Record<string, CanvasDiscussionTopic | undefined>;
  pageByKey?: Record<string, CanvasPage | undefined>;
  activeFile?: {
    display_name?: string | null;
    filename?: string | null;
    url?: string | null;
    is_external?: boolean;
  } | null;
  activeWebPage?: {
    title?: string | null;
    url: string;
  } | null;
}

export interface WorkspaceTabMeta {
  kind: WorkspaceTabKind;
  title: string;
  tooltip: string;
  prefix?: string;
  detail: string;
  courseId?: number;
  courseCode?: string;
  courseName?: string;
  courseColor?: string;
  section?: string;
}

const ROUTE_META: Array<[RegExp, WorkspaceTabKind, string]> = [
  [/^\/login(?:\/|$)/, "login", "Sign in"],
  [/^\/$/, "home", "Dashboard"],
  [/^\/deadlines(?:\/|$)/, "deadlines", "Deadlines"],
  [/^\/calendar(?:\/|$)/, "calendar", "Calendar"],
  [/^\/inbox(?:\/|$)/, "inbox", "Inbox"],
  [/^\/notifications(?:\/|$)/, "notifications", "Notifications"],
  [/^\/settings(?:\/|$)/, "settings", "Settings"],
];

const SECTION_TITLES: Record<string, string> = {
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
  search: "Search files",
};

function humanizeSlug(slug: string): string {
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // keep raw slug if malformed URI component
  }
  return slug
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatCompactCourseCode(code?: string, name?: string): string {
  const source = `${code ?? ""} ${name ?? ""}`.trim();
  const match = source.match(/\b([A-Za-z]{2,5})\s*[-_]?\s*(\d{3,4}[A-Za-z]?)\b/);
  if (match) {
    return `${match[1].toUpperCase()} ${match[2].toUpperCase()}`;
  }
  return (code || name || "").trim();
}

export function resolveWorkspaceTabMeta(
  path: string,
  ctx?: WorkspaceTabContext,
): WorkspaceTabMeta {
  const applyPanelOverride = (base: WorkspaceTabMeta): WorkspaceTabMeta => {
    if (ctx?.activeFile) {
      const { primaryName, secondaryLabel } = getFileDisplayMeta(ctx.activeFile);
      const fileTooltipDetail = secondaryLabel
        ? `${primaryName} (${secondaryLabel})`
        : primaryName;
      if (base.prefix) {
        const title = `${base.prefix} · ${primaryName}`;
        const tooltipBase =
          base.courseName && base.courseName !== base.prefix
            ? base.courseName
            : base.prefix;
        return {
          ...base,
          detail: primaryName,
          title,
          tooltip: `${tooltipBase} — ${fileTooltipDetail}`,
        };
      }
      return {
        ...base,
        detail: primaryName,
        title: primaryName,
        tooltip: `${base.detail} — ${fileTooltipDetail}`,
      };
    }

    if (ctx?.activeWebPage) {
      const pageLabel =
        ctx.activeWebPage.title?.trim() ||
        extractRawFileNameFromUrl(ctx.activeWebPage.url) ||
        "Subpage";
      if (base.prefix) {
        const title = `${base.prefix} · ${pageLabel}`;
        const tooltipBase =
          base.courseName && base.courseName !== base.prefix
            ? base.courseName
            : base.prefix;
        return {
          ...base,
          detail: pageLabel,
          title,
          tooltip: `${tooltipBase} — ${pageLabel}`,
        };
      }
      return {
        ...base,
        detail: pageLabel,
        title: pageLabel,
        tooltip: `${base.detail} — ${pageLabel}`,
      };
    }

    return base;
  };

  const pathname = path.split(/[?#]/, 1)[0] || "/";
  const known = ROUTE_META.find(([pattern]) => pattern.test(pathname));
  if (known) {
    const [, kind, label] = known;
    return applyPanelOverride({
      kind,
      title: label,
      tooltip: label,
      detail: label,
    });
  }

  const courseMatch = pathname.match(/^\/courses\/([^/]+)(?:\/([^/]+)(?:\/(.+))?)?/);
  if (courseMatch) {
    const rawCid = courseMatch[1];
    const cid = Number(rawCid);
    const hasNumericCid = Number.isFinite(cid) && cid > 0;
    const section = courseMatch[2]?.toLowerCase();
    const subParam = courseMatch[3]?.replace(/\/+$/, "");

    const course =
      hasNumericCid
        ? ctx?.courseById?.[cid] ?? ctx?.courses?.find((c) => c.id === cid)
        : undefined;

    const hideCourses = ctx?.privacy ? isCourseHidden(ctx.privacy) : false;
    const orderedIds =
      ctx?.orderedCourseIds ?? (ctx?.courses ? ctx.courses.map((c) => c.id) : []);

    const privateAlias =
      hideCourses && hasNumericCid && ctx?.privacy
        ? formatPrivateCourseName(
            ctx.privacy,
            course?.name ?? `Course ${cid}`,
            cid,
            orderedIds,
          )
        : undefined;

    const courseCode = hideCourses
      ? privateAlias ?? `Course ${rawCid}`
      : course
        ? formatCompactCourseCode(course.course_code, course.name) ||
          course.name ||
          `Course ${rawCid}`
        : `Course ${rawCid}`;

    const courseFullName = hideCourses
      ? courseCode
      : course?.name || courseCode;

    const courseColor = hasNumericCid
      ? ctx?.customColors?.[`course_${cid}`] ?? fallbackCourseColor(cid)
      : undefined;

    let detail = "Home";
    let detailFull = "Home";

    if (section) {
      if (section === "assignments" && subParam) {
        const aid = subParam.split("/")[0];
        const assignment = hasNumericCid
          ? ctx?.assignmentByKey?.[`${cid}:${aid}`]
          : undefined;
        detail = assignment?.name?.trim() || `Assignment #${aid}`;
        detailFull = detail;
      } else if (section === "quizzes" && subParam) {
        const qid = subParam.split("/")[0];
        const quiz = hasNumericCid ? ctx?.quizByKey?.[`${cid}:${qid}`] : undefined;
        detail = quiz?.title?.trim() || `Quiz #${qid}`;
        detailFull = detail;
      } else if (section === "announcements" && subParam) {
        const tid = subParam.split("/")[0];
        const topic = hasNumericCid
          ? ctx?.discussionByKey?.[`${cid}:${tid}`]
          : undefined;
        detail = topic?.title?.trim() || "Announcement";
        detailFull = detail;
      } else if (section === "discussions" && subParam) {
        const tid = subParam.split("/")[0];
        const topic = hasNumericCid
          ? ctx?.discussionByKey?.[`${cid}:${tid}`]
          : undefined;
        detail = topic?.title?.trim() || "Discussion";
        detailFull = detail;
      } else if (section === "pages" && subParam) {
        const slug = subParam.split("/")[0];
        const page = hasNumericCid ? ctx?.pageByKey?.[`${cid}:${slug}`] : undefined;
        detail = page?.title?.trim() || humanizeSlug(slug) || "Page";
        detailFull = detail;
      } else if (section === "website") {
        if (subParam === "files") {
          detail = "Website Files";
          detailFull = "Website Files";
        } else if (subParam) {
          detail = humanizeSlug(subParam.split("/")[0]) || "Course Website";
          detailFull = `Course Website · ${detail}`;
        } else {
          detail = "Course Website";
          detailFull = "Course Website";
        }
      } else {
        detail = SECTION_TITLES[section] ?? humanizeSlug(section);
        detailFull = detail;
      }
    }

    const title = `${courseCode} · ${detail}`;
    const tooltip =
      courseFullName && courseFullName !== courseCode
        ? `${courseFullName} — ${detailFull}`
        : `${courseCode} — ${detailFull}`;

    return applyPanelOverride({
      kind: "course",
      title,
      tooltip,
      prefix: courseCode,
      detail,
      courseId: hasNumericCid ? cid : undefined,
      courseCode,
      courseName: courseFullName,
      courseColor,
      section: section || "home",
    });
  }

  return applyPanelOverride({
    kind: "home",
    title: "Canvas Desktop",
    tooltip: "Canvas Desktop",
    detail: "Canvas Desktop",
  });
}

export function getWorkspaceTabTitle(
  path: string,
  ctx?: WorkspaceTabContext,
): string {
  return resolveWorkspaceTabMeta(path, ctx).title;
}

export function createWorkspaceTab(
  path = "/",
  id: string = crypto.randomUUID(),
  ctx?: WorkspaceTabContext,
): WorkspaceTab {
  return { id, path, title: getWorkspaceTabTitle(path, ctx) };
}

export function updateWorkspaceTabPath(
  tabs: WorkspaceTab[],
  tabId: string,
  path: string,
  ctx?: WorkspaceTabContext,
): WorkspaceTab[] {
  return tabs.map((tab) =>
    tab.id === tabId
      ? { ...tab, path, title: getWorkspaceTabTitle(path, ctx) }
      : tab,
  );
}

export function closeWorkspaceTab(tabs: WorkspaceTab[], tabId: string): WorkspaceTab[] {
  if (tabs.length <= 1) return tabs;
  return tabs.filter((tab) => tab.id !== tabId);
}

export function closeOtherWorkspaceTabs(
  tabs: WorkspaceTab[],
  keepTabId: string,
): WorkspaceTab[] {
  if (tabs.length <= 1) return tabs;
  const kept = tabs.find((tab) => tab.id === keepTabId);
  return kept ? [kept] : tabs;
}

export function closeRightWorkspaceTabs(
  tabs: WorkspaceTab[],
  tabId: string,
): WorkspaceTab[] {
  const index = tabs.findIndex((tab) => tab.id === tabId);
  if (index === -1 || index >= tabs.length - 1) return tabs;
  return tabs.slice(0, index + 1);
}

export function duplicateWorkspaceTab(
  tabs: WorkspaceTab[],
  tabId: string,
  newId: string = crypto.randomUUID(),
  ctx?: WorkspaceTabContext,
): { tabs: WorkspaceTab[]; created: WorkspaceTab | null } {
  const index = tabs.findIndex((tab) => tab.id === tabId);
  if (index === -1) return { tabs, created: null };
  const source = tabs[index];
  const created = createWorkspaceTab(source.path, newId, ctx);
  const next = [...tabs.slice(0, index + 1), created, ...tabs.slice(index + 1)];
  return { tabs: next, created };
}

export function reorderWorkspaceTabs(
  tabs: WorkspaceTab[],
  fromId: string,
  toId: string,
): WorkspaceTab[] {
  if (fromId === toId) return tabs;
  const fromIndex = tabs.findIndex((t) => t.id === fromId);
  const toIndex = tabs.findIndex((t) => t.id === toId);
  if (fromIndex === -1 || toIndex === -1) return tabs;
  const next = [...tabs];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
