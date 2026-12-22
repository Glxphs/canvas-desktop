import type { CanvasTab } from "@/types/canvas";

export const SIDEBAR_WIDTH_KEY = "canvas-desktop-sidebar-width";
export const SIDEBAR_MIN_WIDTH = 184;
export const SIDEBAR_MAX_WIDTH = 340;
export const SIDEBAR_DEFAULT_WIDTH = 196;

export const INTERNAL_TAB_ROUTES: Record<string, string> = {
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

const SHORTCUT_PRIORITY = [
  "modules",
  "assignments",
  "grades",
  "announcements",
] as const;

export function clampSidebarWidth(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(num)));
}

export function loadSidebarWidth(): number {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
    if (raw === null || raw.trim() === "") return SIDEBAR_DEFAULT_WIDTH;
    return clampSidebarWidth(raw);
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

export function saveSidebarWidth(width: number): number {
  const clamped = clampSidebarWidth(width);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }
  return clamped;
}

export interface CourseNavLink {
  id: string;
  label: string;
  to: string;
  subPath: string;
  isHome: boolean;
}

export interface CourseExternalTool {
  id: string;
  label: string;
  url: string;
}

export interface CourseNavigationModel {
  allInternal: CourseNavLink[];
  shortcuts: CourseNavLink[];
  externalTools: CourseExternalTool[];
  usingLastKnown: boolean;
}

export function buildCourseNavigationModel(params: {
  courseId: number;
  tabs?: CanvasTab[];
  lastKnownTabs?: CanvasTab[];
  activeSubPath?: string;
}): CourseNavigationModel {
  const { courseId, tabs, lastKnownTabs, activeSubPath = "" } = params;
  const usingLastKnown = !tabs && Boolean(lastKnownTabs && lastKnownTabs.length > 0);
  const source = (tabs && tabs.length > 0 ? tabs : lastKnownTabs ?? [])
    .filter((t) => !t.hidden)
    .slice()
    .sort((a, b) => a.position - b.position);

  const seenRoutes = new Set<string>();
  const allInternal: CourseNavLink[] = [];
  const externalTools: CourseExternalTool[] = [];

  for (const t of source) {
    if (t.id in INTERNAL_TAB_ROUTES) {
      const subPath = INTERNAL_TAB_ROUTES[t.id];
      if (seenRoutes.has(subPath)) continue;
      seenRoutes.add(subPath);
      allInternal.push({
        id: t.id,
        label: t.label,
        to: subPath ? `/courses/${courseId}/${subPath}` : `/courses/${courseId}`,
        subPath,
        isHome: subPath === "",
      });
    } else if (t.type === "external" || t.full_url) {
      externalTools.push({
        id: t.id,
        label: t.label,
        url: t.full_url ?? t.html_url,
      });
    }
  }

  // Shortcuts exclude Home (the course row already links to Home)
  const candidates = allInternal.filter((item) => !item.isHome);
  const ordered: CourseNavLink[] = [];
  const usedIds = new Set<string>();

  for (const prefId of SHORTCUT_PRIORITY) {
    const match = candidates.find((c) => c.id === prefId);
    if (match && !usedIds.has(match.id)) {
      ordered.push(match);
      usedIds.add(match.id);
    }
  }
  for (const c of candidates) {
    if (!usedIds.has(c.id)) {
      ordered.push(c);
      usedIds.add(c.id);
    }
  }

  const shortcuts = ordered.slice(0, 4);

  // If active route matches a visible non-home internal tab outside the first 4, swap the 4th slot
  const normalizedActive = activeSubPath.replace(/^\/+/, "").split("/")[0] || "";
  if (normalizedActive) {
    const activeItem = candidates.find((c) => c.subPath === normalizedActive);
    if (activeItem && !shortcuts.some((s) => s.id === activeItem.id)) {
      if (shortcuts.length >= 4) {
        shortcuts[3] = activeItem;
      } else {
        shortcuts.push(activeItem);
      }
    }
  }

  return {
    allInternal,
    shortcuts,
    externalTools,
    usingLastKnown,
  };
}
