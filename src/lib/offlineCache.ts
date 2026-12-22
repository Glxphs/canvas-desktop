import type { QueryClient } from "@tanstack/react-query";

const CACHE_PREFIX = "canvas-desktop-offline-cache:";
const CACHEABLE_ROOTS = new Set([
  "courses",
  "colors",
  "course",
  "course-tabs",
  "modules",
  "assignments",
  "assignment-groups",
  "announcements",
  "pages",
  "page",
  "front-page",
  "quizzes",
  "todo",
  "missing-submissions",
  "upcoming-events",
  "planner",
]);

interface CachedEntry {
  queryKey: unknown[];
  data: unknown;
  updatedAt: number;
}

function cacheKey(accountId: string) {
  return `${CACHE_PREFIX}${accountId}`;
}

export function hydrateQueryCacheFromStorage(
  queryClient: QueryClient,
  accountId: string
): void {
  if (typeof window === "undefined" || !accountId) return;
  try {
    const raw = window.localStorage.getItem(cacheKey(accountId));
    if (!raw) return;
    const entries = JSON.parse(raw) as CachedEntry[];
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (Array.isArray(entry.queryKey) && entry.data !== undefined) {
        const existing = queryClient.getQueryData(entry.queryKey);
        if (existing === undefined) {
          queryClient.setQueryData(entry.queryKey, entry.data, {
            updatedAt: entry.updatedAt || Date.now() - 300_000,
          });
        }
      }
    }
  } catch {
    // Ignore corrupted cache
  }
}

export function persistQueryCacheToStorage(
  queryClient: QueryClient,
  accountId: string
): void {
  if (typeof window === "undefined" || !accountId) return;
  try {
    const all = queryClient.getQueryCache().getAll();
    const entries: CachedEntry[] = [];
    for (const q of all) {
      const root = typeof q.queryKey[0] === "string" ? q.queryKey[0] : "";
      if (!CACHEABLE_ROOTS.has(root)) continue;
      if (q.state.status !== "success" || q.state.data === undefined) continue;
      entries.push({
        queryKey: q.queryKey as unknown[],
        data: q.state.data,
        updatedAt: q.state.dataUpdatedAt,
      });
    }
    const serialized = JSON.stringify(entries);
    // Guard against exceeding localStorage quota (~2.5 MB soft cap)
    if (serialized.length < 2_500_000) {
      window.localStorage.setItem(cacheKey(accountId), serialized);
    }
  } catch {
    // Ignore quota errors
  }
}
