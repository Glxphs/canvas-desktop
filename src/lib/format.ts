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

export function formatBytes(bytes: number): string {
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
