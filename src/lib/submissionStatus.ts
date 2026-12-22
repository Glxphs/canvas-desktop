import { formatDateTime } from "@/lib/format";
import type { CanvasAssignment } from "@/types/canvas";

/**
 * Why Canvas would refuse a new submission right now, or null when it is open.
 * The dates are checked as well as `locked_for_user`, because a cached
 * assignment can cross its unlock or lock time after it was fetched.
 */
export function submissionClosedReason(
  a: CanvasAssignment,
  now = Date.now()
): string | null {
  const opens = a.unlock_at ? Date.parse(a.unlock_at) : NaN;
  if (opens > now) return `Opens ${formatDateTime(a.unlock_at)}`;
  const closes = a.lock_at ? Date.parse(a.lock_at) : NaN;
  if (closes <= now) return `Closed ${formatDateTime(a.lock_at)}`;
  if (a.locked_for_user) return "Locked by your instructor";
  const allowed = a.allowed_attempts ?? -1;
  if (allowed > 0 && (a.submission?.attempt ?? 0) >= allowed) {
    return `No attempts left (${allowed} of ${allowed} used)`;
  }
  return null;
}
