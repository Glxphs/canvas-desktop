import React, { useMemo, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import { open as openDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Download,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import { externalSiteApi } from "@/lib/canvasApi";
import { loadCourseSyncManifest } from "@/lib/localData";
import {
  websiteFileToCanvasFile,
  type WebsiteFileItem,
} from "@/lib/courseWebsiteParser";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { isTransferStopped, useAppStore, watchStopAll } from "@/store/useAppStore";
import { useAnnotatedPdfs } from "@/hooks/useAnnotatedPdfs";
import { annotatedPdfKeyFor } from "@/lib/localData";
import { AnnotatedBadge } from "@/components/common/AnnotatedBadge";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import {
  classifyFileType,
  FILE_TYPE_FILTERS,
  matchesFileTypeFilter,
} from "@/lib/fileTypes";
import type { CanvasCourse } from "@/types/canvas";
import { DetailPageSkeleton, ErrorBanner } from "@/components/common/StateViews";
import {
  SyncStatusBadge,
  type OneDriveSyncStatus,
} from "@/components/common/SyncStatusBadge";

interface CourseOutletCtx {
  course: CanvasCourse;
  color: string;
}

export const WebsiteFilesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { course } = useOutletContext<CourseOutletCtx>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const annotatedKeys = useAnnotatedPdfs(cid).keys;
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const liveSyncStates = useAppStore((s) => s.liveSyncStates);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);

  const web = useCourseWebsite(cid, {
    course_code: course.course_code,
    name: course.name,
  });

  const [search, setSearch] = useState("");
  const [extFilter, setExtFilter] = useState<string>("all");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [downloadingBulk, setDownloadingBulk] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const manifest = useMemo(() => {
    void syncManifestVersion;
    return loadCourseSyncManifest(accountId, cid);
  }, [accountId, cid, syncManifestVersion]);

  const sectionsWithFiles = useMemo(() => {
    if (!web.parsed) return [];
    const q = search.trim().toLowerCase();

    return web.parsed.sections
      .map((sec) => {
        const matched = sec.files.filter((f) => {
          if (extFilter !== "all") {
            const info = classifyFileType({
              filename: f.fileName,
              title: f.title,
              ext: f.ext,
              url: f.url,
              content_type: f.mimeType,
            });
            if (!matchesFileTypeFilter(info, extFilter)) return false;
          }
          if (!q) return true;
          return (
            f.title.toLowerCase().includes(q) ||
            f.fileName.toLowerCase().includes(q) ||
            sec.title.toLowerCase().includes(q)
          );
        });
        return { section: sec, files: matched };
      })
      .filter((g) => g.files.length > 0);
  }, [web.parsed, search, extFilter]);

  const allVisibleFiles = useMemo(
    () => sectionsWithFiles.flatMap((g) => g.files),
    [sectionsWithFiles]
  );

  const getFileSyncInfo = (
    file: WebsiteFileItem
  ): { status: OneDriveSyncStatus; localPath?: string } => {
    const liveKey = `${cid}:website-file:${file.url}`;
    const live = liveSyncStates[liveKey];
    if (live === "downloading") return { status: "downloading" };
    if (live === "queued") return { status: "queued" };
    if (live === "error") return { status: "error" };
    const rec = manifest[`website-file:${file.url}`];
    if (rec?.path) return { status: "synced", localPath: rec.path };
    return { status: "unsynced" };
  };

  const openFileItem = async (file: WebsiteFileItem, groupFiles: WebsiteFileItem[]) => {
    if (file.previewable) {
      const playlist = groupFiles
        .filter((f) => f.previewable)
        .map((f, idx) => websiteFileToCanvasFile(f, idx));
      const target =
        playlist.find((p) => p.url === file.url) ?? websiteFileToCanvasFile(file, 0);
      setPreviewFile(target, playlist);
      return;
    }
    const pid = `ext-open-${Date.now()}`;
    setStatusMsg(`Opening ${file.fileName}…`);
    try {
      await externalSiteApi.openFileWithSystemApp(file.url, file.fileName, pid);
      setStatusMsg(null);
    } catch (err) {
      setStatusMsg(
        `Failed to open ${file.fileName}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const downloadSingleFile = async (file: WebsiteFileItem) => {
    const dest = await saveFileDialog({ defaultPath: file.fileName });
    if (!dest) return;
    const pid = `ext-dl-${Date.now()}`;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: file.fileName,
      destPath: dest,
      bytes: 0,
      total: null,
      status: "active",
    });
    try {
      await externalSiteApi.downloadFile(file.url, dest, pid);
      upsertTransfer({ id: pid, status: "done", destPath: dest });
      setStatusMsg(`Saved ${file.fileName}`);
      setTimeout(() => setStatusMsg(null), 2500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      upsertTransfer({ id: pid, status: "error", error: msg });
      setStatusMsg(isTransferStopped(msg) ? "Download stopped" : `Download failed: ${msg}`);
    }
  };

  const handleBulkDownload = async () => {
    if (selectedUrls.size === 0) return;
    const folder = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose download folder for ${course.course_code || course.name} Website Files`,
    });
    if (!folder || typeof folder !== "string") return;

    const chosen = allVisibleFiles.filter((f) => selectedUrls.has(f.url));
    setDownloadingBulk(true);
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;

    const stoppedAll = watchStopAll();
    for (const file of chosen) {
      if (stoppedAll()) break;
      const pid = `ext-bulk-${Date.now()}-${downloaded + skipped + failed}`;
      upsertTransfer({
        id: pid,
        kind: "download",
        name: file.fileName,
        bytes: 0,
        total: null,
        status: "active",
      });
      try {
        const res = await externalSiteApi.downloadToSubfolder(
          file.url,
          folder,
          file.sectionTitle,
          file.fileName,
          pid,
          true
        );
        if (res.status === "skipped") skipped++;
        else downloaded++;
        upsertTransfer({ id: pid, status: "done", destPath: res.path });
      } catch (err) {
        if (isTransferStopped(err)) {
          if (stoppedAll()) break;
          continue; // only this file was stopped (downloads panel)
        }
        failed++;
        upsertTransfer({
          id: pid,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    setDownloadingBulk(false);
    setSelectMode(false);
    setSelectedUrls(new Set());
    const parts = [`${downloaded} downloaded`];
    if (skipped > 0) parts.push(`${skipped} skipped`);
    if (failed > 0) parts.push(`${failed} failed`);
    setStatusMsg(`${stoppedAll() ? "Stopped. " : ""}Website files: ${parts.join(", ")}`);
    setTimeout(() => setStatusMsg(null), 3500);
  };

  if (!web.config) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-10 text-center">
        <Globe size={24} className="mx-auto text-canvas-muted" />
        <h2 className="mt-2 text-[14.5px] font-semibold text-canvas-text">
          No course website linked
        </h2>
        <p className="mt-1 text-[12.5px] text-canvas-muted">
          Link a course website first to browse and download all its files grouped by section.
        </p>
        <Link
          to={`/courses/${cid}/website`}
          className="linear-primary-btn mt-4 inline-flex"
        >
          Link Course Website
        </Link>
      </div>
    );
  }

  if (web.isLoading) {
    return <DetailPageSkeleton />;
  }

  if (web.authRequired) {
    return (
      <div className="mx-auto max-w-xl px-6 py-10 text-center">
        <p className="text-[13px] text-canvas-muted">
          This course website requires sign-in before files can be listed.
        </p>
        <Link
          to={`/courses/${cid}/website`}
          className="linear-primary-btn mt-3 inline-flex"
        >
          Sign in to Course Website
        </Link>
      </div>
    );
  }

  if (web.error) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-8">
        <ErrorBanner error={web.error} onRetry={() => web.refetch()} />
      </div>
    );
  }

  const totalCount = web.parsed?.allFiles.length ?? 0;
  const allVisibleSelected =
    allVisibleFiles.length > 0 &&
    allVisibleFiles.every((f) => selectedUrls.has(f.url));

  const toggleGroupSelection = (files: WebsiteFileItem[]) => {
    const next = new Set(selectedUrls);
    const allInGroup = files.every((f) => next.has(f.url));
    if (allInGroup) {
      files.forEach((f) => next.delete(f.url));
    } else {
      files.forEach((f) => next.add(f.url));
    }
    setSelectedUrls(next);
  };

  const toggleSectionCollapsed = (secId: string) => {
    const next = new Set(collapsedSections);
    if (next.has(secId)) next.delete(secId);
    else next.add(secId);
    setCollapsedSections(next);
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-border pb-3.5">
        <div className="min-w-0">
          <h2 className="text-[20px] font-semibold tracking-tight text-canvas-text">
            Website Files
          </h2>
          <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-canvas-muted">
            <span className="truncate font-mono">{web.parsed?.host}</span>
            <span>·</span>
            <span>
              {totalCount} {totalCount === 1 ? "file" : "files"} across{" "}
              {sectionsWithFiles.length}{" "}
              {sectionsWithFiles.length === 1 ? "section" : "sections"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {totalCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const next = !selectMode;
                setSelectMode(next);
                if (!next) setSelectedUrls(new Set());
              }}
              className={`linear-ghost-btn bordered ${
                selectMode ? "border-[var(--accent)] text-[var(--accent-text)]" : ""
              }`}
            >
              <CheckSquare size={13} />
              <span>{selectMode ? "Done" : "Select"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => web.refetch()}
            title="Refresh website"
            className="linear-icon-btn"
          >
            <RefreshCw size={13} className={web.isFetching ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Search & Type Filter Bar */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search
            size={13}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-canvas-muted"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter website files by name or section…"
            className="linear-input w-full py-1.5 pr-7 pl-8 text-[12.5px]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-canvas-muted hover:text-canvas-text"
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {FILE_TYPE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setExtFilter(f.id)}
              className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                extFilter === f.id
                  ? "border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent-text)]"
                  : "border-canvas-border text-canvas-muted hover:text-canvas-text"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Selection Bar */}
      {selectMode && allVisibleFiles.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-canvas-border bg-canvas-surface px-3.5 py-2">
          <div className="flex items-center gap-3 text-[12px]">
            <span className="font-medium text-canvas-text">
              {selectedUrls.size} selected
            </span>
            <button
              type="button"
              onClick={() => {
                if (allVisibleSelected) setSelectedUrls(new Set());
                else setSelectedUrls(new Set(allVisibleFiles.map((f) => f.url)));
              }}
              className="text-[var(--accent-text)] hover:underline"
            >
              {allVisibleSelected ? "Deselect all" : "Select all"}
            </button>
          </div>

          <button
            type="button"
            disabled={selectedUrls.size === 0 || downloadingBulk}
            onClick={handleBulkDownload}
            className="linear-primary-btn text-[12px]"
          >
            {downloadingBulk ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Download size={13} />
            )}
            <span>Download selected ({selectedUrls.size})</span>
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="mt-3 rounded-md border border-canvas-border bg-canvas-surface px-3 py-2 text-[12px] text-canvas-text">
          {statusMsg}
        </div>
      )}

      {/* Grouped Sections */}
      {sectionsWithFiles.length === 0 ? (
        <div className="mt-8 rounded-lg border border-dashed border-canvas-border px-6 py-12 text-center">
          <FolderOpen size={22} className="mx-auto text-canvas-muted" />
          <div className="mt-2 text-[13px] font-medium text-canvas-text">
            No matching files
          </div>
          <div className="mt-0.5 text-[12px] text-canvas-muted">
            {search || extFilter !== "all"
              ? "Try clearing your search or file type filter."
              : "No downloadable files were detected on this course website."}
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {sectionsWithFiles.map(({ section, files }) => {
            const collapsed = collapsedSections.has(section.id);
            const allGroupSelected =
              files.length > 0 && files.every((f) => selectedUrls.has(f.url));

            return (
              <section
                key={section.id}
                className="overflow-hidden rounded-md border border-canvas-border bg-canvas-surface"
              >
                {/* Section Header */}
                <div className="flex items-center justify-between gap-2 border-b border-canvas-border bg-[var(--bg-surface-alt)] px-3.5 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {selectMode && (
                      <button
                        type="button"
                        onClick={() => toggleGroupSelection(files)}
                        className="shrink-0 text-canvas-muted hover:text-canvas-text"
                        title={
                          allGroupSelected
                            ? `Deselect ${section.title}`
                            : `Select all in ${section.title}`
                        }
                      >
                        {allGroupSelected ? (
                          <CheckSquare
                            size={15}
                            className="text-[var(--accent-text)]"
                          />
                        ) : (
                          <Square size={15} />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleSectionCollapsed(section.id)}
                      className="flex min-w-0 items-center gap-1.5 text-left"
                    >
                      {collapsed ? (
                        <ChevronRight size={14} className="shrink-0 text-canvas-muted" />
                      ) : (
                        <ChevronDown size={14} className="shrink-0 text-canvas-muted" />
                      )}
                      <span className="truncate text-[13px] font-semibold text-canvas-text">
                        {section.title}
                      </span>
                      <span className="rounded bg-[var(--bg-badge)] px-1.5 py-0.5 font-mono text-[11px] text-canvas-muted tabular-nums">
                        {files.length}
                      </span>
                    </button>
                  </div>

                  <Link
                    to={`/courses/${cid}/website/${section.id}`}
                    className="shrink-0 text-[11.5px] text-canvas-muted transition-colors hover:text-[var(--accent-text)]"
                  >
                    Open section →
                  </Link>
                </div>

                {/* Files in Section */}
                {!collapsed && (
                  <div className="divide-y divide-canvas-border">
                    {files.map((file) => {
                      const checked = selectedUrls.has(file.url);
                      const syncInfo = getFileSyncInfo(file);
                      return (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 transition-colors hover:bg-[var(--bg-hover)]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (selectMode) {
                                const next = new Set(selectedUrls);
                                if (next.has(file.url)) next.delete(file.url);
                                else next.add(file.url);
                                setSelectedUrls(next);
                              } else {
                                openFileItem(file, files);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            {selectMode ? (
                              checked ? (
                                <CheckSquare
                                  size={15}
                                  className="shrink-0 text-[var(--accent-text)]"
                                />
                              ) : (
                                <Square
                                  size={15}
                                  className="shrink-0 text-canvas-muted"
                                />
                              )
                            ) : (
                              <FileTypeIcon
                                file={{
                                  filename: file.fileName,
                                  title: file.title,
                                  ext: file.ext,
                                  url: file.url,
                                  content_type: file.mimeType,
                                }}
                                size={15}
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium text-canvas-text">
                                {file.title}
                              </div>
                              <div className="truncate font-mono text-[11px] text-canvas-muted">
                                {file.fileName}
                              </div>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {annotatedKeys.has(
                              annotatedPdfKeyFor({ id: 0, url: file.url, is_external: true })
                            ) && <AnnotatedBadge />}
                            <SyncStatusBadge
                              status={syncInfo.status}
                              localPath={syncInfo.localPath}
                            />
                            <FileExtBadge
                              file={{
                                filename: file.fileName,
                                title: file.title,
                                ext: file.ext,
                                url: file.url,
                                content_type: file.mimeType,
                              }}
                            />
                            {!selectMode && (
                              <button
                                type="button"
                                onClick={() => downloadSingleFile(file)}
                                title="Save file"
                                className="linear-icon-btn"
                              >
                                <Download size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
