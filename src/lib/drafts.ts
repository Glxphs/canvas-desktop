export interface DraftEntry<T = string> {
  value: T;
  revision: number;
  updatedAt: number;
  storageFailed?: boolean;
}

const SESSION_PREFIX = "canvas-desktop-draft:";
const memoryStore = new Map<string, DraftEntry<unknown>>();
const listeners = new Set<() => void>();
let lastStorageFailed = false;

function emitChange() {
  for (const fn of listeners) fn();
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function buildDraftKey(
  kind: "reply" | "asg-text" | "asg-url" | "compose",
  accountId: string | undefined | null,
  ...parts: Array<string | number>
): string | null {
  if (!accountId || !accountId.trim()) return null;
  return `${kind}:${accountId.trim()}:${parts.map(String).join(":")}`;
}

function readSession<T>(key: string): DraftEntry<T> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DraftEntry<T>;
    if (
      parsed &&
      typeof parsed.revision === "number" &&
      typeof parsed.updatedAt === "number"
    ) {
      return parsed;
    }
  } catch {
    lastStorageFailed = true;
  }
  return null;
}

function writeSession<T>(key: string, entry: DraftEntry<T>): boolean {
  if (typeof window === "undefined") return true;
  try {
    window.sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify(entry));
    lastStorageFailed = false;
    return true;
  } catch {
    lastStorageFailed = true;
    return false;
  }
}

function removeSession(key: string) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SESSION_PREFIX + key);
  } catch {
    lastStorageFailed = true;
  }
}

export function isDraftStorageFailed(): boolean {
  return lastStorageFailed;
}

export function readDraft<T = string>(key: string | null): DraftEntry<T> | null {
  if (!key) return null;
  const mem = memoryStore.get(key) as DraftEntry<T> | undefined;
  if (mem) return mem;
  const stored = readSession<T>(key);
  if (stored) {
    memoryStore.set(key, stored);
    return stored;
  }
  return null;
}

export function writeDraft<T = string>(
  key: string | null,
  value: T
): DraftEntry<T> | null {
  if (!key) return null;
  const prev = readDraft<T>(key);
  const entry: DraftEntry<T> = {
    value,
    revision: (prev?.revision ?? 0) + 1,
    updatedAt: Date.now(),
  };
  const persisted = writeSession(key, entry);
  entry.storageFailed = !persisted;
  memoryStore.set(key, entry);
  emitChange();
  return entry;
}

export function discardDraft(key: string | null): void {
  if (!key) return;
  memoryStore.delete(key);
  removeSession(key);
  emitChange();
}

export function clearDraftIfRevisionMatches(
  key: string | null,
  expectedRevision: number
): boolean {
  if (!key) return false;
  const current = readDraft(key);
  if (!current || current.revision !== expectedRevision) return false;
  memoryStore.delete(key);
  removeSession(key);
  emitChange();
  return true;
}

export function clearAccountDrafts(accountId: string | undefined | null): void {
  if (!accountId || !accountId.trim()) return;
  const needle = `:${accountId.trim()}:`;
  for (const key of Array.from(memoryStore.keys())) {
    if (key.includes(needle)) {
      memoryStore.delete(key);
    }
  }
  if (typeof window !== "undefined") {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(SESSION_PREFIX) && k.slice(SESSION_PREFIX.length).includes(needle)) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) window.sessionStorage.removeItem(k);
    } catch {
      // ignore
    }
  }
  emitChange();
}

export function resetAllDraftsForTests(): void {
  memoryStore.clear();
  lastStorageFailed = false;
  if (typeof window !== "undefined") {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(SESSION_PREFIX)) toRemove.push(k);
      }
      for (const k of toRemove) window.sessionStorage.removeItem(k);
    } catch {
      // ignore
    }
  }
  emitChange();
}
