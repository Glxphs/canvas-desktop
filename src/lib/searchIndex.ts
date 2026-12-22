export type SearchIndexKind =
  | "assignment"
  | "module"
  | "announcement"
  | "page"
  | "file"
  | "website-section"
  | "website-subpage"
  | "website-file";

export interface SearchIndexEntry {
  id: string;
  kind: SearchIndexKind;
  courseId: number;
  courseLabel: string;
  title: string;
  subtitle: string;
  badge: string;
  route?: string;
  webPage?: {
    url: string;
    title: string;
    courseBaseUrl: string;
    courseId: number;
  };
  externalFile?: {
    url: string;
    title: string;
    fileName: string;
    mimeType: string;
    previewable: boolean;
  };
  updatedAt: number;
}

const MAX_INDEX_ENTRIES = 1500;

function searchIndexKey(accountId?: string | null): string {
  return `canvas-desktop-search-index:${accountId || "default"}`;
}

export function loadSearchIndex(
  accountId?: string | null
): SearchIndexEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(searchIndexKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SearchIndexEntry[]) : [];
  } catch {
    return [];
  }
}

export function upsertSearchIndexEntries(
  accountId: string | undefined | null,
  incoming: Array<Omit<SearchIndexEntry, "updatedAt">>
): void {
  if (typeof window === "undefined" || incoming.length === 0) return;
  try {
    const existing = loadSearchIndex(accountId);
    const map = new Map<string, SearchIndexEntry>();
    for (const item of existing) {
      map.set(item.id, item);
    }
    const now = Date.now();
    for (const item of incoming) {
      map.set(item.id, { ...item, updatedAt: now });
    }
    const merged = Array.from(map.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_INDEX_ENTRIES);
    window.localStorage.setItem(searchIndexKey(accountId), JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

export function searchPersistedIndex(
  accountId: string | undefined | null,
  query: string,
  limit = 20
): SearchIndexEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const all = loadSearchIndex(accountId);
  const scored: Array<{ entry: SearchIndexEntry; score: number }> = [];

  for (const entry of all) {
    const titleLower = entry.title.toLowerCase();
    const hay = `${titleLower} ${entry.subtitle.toLowerCase()} ${entry.courseLabel.toLowerCase()} ${entry.badge.toLowerCase()}`;
    if (!terms.every((t) => hay.includes(t))) continue;

    let score = 0;
    if (titleLower === q) score += 100;
    else if (titleLower.startsWith(q)) score += 60;
    else if (titleLower.includes(q)) score += 35;
    else score += 10;

    scored.push({ entry, score });
  }

  scored.sort(
    (a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt
  );
  return scored.slice(0, limit).map((s) => s.entry);
}
