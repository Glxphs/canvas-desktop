import { useMemo } from "react";
import { loadAnnotatedPdfs, type AnnotatedPdfRecord } from "@/lib/localData";
import { useAppStore } from "@/store/useAppStore";

/** The active account's annotated PDFs for a course, kept current as copies are saved or discarded. */
export function useAnnotatedPdfs(courseId: number): {
  records: AnnotatedPdfRecord[];
  keys: Set<string>;
} {
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const version = useAppStore((s) => s.annotationsVersion);
  return useMemo(() => {
    const records = Number.isFinite(courseId) ? loadAnnotatedPdfs(accountId, courseId) : [];
    return { records, keys: new Set(records.map((r) => r.key)) };
    // version re-reads the index after saves
  }, [accountId, courseId, version]);
}
