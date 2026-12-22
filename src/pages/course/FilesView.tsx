import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { open as openDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckSquare,
  Download,
  Eye,
  FileSearch,
  Folder,
  Lock,
  Search,
  Square,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatBytes, formatDateShort } from "@/lib/format";
import {
  loadCourseSyncConfig,
  loadCourseSyncManifest,
  type SyncedItemRecord,
} from "@/lib/localData";
import { deduplicateFilename, useBatchSelection } from "@/hooks/useBatchSelection";
import {
  SyncStatusBadge,
  type OneDriveSyncStatus,
} from "@/components/common/SyncStatusBadge";
import { AppDialog } from "@/components/common/AppDialog";
import { isTransferStopped, useAppStore, watchStopAll } from "@/store/useAppStore";
import { useAnnotatedPdfs } from "@/hooks/useAnnotatedPdfs";
import { AnnotatedBadge } from "@/components/common/AnnotatedBadge";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import {
  classifyFileType,
  FILE_TYPE_COMPACT_FILTERS,
  FILE_TYPE_FILTERS,
  matchesFileTypeFilter,
  type FileTypeFilterId,
} from "@/lib/fileTypes";
import { Loader2 } from "lucide-react";
import type { CanvasCourse, CanvasFile } from "@/types/canvas";
import { EmptyState, ErrorBanner, ListSkeleton } from "@/components/common/StateViews";

interface SelectedFileMeta {
  id: number;
  display_name: string;
  url: string;
  size: number;
  folder_id?: number;
  subfolder: string;
}

