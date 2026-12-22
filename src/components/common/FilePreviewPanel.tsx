import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { canvasApi, externalSiteApi } from "@/lib/canvasApi";
import { formatBytes, getDownloadFileName, getFileDisplayMeta } from "@/lib/format";
import { classifyFileType } from "@/lib/fileTypes";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import {
  toExternalMediaProxyUrl,
  toLocalMediaProxyUrl,
  toMediaProxyUrl,
} from "@/lib/htmlSanitizer";
import {
  annotatedPdfKeyFor,
  findSyncedFileByCanvasFileId,
  findSyncedFileByUrl,
  isPdfFile,
  loadVideoTimestamp,
  saveVideoTimestamp,
} from "@/lib/localData";
import { isTransferStopped, useAppStore } from "@/store/useAppStore";
import { useFileIndexStore } from "@/store/useFileIndexStore";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import { flushActiveAnnotator } from "@/components/pdf/annotatorFlush";

const MIN_WIDTH = 340;
const DEFAULT_WIDTH = 560;
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

// The PDF engine is large; only load it when a PDF is opened
const PdfAnnotator = lazy(() => import("@/components/pdf/PdfAnnotator"));

export const FilePreviewPanel: React.FC = () => {
  const requestedFile = useAppStore((s) => s.previewFile);
  // A PDF being annotated saves its last edits before the panel closes or shows another file
  const [file, setShownFile] = useState(requestedFile);
  useEffect(() => {
    let cancelled = false;
    void flushActiveAnnotator().then(() => {
      if (!cancelled) setShownFile(requestedFile);
    });
    return () => {
      cancelled = true;
    };
  }, [requestedFile]);
  // A search result's page only applies to the file it was opened with
  useEffect(() => {
    const { pageTarget, setPageTarget } = useFileIndexStore.getState();
    if (!pageTarget) return;
    if (!requestedFile || annotatedPdfKeyFor(requestedFile) !== pageTarget.fileKey) setPageTarget(null);
  }, [requestedFile]);
  const playlist = useAppStore((s) => s.previewPlaylist);
  const returnToWebPage = useAppStore((s) => s.returnToWebPage);
  const returnFromPreviewToWebPage = useAppStore((s) => s.returnFromPreviewToWebPage);
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const location = useLocation();
  const routeCourseMatch = location.pathname.match(/^\/courses\/(\d+)/);
  const routeCourseId = routeCourseMatch ? Number(routeCourseMatch[1]) : null;
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);

  const [maximized, setMaximized] = useState(false);
  const [panelWidth, setPanelWidth] = useState(DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [openingExternal, setOpeningExternal] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [localSyncedPath, setLocalSyncedPath] = useState<string | null>(null);
  const dragStartRef = useRef<{ x: number; startWidth: number } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  const currentIdx =
    file && playlist.length > 0
      ? playlist.findIndex((f) => f.id === file.id)
      : -1;
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx < playlist.length - 1;

  useEffect(() => {
    setStatusMsg(null);
    lastSavedSecRef.current = 0;
    setLocalSyncedPath(null);
    if (!file) return;
    let cancelled = false;
    const synced = file.is_external
      ? findSyncedFileByUrl(accountId, file.url)
      : findSyncedFileByCanvasFileId(accountId, file.id);
    if (synced?.path) {
      canvasApi
        .checkFilesExist([synced.path])
        .then((res) => {
          if (!cancelled && res[synced.path]) {
            setLocalSyncedPath(synced.path);
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [accountId, file]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, file?.id]);

  useEffect(() => {
    if (!file) {
      setMaximized(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement | null)?.isContentEditable;

      if (e.key === "Escape") {
        // pdf.js uses Escape to leave the text box / tool being used
        if ((e.target as HTMLElement | null)?.closest?.("[data-pdf-annotator]")) return;
        // Let Lecture Theater handle Escape first (exiting fullscreen or Theater Mode) without closing slides
        if (useLectureSyncStore.getState().theaterPath) return;
        if (maximized) setMaximized(false);
        else setPreviewFile(null);
        return;
      }

      if (inInput) return;

      if (e.altKey && playlist.length > 1) {
        if (e.key === "ArrowLeft" && hasPrev) {
          e.preventDefault();
          setPreviewFile(playlist[currentIdx - 1]);
          return;
        }
        if (e.key === "ArrowRight" && hasNext) {
          e.preventDefault();
          setPreviewFile(playlist[currentIdx + 1]);
          return;
        }
      }

      const v = videoRef.current;
      if (v) {
        if (e.key === "ArrowLeft" && !e.altKey) {
          e.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - 5);
        } else if (e.key === "ArrowRight" && !e.altKey) {
          e.preventDefault();
          v.currentTime = Math.min(v.duration || v.currentTime + 5, v.currentTime + 5);
        } else if (e.key === " " && document.activeElement !== v) {
          e.preventDefault();
          if (v.paused) v.play().catch(() => {});
          else v.pause();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [currentIdx, file, hasNext, hasPrev, maximized, playlist, setPreviewFile]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const st = dragStartRef.current;
      if (!st) return;
      const delta = st.x - e.clientX;
      const maxWidth = Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.75));
      setPanelWidth(Math.min(maxWidth, Math.max(MIN_WIDTH, st.startWidth + delta)));
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  if (!file) return null;

  const { primaryName, secondaryLabel } = getFileDisplayMeta(file);
  const fullHeaderTitle = secondaryLabel
    ? `${primaryName} — ${secondaryLabel}`
    : primaryName;
  const contentType = file["content-type"] ?? file.content_type ?? "";
  const fileInfo = classifyFileType(file);
  const isVideo = contentType.startsWith("video/") || fileInfo.category === "video";
  const isAudio = contentType.startsWith("audio/") || fileInfo.category === "audio";
  const isImage = contentType.startsWith("image/") || fileInfo.category === "image";
  const isPdf = !isVideo && !isAudio && !isImage && isPdfFile(file);
  const canInlineIframe =
    !isPdf && !isImage && !isVideo && !isAudio && fileInfo.inlinePreviewSupported;
  const mediaSrc = localSyncedPath
    ? toLocalMediaProxyUrl(localSyncedPath)
    : file.is_external
    ? toExternalMediaProxyUrl(file.url)
    : toMediaProxyUrl(file.url);

  const handleDownload = async () => {
    const dest = await saveFileDialog({ defaultPath: getDownloadFileName(file) });
    if (!dest) return;
    const pid = `dl-${file.id}-${Date.now()}`;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: primaryName,
      destPath: dest,
      bytes: 0,
      total: file.size || null,
      status: "active",
    });
    setStatusMsg(`Downloading ${primaryName}…`);
    try {
      if (file.is_external) {
        await externalSiteApi.downloadFile(file.url, dest, pid);
      } else {
        await canvasApi.downloadFile(file.url, dest, pid);
      }
      upsertTransfer({ id: pid, status: "done", destPath: dest });
      setStatusMsg(`Saved ${primaryName}`);
      setTimeout(() => setStatusMsg(null), 3000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      upsertTransfer({ id: pid, status: "error", error: msg });
      setStatusMsg(isTransferStopped(msg) ? "Download stopped" : `Download failed: ${msg}`);
    }
  };

  const handleOpenInSystemApp = async () => {
    setOpeningExternal(true);
    if (localSyncedPath) {
      try {
        await canvasApi.openFolder(localSyncedPath);
        setOpeningExternal(false);
        return;
      } catch {
        // fallback to download & open
      }
    }
    const pid = `sys-${file.id}-${Date.now()}`;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: primaryName,
      bytes: 0,
      total: file.size || null,
      status: "active",
    });
    setStatusMsg("Opening in system app…");
    try {
      const dest = file.is_external
        ? await externalSiteApi.openFileWithSystemApp(
            file.url,
            file.filename || primaryName,
            pid
          )
        : await canvasApi.openFileWithSystemApp({
            fileUrl: file.url,
            fileId: file.id,
            fileName: getDownloadFileName(file),
            progressId: pid,
          });
      upsertTransfer({ id: pid, status: "done", destPath: dest });
      setStatusMsg(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      upsertTransfer({ id: pid, status: "error", error: msg });
      setStatusMsg(`Open failed: ${msg}`);
    } finally {
      setOpeningExternal(false);
    }
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartRef.current = { x: e.clientX, startWidth: panelWidth };
    setDragging(true);
  };

  return (
    <aside
      aria-label={`File viewer: ${primaryName}`}
      className={
        maximized
          ? "fixed inset-x-0 top-[var(--titlebar-h,36px)] bottom-0 z-50 flex flex-col bg-[var(--bg-main)]"
          : "file-preview-panel relative flex min-h-0 min-w-[300px] flex-col border-l border-canvas-border bg-[var(--bg-main)]"
      }
      style={maximized ? undefined : { width: `min(${panelWidth}px, 75vw)` }}
    >
      {!maximized && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize file preview panel"
          aria-valuenow={Math.round(panelWidth)}
          aria-valuemin={320}
          aria-valuemax={960}
          onMouseDown={handleResizeStart}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setPanelWidth((w) => Math.min(960, w + 32));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setPanelWidth((w) => Math.max(320, w - 32));
            }
          }}
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-[var(--accent)]/35 focus-visible:bg-[var(--accent)]/45"
        />
      )}

      {/* 48px Flush Panel Header */}
      <div className="@container/viewer linear-header justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {returnToWebPage && (
            <button
              type="button"
              onClick={returnFromPreviewToWebPage}
              title={`Back to ${returnToWebPage.title}`}
              className="linear-ghost-btn bordered shrink-0 px-2 py-0.5 text-[11.5px]"
            >
              <ChevronLeft size={12} />
              <span className="max-w-[110px] truncate">{returnToWebPage.title}</span>
            </button>
          )}
          {playlist.length > 1 && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={() => hasPrev && setPreviewFile(playlist[currentIdx - 1])}
                className="linear-icon-btn h-6 w-6 disabled:opacity-35"
                title="Previous file (Alt+Left)"
                aria-label="Previous file"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-0.5 text-[11px] font-medium text-canvas-muted tabular-nums">
                {currentIdx + 1} / {playlist.length}
              </span>
              <button
                type="button"
                disabled={!hasNext}
                onClick={() => hasNext && setPreviewFile(playlist[currentIdx + 1])}
                className="linear-icon-btn h-6 w-6 disabled:opacity-35"
                title="Next file (Alt+Right)"
                aria-label="Next file"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <FileTypeIcon file={file} size={15} />
              <div
                className="truncate text-[13px] font-medium text-canvas-text"
                title={fullHeaderTitle}
              >
                {primaryName}
              </div>
              {localSyncedPath && (
                <button
                  type="button"
                  onClick={() => canvasApi.revealInFolder(localSyncedPath)}
                  title={`Playing from local synced file: ${localSyncedPath} (click to reveal in folder)`}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-success-text)] hover:opacity-90"
                >
                  <HardDrive size={10} />
                  <span>Local</span>
                </button>
              )}
            </div>
            {statusMsg ? (
              <div className="truncate text-[11px] text-[var(--accent-text)]">
                {statusMsg}
              </div>
            ) : secondaryLabel ? (
              <div
                className="truncate text-[11px] text-canvas-muted"
                title={secondaryLabel}
              >
                {secondaryLabel}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isVideo && (
            <select
              aria-label="Playback speed"
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="linear-input h-[26px] py-0 pl-1.5 text-[11.5px] tabular-nums"
              title="Playback speed"
            >
              {PLAYBACK_RATES.map((r) => (
                <option key={r} value={r}>
                  {r}×
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={openingExternal}
            onClick={handleOpenInSystemApp}
            className="linear-ghost-btn bordered h-[26px] px-2 text-[12px]"
            title="Open with default system app"
          >
            {openingExternal ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <ExternalLink size={12} />
            )}
            <span className="btn-label @max-[380px]/viewer:hidden">Open</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="linear-ghost-btn bordered h-[26px] px-2 text-[12px]"
            title="Download file"
          >
            <Download size={13} />
            <span className="btn-label @max-[380px]/viewer:hidden">Download</span>
          </button>
          <button
            type="button"
            onClick={() => setMaximized((v) => !v)}
            className="linear-icon-btn"
            title={maximized ? "Restore side panel" : "Maximize"}
            aria-label={maximized ? "Restore side panel" : "Maximize"}
          >
            {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setPreviewFile(null)}
            className="linear-icon-btn"
            title="Close preview"
            aria-label="Close preview"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Viewer Surface */}
      <div
        className={`flex min-h-0 flex-1 flex-col bg-[var(--bg-app)] ${
          isPdf ? "" : "items-center justify-center p-2"
        } ${dragging ? "pointer-events-none select-none" : ""}`}
      >
        {isPdf ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center text-[12px] text-canvas-muted">
                <Loader2 size={14} className="mr-2 animate-spin" /> Loading PDF…
              </div>
            }
          >
            <PdfAnnotator
              file={file}
              sourceUrl={mediaSrc}
              accountId={accountId}
              courseId={routeCourseId}
            />
          </Suspense>
        ) : isImage ? (
          <img
            src={mediaSrc}
            alt={file.display_name}
            className="max-h-full max-w-full object-contain"
          />
        ) : isVideo ? (
          <video
            key={`${file.id}-${localSyncedPath ?? "remote"}`}
            ref={videoRef}
            src={mediaSrc}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              v.playbackRate = playbackRate;
              const saved = loadVideoTimestamp(file.id);
              if (saved > 2 && (!v.duration || saved < v.duration - 5)) {
                v.currentTime = saved;
              }
            }}
            onTimeUpdate={(e) => {
              const sec = Math.floor(e.currentTarget.currentTime);
              if (Math.abs(sec - lastSavedSecRef.current) >= 4) {
                lastSavedSecRef.current = sec;
                saveVideoTimestamp(file.id, sec);
              }
            }}
            onEnded={() => saveVideoTimestamp(file.id, 0)}
            className="max-h-full max-w-full rounded-[6px] bg-black"
          />
        ) : isAudio ? (
          <audio
            key={`${file.id}-${localSyncedPath ?? "remote"}`}
            src={mediaSrc}
            controls
            preload="metadata"
          />
        ) : canInlineIframe ? (
          <iframe
            src={mediaSrc}
            title={file.display_name}
            className="h-full w-full rounded-[6px] border border-canvas-border bg-white"
          />
        ) : (
          <div className="mx-auto flex w-full max-w-sm flex-col items-center rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-6 py-8 text-center">
            <FileTypeIcon file={file} size={28} variant="badge" />
            <div className="mt-4 w-full truncate text-[14px] font-semibold text-canvas-text" title={fullHeaderTitle}>
              {primaryName}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[12px] text-canvas-muted tabular-nums">
              <FileExtBadge file={file} />
              <span>{fileInfo.label}</span>
              {file.size > 0 && (
                <>
                  <span>·</span>
                  <span>{formatBytes(file.size)}</span>
                </>
              )}
            </div>
            <p className="mt-3 text-[12px] text-canvas-muted">
              This file format cannot be previewed directly inside the app.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={openingExternal}
                onClick={handleOpenInSystemApp}
                className="linear-primary-btn"
              >
                {openingExternal ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <ExternalLink size={13} />
                )}
                <span>Open with System App</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="linear-ghost-btn bordered"
              >
                <Download size={13} />
                <span>Download</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
