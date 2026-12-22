import type { CanvasCalendarEvent, CanvasFile } from "@/types/canvas";

// ---------------- Course Pinning ----------------

function pinsKey(accountId?: string | null) {
  return `canvas-desktop-pinned-courses:${accountId || "default"}`;
}

export function loadPinnedCourseIds(accountId?: string | null): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(pinsKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map(Number).filter((n) => Number.isFinite(n))
      : [];
  } catch {
    return [];
  }
}

export function savePinnedCourseIds(
  accountId: string | undefined | null,
  ids: number[]
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(pinsKey(accountId), JSON.stringify(ids));
  } catch {
    // ignore
  }
}

// ---------------- Course Sync Folders ----------------

function syncFoldersKey(accountId?: string | null) {
  return `canvas-desktop-sync-folders:${accountId || "default"}`;
}

export function loadCourseSyncFolder(
  accountId: string | undefined | null,
  courseId: number
): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(syncFoldersKey(accountId));
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return typeof map[String(courseId)] === "string" ? map[String(courseId)] : null;
  } catch {
    return null;
  }
}

export function saveCourseSyncFolder(
  accountId: string | undefined | null,
  courseId: number,
  folderPath: string
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncFoldersKey(accountId));
    const map: Record<string, string> = raw ? JSON.parse(raw) : {};
    map[String(courseId)] = folderPath;
    window.localStorage.setItem(syncFoldersKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function clearCourseSyncFolder(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncFoldersKey(accountId));
    if (!raw) return;
    const map: Record<string, string> = JSON.parse(raw);
    delete map[String(courseId)];
    window.localStorage.setItem(syncFoldersKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

function syncedFilesKey(accountId?: string | null) {
  return `canvas-desktop-synced-files:${accountId || "default"}`;
}

export function loadCourseSyncedFiles(
  accountId: string | undefined | null,
  courseId: number
): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(syncedFilesKey(accountId));
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, string[]>;
    const list = map[String(courseId)];
    return Array.isArray(list) ? list.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function addCourseSyncedFiles(
  accountId: string | undefined | null,
  courseId: number,
  paths: string[]
): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(syncedFilesKey(accountId));
    const map: Record<string, string[]> = raw ? JSON.parse(raw) : {};
    const existing = Array.isArray(map[String(courseId)])
      ? map[String(courseId)]
      : [];
    const merged = Array.from(new Set([...existing, ...paths]));
    map[String(courseId)] = merged;
    window.localStorage.setItem(syncedFilesKey(accountId), JSON.stringify(map));
    return merged;
  } catch {
    return [];
  }
}

export function clearCourseSyncedFiles(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncedFilesKey(accountId));
    if (!raw) return;
    const map: Record<string, string[]> = JSON.parse(raw);
    delete map[String(courseId)];
    window.localStorage.setItem(syncedFilesKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

// ---------------- Per-Item Sync Manifest & Course Sync Settings ----------------

export interface SyncedItemRecord {
  key: string; // e.g. "module-file:<itemId>", "module-quiz:<itemId>", "course-file:<fileId>"
  kind: "file" | "quiz";
  itemId: number;
  contentId?: number; // Canvas file_id or quiz_id
  moduleId?: number;
  path: string;
  syncedAt: string;
  updatedAt?: string | null;
}

export interface CourseSyncSettings {
  prefixOrder: boolean;
  autoSync: boolean;
  syncedModuleIds: number[];
}

function syncManifestKey(accountId?: string | null) {
  return `canvas-desktop-sync-manifest:${accountId || "default"}`;
}

function syncSettingsKey(accountId?: string | null) {
  return `canvas-desktop-sync-settings:${accountId || "default"}`;
}

export function loadCourseSyncManifest(
  accountId: string | undefined | null,
  courseId: number
): Record<string, SyncedItemRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<
      string,
      Record<string, SyncedItemRecord>
    >;
    const courseManifest = all[String(courseId)];
    return courseManifest && typeof courseManifest === "object"
      ? courseManifest
      : {};
  } catch {
    return {};
  }
}