export const FilesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { course } = useOutletContext<{ course?: CanvasCourse }>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const annotatedKeys = useAnnotatedPdfs(cid).keys;
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const stopTransfer = useAppStore((s) => s.stopTransfer);
  const liveSyncStates = useAppStore((s) => s.liveSyncStates);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);

  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<FileTypeFilterId>("all");
  const [sortKey, setSortKey] = useState<"name" | "updated" | "size">("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [downloadIsError, setDownloadIsError] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const [manifest, setManifest] = useState<Record<string, SyncedItemRecord>>(() =>
    loadCourseSyncManifest(accountId, cid)
  );
  const [existsMap, setExistsMap] = useState<Record<string, boolean>>({});
  const [selectMode, setSelectMode] = useState(false);
  const cancelRef = useRef(false);
  const activePidRef = useRef<string | null>(null);

  const foldersQ = useQuery({
    queryKey: ["folders", cid],
    queryFn: () => canvasApi.getFolders(cid),
  });

  const filesQ = useQuery({
    queryKey: ["files", cid, selectedFolderId, search],
    queryFn: () =>
      selectedFolderId
        ? canvasApi.getFolderFiles(selectedFolderId, search || undefined)
        : canvasApi.getCourseFiles(cid, search || undefined),
  });

  const hasSyncFolder = Boolean(loadCourseSyncConfig(accountId, cid).folderPath);

  useEffect(() => {
    setManifest(loadCourseSyncManifest(accountId, cid));
  }, [accountId, cid, syncManifestVersion]);

  useEffect(() => {
    setSelectMode(false);
    setReviewOpen(false);
  }, [accountId, cid]);

  useEffect(() => {
    const paths = Object.values(manifest)
      .map((r) => r.path)
      .filter(Boolean);
    if (paths.length === 0) {
      setExistsMap({});
      return;
    }
    let cancelled = false;
    canvasApi
      .checkFilesExist(paths)
      .then((res) => {
        if (!cancelled) setExistsMap(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [manifest]);

  const rawFolders = foldersQ.data ?? [];
  const rawFiles = filesQ.data ?? [];

  const folders = useMemo(() => {
    const sorted = rawFolders
      .slice()
      .sort((a, b) => (a.full_name || a.name).localeCompare(b.full_name || b.name));
    const hasSubfolders = sorted.some(
      (f) =>
        (f.full_name || f.name)
          .replace(/^course files\/?/i, "")
          .split("/")
          .filter(Boolean).length > 0
    );
    return sorted
      .filter((f) => {
        const isRoot =
          (f.full_name || f.name).trim().toLowerCase() === "course files" ||
          f.name.trim().toLowerCase() === "course files";
        return !(isRoot && hasSubfolders && f.files_count === 0);
      })
      .map((f) => {
        const cleaned = (f.full_name || f.name)
          .replace(/^course files\/?/i, "")
          .split("/")
          .filter(Boolean);
        const depth = Math.max(0, cleaned.length - 1);
        const isRoot =
          cleaned.length === 0 || f.name.trim().toLowerCase() === "course files";
        return {
          ...f,
          name: isRoot ? "Root files" : f.name,
          depth,
        };
      });
  }, [rawFolders]);

  const files = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    const filtered =
      typeFilter === "all"
        ? rawFiles
        : rawFiles.filter((f) => matchesFileTypeFilter(classifyFileType(f), typeFilter));
    return filtered.slice().sort((a, b) => {
      if (sortKey === "size") return ((a.size ?? 0) - (b.size ?? 0)) * dir;
      if (sortKey === "updated") {
        const da = a.updated_at ?? a.created_at ?? "";
        const db = b.updated_at ?? b.created_at ?? "";
        return da.localeCompare(db) * dir;
      }
      return (a.display_name || a.filename || "").localeCompare(b.display_name || b.filename || "") * dir;
    });
  }, [rawFiles, sortDir, sortKey, typeFilter]);

  const toggleSort = (key: "name" | "updated" | "size") => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const sortIcon = (key: "name" | "updated" | "size") => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="opacity-45" />;
    return sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  const folderNameMap = useMemo(
    () => new Map(folders.map((f) => [f.id, f.name])),
    [folders]
  );

  const selectionScope = `${accountId ?? ""}:${cid}`;
  const visibleSelectableItems = useMemo(
    () =>
      files.map((f) => ({
        id: f.id,
        selectable: !f.locked_for_user && Boolean(f.url),
        meta: {
          id: f.id,
          display_name: f.display_name,
          url: f.url,
          size: f.size,
          folder_id: f.folder_id,
          subfolder: (f.folder_id && folderNameMap.get(f.folder_id)) || "Files",
        } satisfies SelectedFileMeta,
      })),
    [files, folderNameMap]
  );

  const selection = useBatchSelection<number, SelectedFileMeta>(
    selectionScope,
    visibleSelectableItems
  );

  useEffect(() => {
    if (!selectMode || reviewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectMode(false);
        selection.clearAll();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewOpen, selectMode, selection]);

  const recordByFileId = useMemo(() => {
    const map = new Map<number, SyncedItemRecord>();
    for (const rec of Object.values(manifest)) {
      if (rec.kind !== "file") continue;
      if (rec.contentId != null) map.set(rec.contentId, rec);
      if (rec.key.startsWith("course-file:")) map.set(rec.itemId, rec);
    }
    return map;
  }, [manifest]);

  const getBadgeState = (
    f: CanvasFile
  ): { status: OneDriveSyncStatus; localPath?: string } => {
    const live = liveSyncStates[`${cid}:course-file:${f.id}`];
    if (live) return { status: live };
    const rec = recordByFileId.get(f.id);
    if (!rec) return { status: "unsynced" };
    if (existsMap[rec.path] === false) {
      return { status: "missing", localPath: rec.path };
    }
    return { status: "synced", localPath: rec.path };
  };

  const handleDownload = async (file: CanvasFile) => {
    const dest = await saveFileDialog({ defaultPath: file.display_name });
    if (!dest) return;
    const pid = `file-dl-${cid}-${file.id}-${Date.now()}`;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: file.display_name,
      destPath: dest,
      bytes: 0,
      total: file.size ?? null,
      status: "active",
    });
    setDownloadIsError(false);
    setDownloadMsg(`Downloading ${file.display_name}…`);
    try {
      await canvasApi.downloadFile(file.url, dest, pid);
      upsertTransfer({ id: pid, status: "done", destPath: dest });
      setDownloadIsError(false);
      setDownloadMsg(`Saved ${file.display_name}`);
      setTimeout(() => setDownloadMsg(null), 3000);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      upsertTransfer({ id: pid, status: "error", error: errMsg });
      setDownloadIsError(true);
      setDownloadMsg(isTransferStopped(errMsg) ? "Download stopped" : `Download failed: ${errMsg}`);
    }
  };

  const handleDownloadSelected = async () => {
    // Snapshot reviewed selection at batch start
    const snapshot = selection.selectedEntries.map((e) => e.meta);
    if (snapshot.length === 0) return;

    const picked = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose folder for ${course?.course_code || "course"} files`,
    });
    if (!picked || typeof picked !== "string") return;

    setReviewOpen(false);
    cancelRef.current = false;
    const stoppedAll = watchStopAll();
    const isCancelled = () => cancelRef.current || stoppedAll();
    setDlBusy(true);
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let cancelled = false;
    const usedNamesByFolder = new Map<string, Set<string>>();

    for (let i = 0; i < snapshot.length; i++) {
      if (isCancelled()) {
        cancelled = true;
        break;
      }
      const f = snapshot[i];
      if (!f.url) {
        skipped++;
        continue;
      }
      const folderKey = f.subfolder.toLowerCase();
      if (!usedNamesByFolder.has(folderKey)) {
        usedNamesByFolder.set(folderKey, new Set());
      }
      const safeFileName = deduplicateFilename(
        f.display_name,
        usedNamesByFolder.get(folderKey)!
      );

      setDownloadMsg(`Downloading ${i + 1} / ${snapshot.length}: ${safeFileName}…`);
      const pid = `files-dl-${cid}-${f.id}-${Date.now()}`;
      activePidRef.current = pid;
      upsertTransfer({
        id: pid,
        kind: "download",
        name: safeFileName,
        bytes: 0,
        total: f.size ?? null,
        status: "active",
      });
      try {
        // Refresh download URL reference when possible
        let downloadUrl = f.url;
        try {
          const fresh = await canvasApi.getCourseFile(cid, f.id);
          if (fresh.locked_for_user) {
            skipped++;
            upsertTransfer({ id: pid, status: "skipped" });
            continue;
          }
          if (fresh.url) downloadUrl = fresh.url;
        } catch {
          // fall back to captured URL if metadata refresh is unavailable
        }
        const res = await canvasApi.downloadToSubfolder({
          fileUrl: downloadUrl,
          rootDir: picked,
          subfolder: f.subfolder,
          fileName: safeFileName,
          progressId: pid,
          skipExisting: false,
        });
        downloaded++;
        upsertTransfer({ id: pid, status: "done", destPath: res.path });
      } catch (e) {
        if (isTransferStopped(e)) {
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          continue; // only this file was stopped (downloads panel)
        }
        failed++;
        upsertTransfer({
          id: pid,
          status: "error",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    const remaining = Math.max(0, snapshot.length - downloaded - skipped - failed);
    setDlBusy(false);
    const parts = [`${downloaded} downloaded`];
    if (skipped) parts.push(`${skipped} skipped`);
    if (failed) parts.push(`${failed} failed`);
    if (remaining) parts.push(`${remaining} remaining`);
    setDownloadMsg(`${cancelled ? "Stopped" : "Batch complete"}: ${parts.join(", ")}`);
    setTimeout(() => setDownloadMsg(null), 6000);
  };

  const selectedFolderName =
    selectedFolderId !== null ? folderNameMap.get(selectedFolderId) ?? null : null;

  const showSelectionBar = selectMode || selection.totalSelectedCount > 0;
  const tallyLabel =
    selection.hiddenSelectedCount > 0
      ? `${selection.totalSelectedCount} selected · ${selection.hiddenSelectedCount} hidden`
      : `${selection.totalSelectedCount} selected`;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="sr-only" aria-live="polite">
        {selection.totalSelectedCount > 0 ? tallyLabel : ""}
      </div>

      <div className="linear-fstrip justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
            <Search size={13} className="text-canvas-muted" />
            <input
              aria-label="Filter files"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter files…"
              className="w-36 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-44"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="text-canvas-muted hover:text-canvas-text"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {folders.length > 0 && (
            <select
              aria-label="Filter by folder"
              value={selectedFolderId === null ? "" : String(selectedFolderId)}
              onChange={(e) =>
                setSelectedFolderId(e.target.value ? Number(e.target.value) : null)
              }
              className="linear-input files-folder-select max-w-[180px] py-1 text-[12.5px]"
            >
              <option value="">All course files</option>
              {folders.map((folder) => (
                <option key={folder.id} value={String(folder.id)}>
                  {folder.depth > 0 ? `${"\u00a0".repeat(folder.depth * 2)}└ ` : ""}
                  {folder.name} ({folder.files_count})
                </option>
              ))}
            </select>
          )}
          <div
            className="linear-seg files-type-tabs"
            role="group"
            aria-label="Filter files by type"
          >
            {FILE_TYPE_COMPACT_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={typeFilter === f.id}
                onClick={() => setTypeFilter(f.id)}
                className={`linear-seg-tab ${
                  typeFilter === f.id ? "active" : ""
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <select
            aria-label="Filter files by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as FileTypeFilterId)}
            className="linear-input files-type-select py-0.5 text-[12px]"
          >
            {FILE_TYPE_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.id === "all" ? "All types" : f.label}
              </option>
            ))}
          </select>
          {selectedFolderName && (
            <button
              type="button"
              onClick={() => setSelectedFolderId(null)}
              title="Clear folder filter"
              className="inline-flex h-[22px] max-w-[160px] items-center gap-1 rounded-full border border-canvas-border bg-[var(--bg-surface)] px-2 text-[11.5px] text-canvas-secondary hover:border-[var(--border-strong)] hover:text-canvas-text"
            >
              <Folder size={11} className="shrink-0" />
              <span className="truncate">{selectedFolderName}</span>
              <X size={11} className="shrink-0" />
            </button>
          )}
          {downloadMsg && (
            <span
              role={downloadIsError ? "alert" : "status"}
              className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${
                downloadIsError
                  ? "text-[var(--status-urgent-text,var(--status-urgent))]"
                  : "text-[var(--accent-text)]"
              }`}
            >
              <span>{downloadMsg}</span>
              {downloadIsError && (
                <button
                  type="button"
                  aria-label="Dismiss download error"
                  onClick={() => {
                    setDownloadMsg(null);
                    setDownloadIsError(false);
                  }}
                  className="text-canvas-muted hover:text-canvas-text"
                >
                  <X size={12} />
                </button>
              )}
            </span>
          )}
          {dlBusy && (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
                if (activePidRef.current) stopTransfer(activePidRef.current);
                setDownloadMsg("Stopping…");
              }}
              className="inline-flex h-[22px] items-center gap-1 rounded border border-[var(--status-urgent)]/40 bg-[var(--status-urgent)]/10 px-2 text-[11.5px] font-medium text-[var(--status-urgent-text,var(--status-urgent))] hover:bg-[var(--status-urgent)]/20"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            to={`/courses/${cid}/search`}
            className="linear-ghost-btn bordered h-[24px] px-2 text-[12px]"
            title="Search the text inside PDFs and slides"
          >
            <FileSearch size={12} />
            <span className="btn-label">Search inside</span>
          </Link>
          {(files.length > 0 || selection.totalSelectedCount > 0) && (
            <button
              type="button"
              aria-pressed={selectMode}
              onClick={() => {
                setSelectMode((v) => {
                  if (v) selection.clearAll();
                  return !v;
                });
              }}
              className={`linear-ghost-btn bordered h-[24px] px-2 text-[12px] ${
                selectMode ? "active text-[var(--accent-text)]" : ""
              }`}
            >
              <CheckSquare size={12} />
              <span className="btn-label">{selectMode ? "Done" : "Select"}</span>
            </button>
          )}
          <span className="ml-1 tabular-nums">
            {files.length} {files.length === 1 ? "file" : "files"}
          </span>
        </div>
      </div>

      {selectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--accent-tint)] px-4 py-1.5 text-[12px]">
          <span className="font-medium text-[var(--accent-text)]">
            Selection mode{" "}
            <span className="font-normal text-canvas-muted">
              (Shift+Click for range · locked files excluded)
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => selection.selectVisible()}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px]"
            >
              Select visible
            </button>
            <button
              type="button"
              disabled={selection.visibleSelectedCount === 0}
              onClick={() => selection.clearVisible()}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px] disabled:opacity-45"
            >
              Clear visible
            </button>
            <button
              type="button"
              disabled={selection.totalSelectedCount === 0}
              onClick={() => selection.clearAll()}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px] disabled:opacity-45"
            >
              Clear all
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Folder Sidebar (collapses to inline selector below 740px workspace width) */}
        <aside aria-label="Course folders" className="files-folder-rail">
          <button
            type="button"
            onClick={() => setSelectedFolderId(null)}
            className="nav-item"
            data-active={selectedFolderId === null}
          >
            <Folder size={14} />
            <span className="truncate">All course files</span>
          </button>
          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setSelectedFolderId(folder.id)}
              className="nav-item"
              style={
                folder.depth > 0
                  ? { paddingLeft: `${8 + Math.min(folder.depth, 4) * 12}px` }
                  : undefined
              }
              data-active={selectedFolderId === folder.id}
            >
              <Folder size={14} />
              <span className="min-w-0 flex-1 truncate text-left">
                {folder.name}
              </span>
              <span className="text-[11px] text-canvas-muted tabular-nums">
                {folder.files_count}
              </span>
            </button>
          ))}
        </aside>

        {/* Flat File Table */}
        <div className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain pb-16">
          {filesQ.isLoading ? (
            <ListSkeleton rows={8} />
          ) : filesQ.isError ? (
            String(filesQ.error).includes("403") ||
            String(filesQ.error).toLowerCase().includes("unauthorized") ? (
              <EmptyState
                icon={<Lock size={28} />}
                title="Course Files are restricted"
                description="Your instructor has disabled direct browsing of the Files tab. You can still open individual files directly from Modules or Assignments."
              />
            ) : (
              <div className="p-4">
                <ErrorBanner error={filesQ.error} onRetry={() => filesQ.refetch()} />
              </div>
            )
          ) : files.length === 0 ? (
            <EmptyState
              title={search || typeFilter !== "all" ? "No matching files" : "No files here"}
              description={
                search || typeFilter !== "all"
                  ? "No files match your filter."
                  : "This folder contains no accessible files."
              }
              action={
                search || typeFilter !== "all" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setTypeFilter("all");
                    }}
                    className="linear-ghost-btn bordered"
                  >
                    Clear filters
                  </button>
                ) : undefined
              }
            />
          ) : (
            <table className="w-full table-fixed text-left text-[13px]">
              <thead className="sticky top-0 z-[1] border-b border-canvas-border bg-[var(--bg-group-head)] text-[12.5px] font-semibold text-canvas-muted backdrop-blur-sm">
                <tr>
                  {selectMode && (
                    <th className="w-9 py-2 pl-4 pr-1">
                      <input
                        type="checkbox"
                        checked={selection.allVisibleSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = selection.someVisibleSelected;
                        }}
                        onChange={() => {
                          if (selection.allVisibleSelected) selection.clearVisible();
                          else selection.selectVisible();
                        }}
                        aria-label="Select all visible files"
                        className="accent-[var(--accent)]"
                      />
                    </th>
                  )}
                  <th
                    className="px-4 py-2"
                    aria-sort={
                      sortKey === "name"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("name")}
                      className="inline-flex items-center gap-1 hover:text-canvas-text"
                    >
                      <span>Name</span>
                      {sortIcon("name")}
                    </button>
                  </th>
                  <th
                    className="files-col-updated w-[122px] px-3 py-2"
                    aria-sort={
                      sortKey === "updated"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("updated")}
                      className="inline-flex items-center gap-1 hover:text-canvas-text"
                    >
                      <span>Updated</span>
                      {sortIcon("updated")}
                    </button>
                  </th>
                  <th
                    className="files-col-size w-[84px] px-3 py-2 text-right"
                    aria-sort={
                      sortKey === "size"
                        ? sortDir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort("size")}
                      className="inline-flex items-center justify-end gap-1 hover:text-canvas-text"
                    >
                      <span>Size</span>
                      {sortIcon("size")}
                    </button>
                  </th>
                  <th className="w-[82px] px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-border">
                {files.map((f) => {
                  const locked = Boolean(f.locked_for_user || !f.url);
                  const isSelected = selection.selectedMap.has(f.id);
                  const badge = getBadgeState(f);
                  const meta: SelectedFileMeta = {
                    id: f.id,
                    display_name: f.display_name,
                    url: f.url,
                    size: f.size,
                    folder_id: f.folder_id,
                    subfolder: (f.folder_id && folderNameMap.get(f.folder_id)) || "Files",
                  };

                  return (
                    <tr
                      key={f.id}
                      onClick={(e) => {
                        if (locked) return;
                        if (selectMode) {
                          selection.toggleItem(f.id, meta, e.shiftKey);
                          return;
                        }
                        setPreviewFile(f, files);
                      }}
                      className={`transition-colors hover:bg-[var(--bg-hover)] ${
                        !locked ? "cursor-pointer" : ""
                      } ${isSelected ? "bg-[var(--bg-selected)]" : ""}`}
                    >
                      {selectMode && (
                        <td className="w-9 py-2 pl-4 pr-1">
                          {locked ? (
                            <Lock
                              size={12}
                              aria-label={`${f.display_name} is locked`}
                              className="text-canvas-muted"
                            />
                          ) : (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) =>
                                selection.toggleItem(
                                  f.id,
                                  meta,
                                  (e.nativeEvent as MouseEvent).shiftKey
                                )
                              }
                              aria-label={`Select ${f.display_name}`}
                              className="accent-[var(--accent)]"
                            />
                          )}
                        </td>
                      )}
                      <td className="px-4 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {locked ? (
                            <span
                              className="flex min-w-0 items-center gap-2 text-left font-medium text-canvas-muted"
                              title="This file is locked by your instructor"
                            >
                              <Lock size={14} className="shrink-0 text-canvas-muted" />
                              <span className="truncate">{f.display_name}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                if (selectMode) return;
                                e.stopPropagation();
                                setPreviewFile(f, files);
                              }}
                              className="flex min-w-0 items-center gap-2 text-left font-medium text-canvas-text hover:text-[var(--accent-text)] hover:underline"
                            >
                              <FileTypeIcon file={f} size={15} />
                              <span className="truncate">{f.display_name}</span>
                            </button>
                          )}
                          {!locked && <FileExtBadge file={f} className="hidden sm:inline-flex" />}
                          {locked && (
                            <span className="linear-pill shrink-0 text-[11px] text-canvas-muted">
                              Locked
                            </span>
                          )}
                          {annotatedKeys.has(`file:${f.id}`) && <AnnotatedBadge />}
                          <SyncStatusBadge
                            status={badge.status}
                            localPath={badge.localPath}
                            showUnsynced={hasSyncFolder}
                          />
                        </div>
                      </td>
                      <td className="files-col-updated px-3 py-2 whitespace-nowrap text-[12px] text-canvas-muted tabular-nums">
                        {formatDateShort(f.updated_at ?? f.created_at)}
                      </td>
                      <td className="files-col-size px-3 py-2 text-right whitespace-nowrap text-[12px] text-canvas-muted tabular-nums">
                        {formatBytes(f.size)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={locked}
                            title={locked ? "Locked by instructor" : "Preview"}
                            aria-label={`Preview ${f.display_name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!locked) setPreviewFile(f, files);
                            }}
                            className="linear-icon-btn disabled:opacity-40"
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={locked}
                            title="Download"
                            aria-label={`Download ${f.display_name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownload(f);
                            }}
                            className="linear-icon-btn disabled:opacity-40"
                          >
                            <Download size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Sticky Bottom Action Bar (stays visible whenever any items are selected, even if hidden by filter/folder) */}
      {showSelectionBar && selection.totalSelectedCount > 0 && (
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 border-t border-canvas-border bg-[var(--bg-surface)] px-4 py-2.5 shadow-[0_-6px_20px_rgba(0,0,0,0.16)]">
          <div className="flex items-center gap-2.5">
            <span className="text-[12.5px] font-semibold text-canvas-text tabular-nums">
              {tallyLabel}
            </span>
            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              className="text-[12px] font-medium text-[var(--accent-text)] hover:underline"
            >
              Review selection
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={dlBusy}
              onClick={handleDownloadSelected}
              className="linear-primary-btn h-[28px] px-3 text-[12px]"
            >
              {dlBusy ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Download size={12} />
              )}
              <span>Download selected</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectMode(false);
                selection.clearAll();
              }}
              aria-label="Clear selection and exit"
              className="linear-icon-btn h-7 w-7"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Review Selection Dialog */}
      <AppDialog
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title={`Selected files (${selection.totalSelectedCount})`}
        description="Files kept across folders and filters will all be included in this download."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                selection.clearAll();
                setReviewOpen(false);
              }}
              className="linear-ghost-btn bordered mr-auto"
            >
              Clear all
            </button>
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              className="linear-ghost-btn bordered"
            >
              Close
            </button>
            <button
              type="button"
              disabled={dlBusy || selection.totalSelectedCount === 0}
              onClick={handleDownloadSelected}
              className="linear-primary-btn"
            >
              <Download size={13} />
              <span>Download {selection.totalSelectedCount}</span>
            </button>
          </>
        }
      >
        <div className="divide-y divide-canvas-border">
          {selection.selectedEntries.map(({ id, meta }) => (
            <div key={id} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-canvas-text">
                  {meta.display_name}
                </div>
                <div className="truncate text-[11px] text-canvas-muted">
                  {meta.subfolder} · {formatBytes(meta.size)}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Remove ${meta.display_name} from selection`}
                onClick={() => selection.removeItem(id)}
                className="linear-icon-btn h-6 w-6"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      </AppDialog>
    </div>
  );
};
