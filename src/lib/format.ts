import { format, formatDistanceToNow, isValid, parseISO } from "date-fns";

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "No date";
  const d = parseISO(iso);
  if (!isValid(d)) return iso;
  return format(d, "MMM d, yyyy 'at' h:mm a");
}

export function formatDateShort(iso?: string | null): string {
  if (!iso) return "No due date";
  const d = parseISO(iso);
  if (!isValid(d)) return iso;
  return format(d, "MMM d, h:mm a");
}

export function formatRelative(iso?: string | null): string {
  if (!iso) return "";
  const d = parseISO(iso);
  if (!isValid(d)) return "";
  return formatDistanceToNow(d, { addSuffix: true });
}

export function formatRelativeCompact(iso?: string | null): string {
  if (!iso) return "";
  const d = parseISO(iso);
  if (!isValid(d)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (diffSec < 45) return "just now";
  if (diffSec < 3600) return `${Math.max(1, Math.round(diffSec / 60))}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  return `${Math.round(diffSec / 86400)}d ago`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export const COURSE_PALETTE = [
  "#c0282c",
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#4f46e5",
  "#65a30d",
  "#ea580c",
];

export function fallbackCourseColor(courseId: number): string {
  return COURSE_PALETTE[Math.abs(courseId) % COURSE_PALETTE.length];
}

/**
 * Formats a positive duration until a future deadline in weeks, days, and hours
 * (e.g. "2w 3d", "1d 6h", "5h", "42m"). Returns null if the deadline has passed.
 */
export function formatRemainingCountdown(
  dueIso?: string | null,
  nowMs = Date.now()
): string | null {
  if (!dueIso) return null;
  const dueMs = Date.parse(dueIso);
  if (!Number.isFinite(dueMs)) return null;
  const diffMs = dueMs - nowMs;
  if (diffMs <= 0) return null;

  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  if (totalHours < 1) {
    const mins = Math.max(1, Math.ceil(diffMs / (1000 * 60)));
    return `${mins}m`;
  }
  if (totalHours < 24) {
    return `${totalHours}h`;
  }
  const totalDays = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (totalDays < 7) {
    return remHours > 0 ? `${totalDays}d ${remHours}h` : `${totalDays}d`;
  }
  const weeks = Math.floor(totalDays / 7);
  const remDays = totalDays % 7;
  return remDays > 0 ? `${weeks}w ${remDays}d` : `${weeks}w`;
}

function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Extracts a decoded raw filename from a URL path (e.g. "week09_paging.pdf").
 */
export function extractRawFileNameFromUrl(url?: string | null): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    const seg = pathname.split("/").filter(Boolean).pop() ?? "";
    return decodeUriSafe(seg);
  } catch {
    const clean = url.split(/[?#]/, 1)[0];
    const seg = clean.split("/").filter(Boolean).pop() ?? "";
    return decodeUriSafe(seg);
  }
}

/** Canvas stores uploads form-encoded: "Unit+1+%282026%29.pdf" is "Unit 1 (2026).pdf". */
function decodeStoredFileName(name: string): string {
  return decodeUriSafe(name.replace(/\+/g, " "));
}

/** The name to suggest when saving a file: what the app shows, always with an extension. */
export function getDownloadFileName(
  file: Parameters<typeof getFileDisplayMeta>[0]
): string {
  const { primaryName, secondaryLabel } = getFileDisplayMeta(file);
  const hasExtension = /\.[a-z0-9]{1,8}$/i;
  return !hasExtension.test(primaryName) && secondaryLabel && hasExtension.test(secondaryLabel)
    ? secondaryLabel
    : primaryName;
}

/**
 * Returns the preferred primary filename and optional secondary label for a file.
 * For external course website files, prioritizes the raw filename (e.g. "lec09.pdf")
 * over generic scraped link text (e.g. "Slides", "PDF") while keeping distinct link
 * text as a secondary label.
 */
export function getFileDisplayMeta(file: {
  display_name?: string | null;
  filename?: string | null;
  url?: string | null;
  is_external?: boolean;
}): { primaryName: string; secondaryLabel: string | null } {
  const display = (file.display_name || "").trim();
  const rawFromField = (file.filename || "").trim();
  const rawFromUrl = file.is_external ? extractRawFileNameFromUrl(file.url) : "";
  const rawName = rawFromField || rawFromUrl;

  if (file.is_external && rawName) {
    const secondary =
      display && display.toLowerCase() !== rawName.toLowerCase()
        ? display
        : null;
    return { primaryName: rawName, secondaryLabel: secondary };
  }

  const storedName = decodeStoredFileName(rawName);
  const primary = display || storedName || "File";
  const secondary =
    storedName && storedName.toLowerCase() !== primary.toLowerCase() ? storedName : null;
  return { primaryName: primary, secondaryLabel: secondary };
}
