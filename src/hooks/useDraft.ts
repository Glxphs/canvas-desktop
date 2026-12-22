import { useCallback, useEffect, useState } from "react";
import {
  clearDraftIfRevisionMatches,
  discardDraft,
  readDraft,
  subscribeDrafts,
  writeDraft,
  type DraftEntry,
} from "@/lib/drafts";

export function useDraft(key: string | null) {
  const [entry, setEntry] = useState<DraftEntry<string> | null>(() =>
    readDraft<string>(key)
  );

  useEffect(() => {
    setEntry(readDraft<string>(key));
    return subscribeDrafts(() => {
      setEntry(readDraft<string>(key));
    });
  }, [key]);

  const setValue = useCallback(
    (next: string) => {
      if (!key) return null;
      const written = writeDraft<string>(key, next);
      setEntry(written);
      return written;
    },
    [key]
  );

  const discard = useCallback(() => {
    discardDraft(key);
    setEntry(null);
  }, [key]);

  const clearIfMatches = useCallback(
    (expectedRevision: number) => {
      const cleared = clearDraftIfRevisionMatches(key, expectedRevision);
      if (cleared) setEntry(null);
      return cleared;
    },
    [key]
  );

  return {
    value: entry?.value ?? "",
    revision: entry?.revision ?? 0,
    updatedAt: entry?.updatedAt ?? null,
    storageFailed: Boolean(entry?.storageFailed),
    hasDraft: Boolean(entry && entry.value.trim().length > 0 && entry.value !== "<p></p>"),
    setValue,
    discard,
    clearIfMatches,
  };
}
