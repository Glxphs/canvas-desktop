/**
 * Preserves scroll positions across workspace tabs & route switches, PDF viewer
 * camera state across tab switches, and the last opened item inside each course
 * section (Pages, Assignments, Discussions, Quizzes, Announcements, Website).
 */

export interface ScrollPosition {
  top: number;
  left: number;
}

export type ScrollSnapshot = Record<string, ScrollPosition>;

export interface ParsedCourseSectionRoute {
  courseId: number;
  section: string;
  hasDetail: boolean;
}

/** Sections that remember their opened sub-route when leaving & returning. */
const REMEMBERED_DETAIL_SECTIONS = new Set([
  "pages",
  "assignments",
  "discussions",
  "quizzes",
  "website",
]);

/** Sections that have a dedicated list view distinct from a detail view. */
const LIST_AND_DETAIL_SECTIONS = new Set(["assignments", "quizzes"]);

const MEMORY_GLOBAL_KEY = "__canvasDesktopWorkspaceMemory__";
const SECTION_STORAGE_KEY = "canvas-desktop-course-section-memory";

interface MemoryStore {
  /** `${courseId}:${section}` -> full path including sub-route */
  sectionPaths: Record<string, string>;
  /** `${scope}:${courseId}` -> selected item id/slug (e.g. announcements, pages) */
  selectedItems: Record<string, string>;
  /** `${tabId}` -> latest scroll snapshot for that tab */
  tabScroll: Record<string, ScrollSnapshot>;
  /** `${tabId}::${path}` -> scroll snapshot per tab+route */
  tabRouteScroll: Record<string, ScrollSnapshot>;
  /** `${path}` -> latest scroll snapshot for that route (fallback) */
  routeScroll: Record<string, ScrollSnapshot>;
  /** `deckId` -> EmbedPDF StageViewState (page, scroll, zoom) */
  pdfViewStates: Record<string, unknown>;
}

