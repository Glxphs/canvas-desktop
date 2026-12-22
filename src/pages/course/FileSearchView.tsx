import React, { useEffect, useMemo, useState } from "react";
import { useOutletContext, useParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSearch, Loader2, RefreshCw, Search, Square, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import {
  fileIndexApi,
  filesToIndex,
  listCourseFiles,
  removedFileKeys,
  type FilePageHit,
  type SearchableFile,
} from "@/lib/fileIndex";
import { formatBytes, getFileDisplayMeta } from "@/lib/format";
import { isPdfFile } from "@/lib/localData";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { useAppStore } from "@/store/useAppStore";
import { fileIndexRunKey, useFileIndexStore } from "@/store/useFileIndexStore";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import { EmptyState, ErrorBanner, ListSkeleton } from "@/components/common/StateViews";
import type { CanvasCourse, CanvasFile } from "@/types/canvas";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Snippets mark matched words with \u0001 and \u0002. */
const Snippet: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split("\u0001").map((part, i) => {
      if (i === 0) return part;
      const [match, rest = ""] = part.split("\u0002");
      return (
        <React.Fragment key={i}>
          <mark className="rounded-xs bg-[var(--accent)]/25 px-0.5 text-canvas-text">
            {match}
          </mark>
          {rest}
        </React.Fragment>
      );
    })}
  </>
);

interface FileGroup {
  key: string;
  file: CanvasFile;
  hits: FilePageHit[];
}

/** Best-matching file first, its pages in order. */
function groupByFile(hits: FilePageHit[]): FileGroup[] {
  const groups = new Map<string, FileGroup>();
  for (const hit of hits) {
    const group = groups.get(hit.key);
    if (group) group.hits.push(hit);
    else groups.set(hit.key, { key: hit.key, file: hit.file, hits: [hit] });
  }
  for (const g of groups.values()) g.hits.sort((a, b) => a.page - b.page);
  return Array.from(groups.values());
}