export function upsertCourseSyncedItems(
  accountId: string | undefined | null,
  courseId: number,
  records: SyncedItemRecord[]
): Record<string, SyncedItemRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    const all: Record<string, Record<string, SyncedItemRecord>> = raw
      ? JSON.parse(raw)
      : {};
    const current = { ...(all[String(courseId)] ?? {}) };
    for (const rec of records) {
      current[rec.key] = rec;
    }
    all[String(courseId)] = current;
    window.localStorage.setItem(syncManifestKey(accountId), JSON.stringify(all));
    // Also mirror paths into legacy syncedFiles list for compatibility
    addCourseSyncedFiles(
      accountId,
      courseId,
      records.map((r) => r.path)
    );
    return current;
  } catch {
    return {};
  }
}

export function removeCourseSyncedItems(
  accountId: string | undefined | null,
  courseId: number,
  keys: string[]
): Record<string, SyncedItemRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    const all: Record<string, Record<string, SyncedItemRecord>> = raw
      ? JSON.parse(raw)
      : {};
    const current = { ...(all[String(courseId)] ?? {}) };
    for (const k of keys) {
      delete current[k];
    }
    all[String(courseId)] = current;
    window.localStorage.setItem(syncManifestKey(accountId), JSON.stringify(all));
    return current;
  } catch {
    return {};
  }
}

