import { create } from "zustand";
import { fileIndexApi, readFilePages, type SearchableFile } from "@/lib/fileIndex";
import { getFileDisplayMeta } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";

const PARALLEL_FILES = 3;

export interface FileIndexRun {
  id: string;
  running: boolean;
  done: number;
  total: number;
  failures: Array<{ name: string; error: string }>;
}

interface FileIndexState {
  /** Keyed by `fileIndexRunKey`; a run keeps going while you use other pages. */
  runs: Record<string, FileIndexRun | undefined>;
  /** Page a search result asked the PDF viewer to show; cleared once shown. */
  pageTarget: { fileKey: string; page: number } | null;
  setPageTarget: (target: { fileKey: string; page: number } | null) => void;
  startIndexing: (params: {
    accountId: string;
    courseId: number;
    files: SearchableFile[];
    removedKeys: string[];
    onFileIndexed: () => void;
  }) => Promise<void>;
  stopIndexing: (runKey: string) => void;
}

export const fileIndexRunKey = (accountId: string | undefined, courseId: number) =>
  `${accountId ?? ""}:${courseId}`;

export const useFileIndexStore = create<FileIndexState>((set, get) => ({
  runs: {},
  pageTarget: null,
  setPageTarget: (pageTarget) => set({ pageTarget }),

  startIndexing: async ({ accountId, courseId, files, removedKeys, onFileIndexed }) => {
    const runKey = fileIndexRunKey(accountId, courseId);
    if (get().runs[runKey]?.running) return;
    const id = crypto.randomUUID();
    const patch = (fn: (run: FileIndexRun) => Partial<FileIndexRun>) =>
      set((s) => {
        const run = s.runs[runKey];
        return run?.id === id ? { runs: { ...s.runs, [runKey]: { ...run, ...fn(run) } } } : {};
      });
    // Downloads use the active account, so a run ends when that changes
    const canContinue = () => {
      const run = get().runs[runKey];
      return (
        run?.id === id &&
        run.running &&
        useAppStore.getState().activeAccount?.id === accountId
      );
    };

    set((s) => ({
      runs: {
        ...s.runs,
        [runKey]: { id, running: true, done: 0, total: files.length, failures: [] },
      },
    }));

    if (removedKeys.length > 0) {
      await fileIndexApi.remove(accountId, courseId, removedKeys).catch(() => {});
      onFileIndexed();
    }

    const queue = files.slice();
    const work = async () => {
      while (queue.length > 0 && canContinue()) {
        const item = queue.shift()!;
        try {
          const pages = await readFilePages(item);
          if (!canContinue()) return;
          await fileIndexApi.save(accountId, courseId, {
            key: item.key,
            version: item.version ?? "",
            file: item.file,
            pages,
          });
          onFileIndexed();
        } catch (e) {
          if (!canContinue()) return;
          const failure = {
            name: getFileDisplayMeta(item.file).primaryName,
            error: e instanceof Error ? e.message : String(e),
          };
          patch((run) => ({ failures: [...run.failures, failure] }));
        }
        patch((run) => ({ done: run.done + 1 }));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_FILES }, work));
    patch(() => ({ running: false }));
  },

  stopIndexing: (runKey) =>
    set((s) => {
      const run = s.runs[runKey];
      return run ? { runs: { ...s.runs, [runKey]: { ...run, running: false } } } : {};
    }),
}));