/** Searches the text inside a course's PDFs and PowerPoint files. */
export const FileSearchView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { course } = useOutletContext<{ course?: CanvasCourse }>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const queryClient = useQueryClient();
  const runKey = fileIndexRunKey(accountId, cid);
  const run = useFileIndexStore((s) => s.runs[runKey]);
  const startIndexing = useFileIndexStore((s) => s.startIndexing);
  const stopIndexing = useFileIndexStore((s) => s.stopIndexing);
  const setPageTarget = useFileIndexStore((s) => s.setPageTarget);

  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [input]);

  const web = useCourseWebsite(cid, { course_code: course?.course_code, name: course?.name });
  const websiteFiles = web.parsed?.allFiles ?? null;

  const listingQ = useQuery({
    queryKey: ["file-search-listing", accountId, cid, websiteFiles?.map((f) => f.url) ?? null],
    queryFn: () => listCourseFiles(cid, websiteFiles),
    enabled: Boolean(accountId) && !web.isLoading,
    staleTime: 5 * 60 * 1000,
  });
  const indexedQ = useQuery({
    queryKey: ["file-search-indexed", accountId, cid],
    queryFn: () => fileIndexApi.list(accountId!, cid),
    enabled: Boolean(accountId),
  });
  const resultsQ = useQuery({
    queryKey: ["file-search", accountId, cid, query],
    queryFn: () => fileIndexApi.search(accountId!, cid, query),
    enabled: Boolean(accountId) && query !== "",
    placeholderData: keepPreviousData,
  });

  const listing = listingQ.data;
  const indexed = useMemo(() => indexedQ.data ?? [], [indexedQ.data]);
  const pending = useMemo(
    () => (listing ? filesToIndex(listing, indexed) : []),
    [listing, indexed]
  );
  const pendingBytes = pending.reduce((sum, f) => sum + (f.file.size || 0), 0);
  const groups = useMemo(() => groupByFile(resultsQ.data?.hits ?? []), [resultsQ.data]);
  const unsearchable = [
    ...indexed
      .filter((f) => f.textPages === 0)
      .map((f) => ({ key: f.key, file: f.file, reason: "No text inside (scanned or images only)" })),
    ...(listing?.skipped ?? []),
  ];
  const searchableCount = indexed.filter((f) => f.textPages > 0).length;

  const index = (files: SearchableFile[], from = listing) => {
    if (!accountId || !from) return;
    void startIndexing({
      accountId,
      courseId: cid,
      files,
      removedKeys: removedFileKeys(from, indexed),
      onFileIndexed: () => {
        void queryClient.invalidateQueries({ queryKey: ["file-search-indexed", accountId, cid] });
        void queryClient.invalidateQueries({ queryKey: ["file-search", accountId, cid] });
      },
    });
  };

  const checkForChanges = async () => {
    web.refetch();
    const fresh = (await listingQ.refetch()).data;
    if (!fresh) return;
    // Course websites don't say when a file changed, so those are read again
    const stale = new Set(filesToIndex(fresh, indexed).map((f) => f.key));
    index(
      fresh.searchable.filter((f) => stale.has(f.key) || f.version === null),
      fresh
    );
  };

  const openHit = async (hit: FilePageHit) => {
    let file = hit.file;
    if (!file.is_external) {
      // The download link saved with the index can be out of date
      file = await canvasApi
        .getCourseFile(cid, file.id)
        .catch(() => canvasApi.getFile(file.id))
        .catch(() => hit.file);
    }
    setPageTarget(isPdfFile(file) ? { fileKey: hit.key, page: hit.page } : null);
    setPreviewFile(file, []);
  };

  const indexButton = (
    <button type="button" onClick={() => index(pending)} className="linear-primary-btn">
      <FileSearch size={13} />
      <span>
        {indexed.length === 0
          ? "Index this course"
          : `Index ${plural(pending.length, "new or changed file")}`}
      </span>
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5 sm:max-w-md">
          <Search size={13} className="shrink-0 text-canvas-muted" />
          <input
            autoFocus
            aria-label="Search inside course files"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search inside slides and PDFs…"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted"
          />
          {input && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setInput("")}
              className="text-canvas-muted hover:text-canvas-text"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {run?.running ? (
          <div className="flex shrink-0 items-center gap-2 text-[12px]">
            <span role="status" className="flex items-center gap-1.5 text-[var(--accent-text)] tabular-nums">
              <Loader2 size={12} className="animate-spin" />
              Reading files {run.done} / {run.total}
            </span>
            <button
              type="button"
              onClick={() => stopIndexing(runKey)}
              className="linear-ghost-btn bordered h-[24px] px-2 text-[12px]"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop</span>
            </button>
          </div>
        ) : (
          indexed.length > 0 && (
            <div className="flex shrink-0 items-center gap-2 text-[12px] text-canvas-muted">
              <span className="tabular-nums">{plural(searchableCount, "searchable file")}</span>
              {pending.length > 0 ? (
                indexButton
              ) : (
                <button
                  type="button"
                  disabled={listingQ.isFetching || web.isLoading}
                  onClick={() => void checkForChanges()}
                  className="linear-ghost-btn bordered h-[24px] px-2 text-[12px]"
                  title="Look for new and changed files"
                >
                  <RefreshCw size={12} className={listingQ.isFetching ? "animate-spin" : ""} />
                  <span>Check for changes</span>
                </button>
              )}
            </div>
          )
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-16">
        {listingQ.isError && (
          <div className="p-4">
            <ErrorBanner error={listingQ.error} onRetry={() => void listingQ.refetch()} />
          </div>
        )}
        {!run?.running && run && run.failures.length > 0 && (
          <details className="border-b border-canvas-border px-4 py-2 text-[12px]">
            <summary className="cursor-pointer text-[var(--status-urgent-text,var(--status-urgent))]">
              Couldn't read {plural(run.failures.length, "file")}
            </summary>
            <ul className="mt-1 space-y-0.5 text-canvas-muted">
              {run.failures.map((f, i) => (
                <li key={i}>
                  <span className="text-canvas-text">{f.name}</span>: {f.error}
                </li>
              ))}
            </ul>
          </details>
        )}

        {query !== "" && indexed.length > 0 ? (
          resultsQ.isError ? (
            <div className="p-4">
              <ErrorBanner error={resultsQ.error} onRetry={() => void resultsQ.refetch()} />
            </div>
          ) : !resultsQ.data ? (
            <ListSkeleton rows={6} />
          ) : groups.length === 0 ? (
            <EmptyState
              title={`Nothing found for “${query}”`}
              description={
                pending.length > 0
                  ? `${plural(pending.length, "file")} in this course ${pending.length === 1 ? "isn't" : "aren't"} indexed yet.`
                  : "Try fewer words or another spelling."
              }
            />
          ) : (
            <>
              <p role="status" className="px-4 pb-1 pt-3 text-[12px] text-canvas-muted">
                {resultsQ.data.truncated && "Showing the best matches: "}
                {plural(resultsQ.data.hits.length, "page")} in {plural(groups.length, "file")}
                {!resultsQ.data.exact &&
                  ". No page has this exact phrase, so these contain all of the words."}
              </p>
              <ul>
                {groups.map((g) => {
                  const { primaryName, secondaryLabel } = getFileDisplayMeta(g.file);
                  const pageWord = isPdfFile(g.file) ? "Page" : "Slide";
                  return (
                    <li key={g.key} className="border-b border-canvas-border px-4 py-3">
                      <div className="flex min-w-0 items-center gap-2 text-[13px]">
                        <FileTypeIcon file={g.file} size={15} />
                        <h3 className="truncate font-medium text-canvas-text">{primaryName}</h3>
                        <FileExtBadge file={g.file} />
                        {secondaryLabel && (
                          <span className="truncate text-[12px] text-canvas-muted">{secondaryLabel}</span>
                        )}
                      </div>
                      <ul className="mt-1.5">
                        {g.hits.map((hit) => (
                          <li key={hit.page}>
                            <button
                              type="button"
                              onClick={() => void openHit(hit)}
                              className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
                            >
                              <span className="w-16 shrink-0 text-[12px] font-medium text-[var(--accent-text)] tabular-nums">
                                {pageWord} {hit.page + 1}
                              </span>
                              <span className="min-w-0 flex-1 text-canvas-secondary">
                                <Snippet text={hit.snippet} />
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </>
          )
        ) : indexed.length > 0 ? (
          <EmptyState
            icon={<FileSearch size={24} />}
            title="Search inside this course's files"
            description="Type a word or phrase to see every slide and page that contains it."
          />
        ) : run?.running ? (
          <EmptyState
            icon={<FileSearch size={24} />}
            title="Reading this course's files"
            description="You can search as soon as the first file is ready, and use other pages meanwhile."
          />
        ) : listingQ.isError ? null : !listing || indexedQ.isLoading ? (
          <ListSkeleton rows={6} />
        ) : listing.searchable.length === 0 ? (
          <EmptyState
            icon={<FileSearch size={24} />}
            title="No PDFs or PowerPoint files found"
            description="Files, Modules and the linked course website have nothing that can be searched."
          />
        ) : (
          <EmptyState
            icon={<FileSearch size={24} />}
            title="Search inside this course's files"
            description={`Indexing downloads ${plural(pending.length, "PDF and PowerPoint file")}${
              pendingBytes > 0 ? ` (${formatBytes(pendingBytes)})` : ""
            } once to read the text. The text stays on this computer.`}
            action={indexButton}
          />
        )}

        {unsearchable.length > 0 && (
          <details className="px-4 py-3 text-[12px] text-canvas-muted">
            <summary className="cursor-pointer">
              {plural(unsearchable.length, "file")} can't be searched
            </summary>
            <ul className="mt-1.5 space-y-0.5">
              {unsearchable.map((f) => (
                <li key={f.key}>
                  <button
                    type="button"
                    onClick={() => setPreviewFile(f.file, [])}
                    className="text-canvas-text hover:text-[var(--accent-text)] hover:underline"
                  >
                    {getFileDisplayMeta(f.file).primaryName}
                  </button>
                  : {f.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
};