export function clearCourseSyncManifest(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    if (!raw) return;
    const all: Record<string, Record<string, SyncedItemRecord>> = JSON.parse(raw);
    delete all[String(courseId)];
    window.localStorage.setItem(syncManifestKey(accountId), JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function findSyncedFileByUrl(
  accountId: string | undefined | null,
  fileUrl: string
): SyncedItemRecord | null {
  if (typeof window === "undefined" || !fileUrl) return null;
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<
      string,
      Record<string, SyncedItemRecord>
    >;
    const targetKey = `website-file:${fileUrl}`;
    for (const courseManifest of Object.values(all)) {
      if (!courseManifest || typeof courseManifest !== "object") continue;
      const rec = courseManifest[targetKey];
      if (rec && rec.path) return rec;
    }
    return null;
  } catch {
    return null;
  }
}

export function findSyncedFileByCanvasFileId(
  accountId: string | undefined | null,
  fileId: number
): SyncedItemRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(syncManifestKey(accountId));
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<
      string,
      Record<string, SyncedItemRecord>
    >;
    for (const courseManifest of Object.values(all)) {
      if (!courseManifest || typeof courseManifest !== "object") continue;
      for (const rec of Object.values(courseManifest)) {
        if (
          rec.kind === "file" &&
          (rec.contentId === fileId || rec.itemId === fileId) &&
          rec.path
        ) {
          return rec;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function loadCourseSyncSettings(
  accountId: string | undefined | null,
  courseId: number
): CourseSyncSettings {
  const defaults: CourseSyncSettings = {
    prefixOrder: false,
    autoSync: false,
    syncedModuleIds: [],
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(syncSettingsKey(accountId));
    if (!raw) return defaults;
    const map = JSON.parse(raw) as Record<string, Partial<CourseSyncSettings>>;
    const entry = map[String(courseId)];
    if (!entry) return defaults;
    return {
      prefixOrder: Boolean(entry.prefixOrder),
      autoSync: Boolean(entry.autoSync),
      syncedModuleIds: Array.isArray(entry.syncedModuleIds)
        ? entry.syncedModuleIds.map(Number).filter(Number.isFinite)
        : [],
    };
  } catch {
    return defaults;
  }
}

export function saveCourseSyncSettings(
  accountId: string | undefined | null,
  courseId: number,
  settings: CourseSyncSettings
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncSettingsKey(accountId));
    const map: Record<string, CourseSyncSettings> = raw ? JSON.parse(raw) : {};
    map[String(courseId)] = settings;
    window.localStorage.setItem(syncSettingsKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function listAutoSyncCourseIds(
  accountId: string | undefined | null
): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(syncSettingsKey(accountId));
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, Partial<CourseSyncSettings>>;
    return Object.entries(map)
      .filter(([, s]) => Boolean(s?.autoSync))
      .map(([id]) => Number(id))
      .filter(Number.isFinite);
  } catch {
    return [];
  }
}

export function formatOrderedName(
  index: number,
  name: string,
  enabled: boolean
): string {
  if (!enabled) return name;
  const prefix = String(index + 1).padStart(2, "0");
  // Avoid double-prefixing if already starts with "01 - "
  if (/^\d{2}\s*-\s*/.test(name)) return name;
  return `${prefix} - ${name}`;
}

// ---------------- Course-Wide Sync Config (Per-Part + Size Limit) ----------------

export type CourseSyncPartId = "home" | "modules" | "files" | "quizzes" | "pages" | "website";

/** Default cap that keeps lecture videos and datasets out of synced folders. */
export const DEFAULT_SYNC_MAX_FILE_SIZE_MB = 100;

export interface CourseSyncConfig {
  folderPath: string | null;
  prefixOrder: boolean;
  autoSync: boolean;
  /** Files larger than this are skipped; null = no limit. */
  maxFileSizeMb: number | null;
  parts: {
    home: {
      enabled: boolean;
      includeLinkedFiles: boolean;
    };
    modules: {
      enabled: boolean;
      includeQuizzes: boolean;
      includePages: boolean;
    };
    files: {
      enabled: boolean;
    };
    quizzes: {
      enabled: boolean;
      mode: "review" | "practice";
    };
    pages: {
      enabled: boolean;
      includeSyllabus: boolean;
    };
    website: {
      enabled: boolean;
    };
  };
}

function courseSyncConfigKey(accountId?: string | null) {
  return `canvas-desktop-course-sync-config:${accountId || "default"}`;
}

export function defaultCourseSyncConfig(
  folderPath: string | null = null
): CourseSyncConfig {
  return {
    folderPath,
    prefixOrder: false,
    autoSync: false,
    maxFileSizeMb: DEFAULT_SYNC_MAX_FILE_SIZE_MB,
    parts: {
      home: {
        enabled: false,
        includeLinkedFiles: true,
      },
      modules: {
        enabled: true,
        includeQuizzes: true,
        includePages: false,
      },
      files: {
        enabled: false,
      },
      quizzes: {
        enabled: false,
        mode: "review",
      },
      pages: {
        enabled: false,
        includeSyllabus: true,
      },
      website: {
        enabled: false,
      },
    },
  };
}

export function loadCourseSyncConfig(
  accountId: string | undefined | null,
  courseId: number
): CourseSyncConfig {
  const legacyFolder = loadCourseSyncFolder(accountId, courseId);
  const legacyFilter = loadCourseSyncFilter(accountId, courseId);
  const legacySettings = loadCourseSyncSettings(accountId, courseId);

  const fallback = defaultCourseSyncConfig(legacyFolder);
  fallback.prefixOrder = legacySettings.prefixOrder;
  fallback.autoSync = legacySettings.autoSync;
  if (isSyncFilterActive(legacyFilter)) {
    fallback.parts.modules.includeQuizzes = shouldSyncQuizzes(legacyFilter);
  }

  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(courseSyncConfigKey(accountId));
    if (!raw) return fallback;
    const all = JSON.parse(raw) as Record<string, Partial<CourseSyncConfig>>;
    const saved = all[String(courseId)];
    if (!saved) return fallback;

    const p = saved.parts;
    return {
      folderPath:
        typeof saved.folderPath === "string"
          ? saved.folderPath
          : saved.folderPath === null
            ? null
            : legacyFolder,
      prefixOrder:
        typeof saved.prefixOrder === "boolean"
          ? saved.prefixOrder
          : fallback.prefixOrder,
      autoSync:
        typeof saved.autoSync === "boolean"
          ? saved.autoSync
          : fallback.autoSync,
      maxFileSizeMb:
        saved.maxFileSizeMb === null
          ? null
          : typeof saved.maxFileSizeMb === "number" && saved.maxFileSizeMb > 0
            ? saved.maxFileSizeMb
            : fallback.maxFileSizeMb,
      parts: {
        home: {
          enabled: Boolean(p?.home?.enabled),
          includeLinkedFiles:
            p?.home?.includeLinkedFiles !== undefined
              ? Boolean(p.home.includeLinkedFiles)
              : true,
        },
        modules: {
          enabled:
            p?.modules?.enabled !== undefined
              ? Boolean(p.modules.enabled)
              : true,
          includeQuizzes:
            p?.modules?.includeQuizzes !== undefined
              ? Boolean(p.modules.includeQuizzes)
              : true,
          includePages: Boolean(p?.modules?.includePages),
        },
        files: {
          enabled: Boolean(p?.files?.enabled),
        },
        quizzes: {
          enabled: Boolean(p?.quizzes?.enabled),
          mode: p?.quizzes?.mode === "practice" ? "practice" : "review",
        },
        pages: {
          enabled: Boolean(p?.pages?.enabled),
          includeSyllabus:
            p?.pages?.includeSyllabus !== undefined
              ? Boolean(p.pages.includeSyllabus)
              : true,
        },
        website: {
          enabled: Boolean(p?.website?.enabled),
        },
      },
    };
  } catch {
    return fallback;
  }
}

export function saveCourseSyncConfig(
  accountId: string | undefined | null,
  courseId: number,
  config: CourseSyncConfig
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(courseSyncConfigKey(accountId));
    const all: Record<string, CourseSyncConfig> = raw ? JSON.parse(raw) : {};
    all[String(courseId)] = config;
    window.localStorage.setItem(
      courseSyncConfigKey(accountId),
      JSON.stringify(all)
    );
    // Keep legacy folder key in sync
    if (config.folderPath) {
      saveCourseSyncFolder(accountId, courseId, config.folderPath);
    } else {
      clearCourseSyncFolder(accountId, courseId);
    }
  } catch {
    // ignore
  }
}

// ---------------- Course Sync File Filters ----------------

export type SyncFileCategory =
  | "pdf"
  | "slides"
  | "docs"
  | "video"
  | "image"
  | "code"
  | "quiz";

export interface CourseSyncFilter {
  categories: SyncFileCategory[]; // empty = all files
  customExtensions: string; // comma-separated, e.g. "ipynb, csv"
}

export const SYNC_CATEGORY_EXTENSIONS: Record<SyncFileCategory, string[]> = {
  pdf: ["pdf"],
  slides: ["ppt", "pptx", "key", "odp"],
  docs: ["doc", "docx", "txt", "md", "rtf", "odt", "xls", "xlsx", "csv"],
  video: ["mp4", "mov", "webm", "mkv", "avi", "m4v", "mp3", "wav", "m4a"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"],
  code: [
    "zip",
    "tar",
    "gz",
    "7z",
    "rar",
    "py",
    "ipynb",
    "js",
    "ts",
    "tsx",
    "jsx",
    "java",
    "c",
    "cpp",
    "h",
    "rs",
    "go",
    "sql",
    "json",
    "html",
    "css",
  ],
  quiz: ["md"],
};

export function shouldSyncQuizzes(filter: CourseSyncFilter): boolean {
  if (!isSyncFilterActive(filter)) return true;
  if (filter.categories.includes("quiz")) return true;
  const custom = getAllowedSyncExtensions({
    categories: [],
    customExtensions: filter.customExtensions,
  });
  return custom.has("md");
}

function syncFiltersKey(accountId?: string | null) {
  return `canvas-desktop-sync-filters:${accountId || "default"}`;
}

export function loadCourseSyncFilter(
  accountId: string | undefined | null,
  courseId: number
): CourseSyncFilter {
  const empty: CourseSyncFilter = { categories: [], customExtensions: "" };
  if (typeof window === "undefined") return empty;
  try {
    const raw = window.localStorage.getItem(syncFiltersKey(accountId));
    if (!raw) return empty;
    const map = JSON.parse(raw) as Record<string, Partial<CourseSyncFilter>>;
    const entry = map[String(courseId)];
    if (!entry) return empty;
    return {
      categories: Array.isArray(entry.categories)
        ? (entry.categories.filter((c) =>
            Object.prototype.hasOwnProperty.call(SYNC_CATEGORY_EXTENSIONS, c)
          ) as SyncFileCategory[])
        : [],
      customExtensions:
        typeof entry.customExtensions === "string" ? entry.customExtensions : "",
    };
  } catch {
    return empty;
  }
}

export function saveCourseSyncFilter(
  accountId: string | undefined | null,
  courseId: number,
  filter: CourseSyncFilter
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(syncFiltersKey(accountId));
    const map: Record<string, CourseSyncFilter> = raw ? JSON.parse(raw) : {};
    map[String(courseId)] = filter;
    window.localStorage.setItem(syncFiltersKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function isSyncFilterActive(filter: CourseSyncFilter): boolean {
  return (
    filter.categories.length > 0 || filter.customExtensions.trim().length > 0
  );
}

export function getAllowedSyncExtensions(filter: CourseSyncFilter): Set<string> {
  const allowed = new Set<string>();
  for (const cat of filter.categories) {
    for (const ext of SYNC_CATEGORY_EXTENSIONS[cat] ?? []) {
      allowed.add(ext);
    }
  }
  for (const raw of filter.customExtensions.split(/[,\s;]+/)) {
    const cleaned = raw.trim().toLowerCase().replace(/^\./, "");
    if (cleaned) allowed.add(cleaned);
  }
  return allowed;
}

// ---------------- Video Playback Timestamps ----------------

const VIDEO_POS_KEY = "canvas-desktop-video-positions";

export function loadVideoTimestamp(fileId: number): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(VIDEO_POS_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const val = Number(map[String(fileId)]);
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export function saveVideoTimestamp(fileId: number, seconds: number): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(VIDEO_POS_KEY);
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    if (seconds <= 1) {
      delete map[String(fileId)];
    } else {
      map[String(fileId)] = Math.floor(seconds);
    }
    // Keep at most 150 entries
    const keys = Object.keys(map);
    if (keys.length > 150) {
      for (const k of keys.slice(0, keys.length - 150)) delete map[k];
    }
    window.localStorage.setItem(VIDEO_POS_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

// ---------------- Assignment Checklists & Personal Notes ----------------

export interface AssignmentSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface AssignmentChecklistData {
  tasks: AssignmentSubtask[];
  notes: string;
}

function checklistKey(
  accountId: string | undefined | null,
  courseId: number,
  assignmentId: number
) {
  return `canvas-desktop-checklist:${accountId || "default"}:${courseId}:${assignmentId}`;
}

export function loadAssignmentChecklist(
  accountId: string | undefined | null,
  courseId: number,
  assignmentId: number
): AssignmentChecklistData {
  if (typeof window === "undefined") return { tasks: [], notes: "" };
  try {
    const raw = window.localStorage.getItem(
      checklistKey(accountId, courseId, assignmentId)
    );
    if (!raw) return { tasks: [], notes: "" };
    const parsed = JSON.parse(raw) as Partial<AssignmentChecklistData>;
    return {
      tasks: Array.isArray(parsed.tasks)
        ? parsed.tasks.map((t) => ({
            id: String(t.id),
            text: String(t.text ?? ""),
            done: Boolean(t.done),
          }))
        : [],
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
    };
  } catch {
    return { tasks: [], notes: "" };
  }
}

export function saveAssignmentChecklist(
  accountId: string | undefined | null,
  courseId: number,
  assignmentId: number,
  data: AssignmentChecklistData
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      checklistKey(accountId, courseId, assignmentId),
      JSON.stringify(data)
    );
  } catch {
    // ignore
  }
}

// ---------------- Custom Assignment Reminders ----------------

export interface CustomReminder {
  id: string;
  courseId: number;
  assignmentId: number;
  title: string;
  dueAt: string;
  remindAt: string;
  offsetMinutes: number;
  fired: boolean;
}

function remindersKey(accountId?: string | null) {
  return `canvas-desktop-reminders:${accountId || "default"}`;
}

export function loadCustomReminders(accountId?: string | null): CustomReminder[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(remindersKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomReminders(
  accountId: string | undefined | null,
  reminders: CustomReminder[]
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      remindersKey(accountId),
      JSON.stringify(reminders)
    );
  } catch {
    // ignore
  }
}

// ---------------- RFC 5545 ICS Calendar Export ----------------

function formatIcsUtc(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

export function generateIcsCalendar(
  events: CanvasCalendarEvent[],
  calendarName = "Canvas Desktop"
): string {
  const nowStamp = formatIcsUtc(new Date().toISOString()) ?? "20260101T000000Z";
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Canvas Desktop//Calendar Export//EN",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const ev of events) {
    if (!ev.start_at) continue;
    const dtStart = formatIcsUtc(ev.start_at);
    if (!dtStart) continue;
    const endIso =
      ev.end_at ||
      new Date(new Date(ev.start_at).getTime() + 60 * 60 * 1000).toISOString();
    const dtEnd = formatIcsUtc(endIso) ?? dtStart;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:canvas-desktop-${String(ev.id)}@canvas.local`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${dtStart}`);
    lines.push(`DTEND:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.title || "Canvas Event")}`);
    if (ev.context_name || ev.description) {
      const desc = [ev.context_name, ev.description?.replace(/<[^>]+>/g, " ")]
        .filter(Boolean)
        .join(" — ");
      lines.push(`DESCRIPTION:${escapeIcsText(desc.slice(0, 600))}`);
    }
    if (ev.location_name) {
      lines.push(`LOCATION:${escapeIcsText(ev.location_name)}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

// ---------------- External Course Website Config ----------------

export interface CourseWebsiteConfig {
  url: string;
  enabled: boolean;
  hiddenSectionIds: string[];
  showOverlappingSections: boolean;
}

function courseWebsiteKey(accountId?: string | null) {
  return `canvas-desktop-course-websites:${accountId || "default"}`;
}

export function loadCourseWebsiteConfig(
  accountId: string | undefined | null,
  courseId: number
): CourseWebsiteConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(courseWebsiteKey(accountId));
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, Partial<CourseWebsiteConfig>>;
    const entry = map[String(courseId)];
    if (!entry || typeof entry.url !== "string" || !entry.url.trim()) return null;
    return {
      url: entry.url.trim(),
      enabled: entry.enabled !== false,
      hiddenSectionIds: Array.isArray(entry.hiddenSectionIds)
        ? entry.hiddenSectionIds.filter((x): x is string => typeof x === "string")
        : [],
      showOverlappingSections: Boolean(entry.showOverlappingSections),
    };
  } catch {
    return null;
  }
}

export function saveCourseWebsiteConfig(
  accountId: string | undefined | null,
  courseId: number,
  config: CourseWebsiteConfig
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(courseWebsiteKey(accountId));
    const map: Record<string, CourseWebsiteConfig> = raw ? JSON.parse(raw) : {};
    map[String(courseId)] = {
      url: config.url.trim(),
      enabled: config.enabled,
      hiddenSectionIds: config.hiddenSectionIds,
      showOverlappingSections: config.showOverlappingSections,
    };
    window.localStorage.setItem(courseWebsiteKey(accountId), JSON.stringify(map));
    window.dispatchEvent(
      new CustomEvent("canvas-desktop:course-website-changed", {
        detail: { courseId },
      })
    );
  } catch {
    // ignore
  }
}

export function clearCourseWebsiteConfig(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(courseWebsiteKey(accountId));
    if (!raw) return;
    const map: Record<string, CourseWebsiteConfig> = JSON.parse(raw);
    delete map[String(courseId)];
    window.localStorage.setItem(courseWebsiteKey(accountId), JSON.stringify(map));
    window.dispatchEvent(
      new CustomEvent("canvas-desktop:course-website-changed", {
        detail: { courseId },
      })
    );
  } catch {
    // ignore
  }
}

// ---------------- Recent Study History ("History") ----------------

export interface RecentHistoryItem {
  id: string;
  kind: "file" | "webpage" | "assignment" | "website-section";
  title: string;
  subtitle: string;
  courseId?: number;
  route?: string;
  file?: {
    id: number;
    display_name: string;
    filename: string;
    content_type?: string;
    url: string;
    size: number;
    is_external?: boolean;
  };
  webPage?: {
    url: string;
    title: string;
    courseBaseUrl: string;
    courseId: number;
  };
  visitedAt: number;
}

function recentHistoryKey(accountId?: string | null) {
  return `canvas-desktop-recent-history:${accountId || "default"}`;
}

export function loadRecentHistory(accountId?: string | null): RecentHistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(recentHistoryKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export function recordRecentHistory(
  accountId: string | undefined | null,
  item: Omit<RecentHistoryItem, "visitedAt">
): void {
  if (typeof window === "undefined" || !item.id || !item.title) return;
  try {
    const existing = loadRecentHistory(accountId);
    const next: RecentHistoryItem[] = [
      { ...item, visitedAt: Date.now() },
      ...existing.filter((x) => x.id !== item.id),
    ].slice(0, 20);
    window.localStorage.setItem(recentHistoryKey(accountId), JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("canvas-desktop:recent-history-changed"));
  } catch {
    // ignore
  }
}

export function clearRecentHistory(accountId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(recentHistoryKey(accountId));
    window.dispatchEvent(new CustomEvent("canvas-desktop:recent-history-changed"));
  } catch {
    // ignore
  }
}

export function restoreRecentHistory(
  accountId: string | undefined | null,
  items: RecentHistoryItem[]
): void {
  if (typeof window === "undefined" || items.length === 0) return;
  try {
    window.localStorage.setItem(
      recentHistoryKey(accountId),
      JSON.stringify(items.slice(0, 20))
    );
    window.dispatchEvent(new CustomEvent("canvas-desktop:recent-history-changed"));
  } catch {
    // ignore
  }
}

// ---------------- Course Sync Last Run ----------------

export interface CourseSyncLastRun {
  finishedAt: string;
  downloaded: number;
  skipped: number;
  filtered: number;
  failed: number;
  /** Jobs reached before the run ended (equals total unless stopped). */
  processed: number;
  total: number;
  cancelled: boolean;
  /** Set when the whole run aborted (e.g. course scan failed). */
  error?: string | null;
}

function courseSyncLastRunKey(accountId?: string | null) {
  return `canvas-desktop-course-sync-last-run:${accountId || "default"}`;
}

export function loadCourseSyncLastRun(
  accountId: string | undefined | null,
  courseId: number
): CourseSyncLastRun | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(courseSyncLastRunKey(accountId));
    if (!raw) return null;
    const all = JSON.parse(raw) as Record<string, CourseSyncLastRun>;
    const run = all[String(courseId)];
    return run && typeof run.finishedAt === "string" ? run : null;
  } catch {
    return null;
  }
}

export function saveCourseSyncLastRun(
  accountId: string | undefined | null,
  courseId: number,
  run: CourseSyncLastRun
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(courseSyncLastRunKey(accountId));
    const all = raw ? (JSON.parse(raw) as Record<string, CourseSyncLastRun>) : {};
    all[String(courseId)] = run;
    window.localStorage.setItem(courseSyncLastRunKey(accountId), JSON.stringify(all));
  } catch {
    // storage full or unavailable: status falls back to "not synced yet"
  }
}

export function clearCourseSyncLastRun(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(courseSyncLastRunKey(accountId));
    if (!raw) return;
    const all = JSON.parse(raw) as Record<string, CourseSyncLastRun>;
    delete all[String(courseId)];
    window.localStorage.setItem(courseSyncLastRunKey(accountId), JSON.stringify(all));
  } catch {
    // ignore
  }
}

// ---------------- Annotated PDFs ----------------

/** A user's annotated copy of a course PDF, stored in the app data folder. */
export interface AnnotatedPdfRecord {
  /** "file:<canvasFileId>" or "ext:<hash of url>" */
  key: string;
  courseId: number | null;
  /** Snapshot of the source file, enough to reopen it in the viewer. */
  file: CanvasFile;
  path: string;
  savedAt: string;
}

function annotatedPdfsKey(accountId?: string | null) {
  return `canvas-desktop-annotated-pdfs:${accountId || "default"}`;
}

function hashString(input: string): string {
  // FNV-1a, 32-bit: stable short id for external URLs
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function annotatedPdfKeyFor(file: Pick<CanvasFile, "id" | "url" | "is_external">): string {
  return file.is_external ? `ext:${hashString(file.url)}` : `file:${file.id}`;
}

export function isPdfFile(file: Pick<CanvasFile, "display_name" | "filename" | "content-type" | "content_type">): boolean {
  const ct = (file["content-type"] ?? file.content_type ?? "").toLowerCase();
  if (ct.includes("pdf")) return true;
  return /\.pdf$/i.test(file.filename || "") || /\.pdf$/i.test(file.display_name || "");
}

function readAnnotatedPdfs(accountId?: string | null): Record<string, AnnotatedPdfRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(annotatedPdfsKey(accountId));
    return raw ? (JSON.parse(raw) as Record<string, AnnotatedPdfRecord>) : {};
  } catch {
    return {};
  }
}

function writeAnnotatedPdfs(accountId: string | null | undefined, map: Record<string, AnnotatedPdfRecord>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(annotatedPdfsKey(accountId), JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function loadAnnotatedPdfs(
  accountId: string | undefined | null,
  courseId?: number | null
): AnnotatedPdfRecord[] {
  return Object.values(readAnnotatedPdfs(accountId))
    .filter((r) => courseId == null || r.courseId === courseId)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function getAnnotatedPdf(
  accountId: string | undefined | null,
  key: string
): AnnotatedPdfRecord | null {
  return readAnnotatedPdfs(accountId)[key] ?? null;
}

export function upsertAnnotatedPdf(
  accountId: string | undefined | null,
  record: AnnotatedPdfRecord
): void {
  const map = readAnnotatedPdfs(accountId);
  map[record.key] = record;
  writeAnnotatedPdfs(accountId, map);
}

export function removeAnnotatedPdf(accountId: string | undefined | null, key: string): void {
  const map = readAnnotatedPdfs(accountId);
  if (!(key in map)) return;
  delete map[key];
  writeAnnotatedPdfs(accountId, map);
}