function loadPersistedSections(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.sessionStorage.getItem(SECTION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function persistSections(map: Record<string, string>) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function getStore(): MemoryStore {
  const g = globalThis as Record<string, unknown>;
  if (!g[MEMORY_GLOBAL_KEY]) {
    g[MEMORY_GLOBAL_KEY] = {
      sectionPaths: loadPersistedSections(),
      selectedItems: {},
      tabScroll: {},
      tabRouteScroll: {},
      routeScroll: {},
      pdfViewStates: {},
    } satisfies MemoryStore;
  }
  return g[MEMORY_GLOBAL_KEY] as MemoryStore;
}

/** Parses `/courses/:cid/:section(/:subParam)?` into structured metadata. */
export function parseCourseSectionRoute(pathname: string): ParsedCourseSectionRoute | null {
  const clean = pathname.split(/[?#]/, 1)[0] || "";
  const match = clean.match(/^\/courses\/(\d+)\/([^/]+)(?:\/(.+))?$/);
  if (!match) return null;
  const courseId = Number(match[1]);
  if (!Number.isFinite(courseId) || courseId <= 0) return null;
  const section = match[2].toLowerCase();
  const rest = match[3]?.replace(/\/+$/, "") ?? "";
  return {
    courseId,
    section,
    hasDetail: rest.length > 0,
  };
}

/** Records the current path if it points to an opened item inside a course section. */
export function rememberCourseSectionPath(fullPath: string): void {
  const parsed = parseCourseSectionRoute(fullPath);
  if (!parsed || !parsed.hasDetail || !REMEMBERED_DETAIL_SECTIONS.has(parsed.section)) {
    return;
  }
  const store = getStore();
  const key = `${parsed.courseId}:${parsed.section}`;
  if (store.sectionPaths[key] !== fullPath) {
    store.sectionPaths[key] = fullPath;
    persistSections(store.sectionPaths);
  }
}

/** Clears the remembered sub-route for a course section (e.g. returning to Assignments list). */
export function clearCourseSectionPath(courseId: number, section: string): void {
  const store = getStore();
  const key = `${courseId}:${section.toLowerCase()}`;
  if (key in store.sectionPaths) {
    delete store.sectionPaths[key];
    persistSections(store.sectionPaths);
  }
}

export function getRememberedSectionPath(courseId: number, section: string): string | null {
  return getStore().sectionPaths[`${courseId}:${section.toLowerCase()}`] ?? null;
}

/**
 * Resolves where a course section link (Pages, Assignments, Discussions, Quizzes, Website)
 * should navigate:
 * - Coming from another section: restores the last opened page/assignment/etc.
 * - Already inside a list+detail section (e.g. Assignment Detail) and clicking that same
 *   section in the sidebar: returns to the list root (`fallbackTo`) so the user can get back.
 * - Already inside a master-detail section (`pages`, `discussions`): keeps the opened item.
 */
export function resolveCourseSectionTarget(
  courseId: number,
  section: string,
  fallbackTo: string,
  currentPathname: string
): string {
  const sec = section.toLowerCase();
  if (!REMEMBERED_DETAIL_SECTIONS.has(sec)) return fallbackTo;

  const current = parseCourseSectionRoute(currentPathname);
  const alreadyInThisSection = current?.courseId === courseId && current.section === sec;

  if (alreadyInThisSection) {
    if (LIST_AND_DETAIL_SECTIONS.has(sec) && current.hasDetail) {
      return fallbackTo;
    }
    // Master-detail sections (Pages, Discussions) stay on the currently opened item.
    if (current.hasDetail) {
      return currentPathname;
    }
  }

  return getRememberedSectionPath(courseId, sec) ?? fallbackTo;
}

export function isListDetailSection(section: string): boolean {
  return LIST_AND_DETAIL_SECTIONS.has(section.toLowerCase());
}

export function rememberSelectedItem(scope: string, courseId: number, itemId: string): void {
  if (!Number.isFinite(courseId) || !itemId) return;
  getStore().selectedItems[`${scope}:${courseId}`] = itemId;
}

export function getRememberedSelectedItem(scope: string, courseId: number): string | null {
  if (!Number.isFinite(courseId)) return null;
  return getStore().selectedItems[`${scope}:${courseId}`] ?? null;
}

// ---------------- Scroll Position Capture & Restoration ----------------

const NAMED_SCROLL_SELECTORS: Array<[string, string]> = [
  ["course-sidebar", ".course-sidebar-scroll"],
  ["reader-list", "#workspace-main .reader-list"],
  ["reader-pane", "#workspace-main .reader-pane"],
  ["linear-scroll", "#workspace-main .linear-scroll"],
  ["inbox-list", "#workspace-main .inbox-list"],
  ["inbox-thread", "#workspace-main .inbox-thread"],
];

function isScrollableElement(el: HTMLElement): boolean {
  if (el.scrollTop > 0 || el.scrollLeft > 0) return true;
  if (el.scrollHeight <= el.clientHeight + 2 && el.scrollWidth <= el.clientWidth + 2) {
    return false;
  }
  const style = window.getComputedStyle(el);
  return (
    style.overflowY === "auto" ||
    style.overflowY === "scroll" ||
    style.overflowX === "auto" ||
    style.overflowX === "scroll"
  );
}

function collectScrollTargets(root: ParentNode): Array<[string, HTMLElement]> {
  const result: Array<[string, HTMLElement]> = [];
  const seen = new Set<HTMLElement>();

  // 1. Explicit `data-scroll-key` markers (highest stability)
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-scroll-key]"))) {
    const key = el.dataset.scrollKey;
    if (key && !seen.has(el)) {
      seen.add(el);
      result.push([`key:${key}`, el]);
    }
  }

  // 2. Known semantic layout containers
  for (const [name, selector] of NAMED_SCROLL_SELECTORS) {
    const matches = Array.from(root.querySelectorAll<HTMLElement>(selector));
    matches.forEach((el, idx) => {
      if (!seen.has(el)) {
        seen.add(el);
        result.push([matches.length === 1 ? `sel:${name}` : `sel:${name}:${idx}`, el]);
      }
    });
  }

  // 3. Any other scrollable descendant inside `#workspace-main` (e.g. `.overflow-y-auto` panes)
  const main = root.querySelector("#workspace-main");
  if (main) {
    let anonIdx = 0;
    for (const el of Array.from(main.querySelectorAll<HTMLElement>("*"))) {
      if (seen.has(el)) continue;
      if (isScrollableElement(el)) {
        seen.add(el);
        result.push([`auto:${el.tagName.toLowerCase()}:${anonIdx++}`, el]);
      }
    }
  }

  return result;
}

export function captureWorkspaceScroll(root?: ParentNode | null): ScrollSnapshot {
  const container = root ?? (typeof document !== "undefined" ? document.getElementById("workspace-active-panel") : null);
  if (!container) return {};
  const snapshot: ScrollSnapshot = {};
  for (const [key, el] of collectScrollTargets(container)) {
    snapshot[key] = { top: el.scrollTop, left: el.scrollLeft };
  }
  return snapshot;
}

export function saveTabScroll(tabId: string, path: string, snapshot: ScrollSnapshot): void {
  const store = getStore();
  store.tabScroll[tabId] = snapshot;
  if (path) {
    store.tabRouteScroll[`${tabId}::${path}`] = snapshot;
    store.routeScroll[path] = snapshot;
  }
}

export function getTabScroll(tabId: string, path: string): ScrollSnapshot | null {
  const store = getStore();
  return (
    store.tabRouteScroll[`${tabId}::${path}`] ??
    store.tabScroll[tabId] ??
    store.routeScroll[path] ??
    null
  );
}

export function getRouteScroll(tabId: string, path: string): ScrollSnapshot | null {
  const store = getStore();
  return store.tabRouteScroll[`${tabId}::${path}`] ?? store.routeScroll[path] ?? null;
}

export function deleteTabScroll(tabId: string): void {
  const store = getStore();
  delete store.tabScroll[tabId];
  const prefix = `${tabId}::`;
  for (const key of Object.keys(store.tabRouteScroll)) {
    if (key.startsWith(prefix)) delete store.tabRouteScroll[key];
  }
}

export function cloneTabScroll(fromTabId: string, toTabId: string, path: string): void {
  const existing = getTabScroll(fromTabId, path);
  if (existing) {
    saveTabScroll(toTabId, path, { ...existing });
  }
}

export interface RestoreScrollOptions {
  root?: ParentNode | null;
  skipKey?: (key: string) => boolean;
}

/**
 * Restores a captured scroll snapshot across all matching scroll containers, retrying
 * briefly for async-rendered content and cancelling immediately on user scroll input.
 */
export function restoreWorkspaceScroll(
  snapshot: ScrollSnapshot | null | undefined,
  options?: RestoreScrollOptions
): () => void {
  if (!snapshot || Object.keys(snapshot).length === 0) return () => {};
  const container =
    options?.root ??
    (typeof document !== "undefined" ? document.getElementById("workspace-active-panel") : null);
  if (!container) return () => {};

  let cancelled = false;
  const timers: number[] = [];
  let rafId = 0;

  const stop = () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    for (const id of timers) window.clearTimeout(id);
    timers.length = 0;
    container.removeEventListener("wheel", stop, true);
    container.removeEventListener("pointerdown", stop, true);
    container.removeEventListener("touchstart", stop, true);
  };

  container.addEventListener("wheel", stop, { capture: true, passive: true });
  container.addEventListener("pointerdown", stop, { capture: true, passive: true });
  container.addEventListener("touchstart", stop, { capture: true, passive: true });

  const applyOnce = (): boolean => {
    if (cancelled) return true;
    const targets = collectScrollTargets(container);
    const byKey = new Map(targets);
    let allSettled = true;
    for (const [key, pos] of Object.entries(snapshot)) {
      if (options?.skipKey?.(key)) continue;
      const el = byKey.get(key);
      if (!el) {
        allSettled = false;
        continue;
      }
      el.scrollTop = pos.top;
      if (pos.top > 0 && Math.abs(el.scrollTop - pos.top) > 4 && el.scrollHeight - el.clientHeight < pos.top) {
        allSettled = false;
      }
      el.scrollLeft = pos.left;
    }
    return allSettled;
  };

  rafId = requestAnimationFrame(() => {
    if (applyOnce()) {
      stop();
      return;
    }
    for (const delay of [60, 150, 320]) {
      timers.push(
        window.setTimeout(() => {
          if (applyOnce() || delay === 320) stop();
        }, delay)
      );
    }
  });

  return stop;
}

// ---------------- PDF Viewer Camera/Page State Memory ----------------

export function savePdfViewState(deckId: string, viewState: unknown): void {
  if (!deckId || !viewState) return;
  const store = getStore();
  store.pdfViewStates[deckId] = viewState;
}

export function getPdfViewState<T = unknown>(deckId: string): T | null {
  if (!deckId) return null;
  return (getStore().pdfViewStates[deckId] as T | undefined) ?? null;
}

/** Test-only reset helper. */
export function resetWorkspaceMemoryForTests(): void {
  const g = globalThis as Record<string, unknown>;
  delete g[MEMORY_GLOBAL_KEY];
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(SECTION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
