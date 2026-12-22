import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Globe,
  KeyRound,
  List,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from "lucide-react";
import { externalSiteApi } from "@/lib/canvasApi";
import {
  parseExternalSubpageHtml,
  websiteFileToCanvasFile,
  type WebsiteFileItem,
} from "@/lib/courseWebsiteParser";
import { isTransferStopped, useAppStore } from "@/store/useAppStore";
import { ErrorBanner } from "@/components/common/StateViews";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";

const MIN_WIDTH = 360;
const DEFAULT_WIDTH = 600;

export const WebPagePanel: React.FC = () => {
  const page = useAppStore((s) => s.previewWebPage);
  const history = useAppStore((s) => s.previewWebPageHistory);
  const historyIndex = useAppStore((s) => s.previewWebPageHistoryIndex);
  const openWebPage = useAppStore((s) => s.openWebPage);
  const navigateWebPageHistory = useAppStore((s) => s.navigateWebPageHistory);
  const closeWebPage = useAppStore((s) => s.closeWebPage);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);

  const queryClient = useQueryClient();
  const [maximized, setMaximized] = useState(false);
  const [panelWidth, setPanelWidth] = useState(DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const [filesExpanded, setFilesExpanded] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Inline Basic Auth form state if subpage returns 401
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authSaving, setAuthSaving] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const dragStartRef = useRef<{ x: number; startWidth: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex >= 0 && historyIndex < history.length - 1;

  const pageQ = useQuery({
    queryKey: ["external-subpage", page?.url ?? ""],
    queryFn: () => externalSiteApi.fetchPage(page!.url),
    enabled: Boolean(page?.url),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const parsed = useMemo(() => {
    const data = pageQ.data;
    if (!page || !data || data.auth_required || !data.is_html || !data.html) {
      return null;
    }
    return parseExternalSubpageHtml(
      data.html,
      data.final_url || page.url,
      page.courseBaseUrl
    );
  }, [page, pageQ.data]);

  // A long file list starts closed so it doesn't push the page itself out of view.
  useEffect(() => {
    setFilesExpanded((parsed?.files.length ?? 0) <= 8);
  }, [parsed]);

  useEffect(() => {
    setStatusMsg(null);
    setTocOpen(false);
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [page?.url]);

  useEffect(() => {
    if (!page) {
      setMaximized(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (maximized) setMaximized(false);
        else closeWebPage();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, maximized, closeWebPage]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const st = dragStartRef.current;
      if (!st) return;
      const delta = st.x - e.clientX;
      const maxWidth = Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.78));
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

  if (!page) return null;

  const displayTitle = parsed?.title || page.title || "Subpage";
  const compactPath = (() => {
    try {
      const u = new URL(page.url);
      return u.pathname.replace(/^\/+/, "");
    } catch {
      return page.url;
    }
  })();

  const handleOpenFile = async (file: WebsiteFileItem) => {
    if (file.previewable && parsed) {
      const playlist = parsed.files
        .filter((f) => f.previewable)
        .map((f, idx) => websiteFileToCanvasFile(f, idx));
      const target =
        playlist.find((p) => p.url === file.url) ?? websiteFileToCanvasFile(file, 0);
      setPreviewFile(target, playlist, { fromWebPage: true });
      return;
    }
    const pid = `ext-sub-open-${Date.now()}`;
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

  const handleDownloadDirect = async (url: string, suggestedName: string) => {
    const dest = await saveFileDialog({ defaultPath: suggestedName });
    if (!dest) return;
    const pid = `ext-sub-dl-${Date.now()}`;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: suggestedName,
      destPath: dest,
      bytes: 0,
      total: null,
      status: "active",
    });
    try {
      await externalSiteApi.downloadFile(url, dest, pid);
      upsertTransfer({ id: pid, status: "done", destPath: dest });
      setStatusMsg(`Saved ${suggestedName}`);
      setTimeout(() => setStatusMsg(null), 2500);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      upsertTransfer({ id: pid, status: "error", error: msg });
      setStatusMsg(isTransferStopped(msg) ? "Download stopped" : `Download failed: ${msg}`);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const host = pageQ.data?.host;
    if (!host || !username.trim()) return;
    setAuthSaving(true);
    setAuthError(null);
    try {
      await externalSiteApi.saveCredential(host, username.trim(), password);
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: ["external-subpage", page.url] });
      await queryClient.invalidateQueries({ queryKey: ["course-website"] });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthSaving(false);
    }
  };

  const handleBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest("a");
    if (!anchor) return;

    const anchorId = anchor.getAttribute("data-subpage-anchor");
    if (anchorId && bodyRef.current) {
      e.preventDefault();
      const targetEl = bodyRef.current.querySelector(
        `[id="${CSS.escape(anchorId)}"]`
      );
      targetEl?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const extFileUrl = anchor.getAttribute("data-ext-file-url");
    if (extFileUrl && parsed) {
      const matched = parsed.files.find((f) => f.url === extFileUrl);
      if (matched) {
        e.preventDefault();
        handleOpenFile(matched);
        return;
      }
    }

    const subpageUrl = anchor.getAttribute("data-ext-subpage-url");
    if (subpageUrl) {
      e.preventDefault();
      openWebPage({
        url: subpageUrl,
        title:
          anchor.getAttribute("data-ext-subpage-title") ||
          anchor.textContent?.trim() ||
          "Subpage",
        courseBaseUrl: page.courseBaseUrl,
        courseId: page.courseId,
      });
      return;
    }

    const href = anchor.getAttribute("href");
    if (href && /^https?:\/\//i.test(href)) {
      e.preventDefault();
      openUrl(href).catch(() => {});
    }
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    dragStartRef.current = { x: e.clientX, startWidth: panelWidth };
    setDragging(true);
  };

  return (
    <aside
      aria-label={`Course webpage viewer: ${displayTitle}`}
      className={
        maximized
          ? "fixed inset-x-0 top-[var(--titlebar-h,36px)] bottom-0 z-50 flex flex-col bg-[var(--bg-main)]"
          : "file-preview-panel relative flex min-h-0 min-w-[300px] flex-col border-l border-canvas-border bg-[var(--bg-main)]"
      }
      style={maximized ? undefined : { width: `min(${panelWidth}px, 78vw)` }}
    >
      {!maximized && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize webpage panel"
          aria-valuenow={Math.round(panelWidth)}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={960}
          onMouseDown={handleResizeStart}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setPanelWidth((w) => Math.min(960, w + 32));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setPanelWidth((w) => Math.max(MIN_WIDTH, w - 32));
            } else if (e.key === "Enter") {
              e.preventDefault();
              setPanelWidth(DEFAULT_WIDTH);
            }
          }}
          className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-[var(--accent)]/35 focus-visible:bg-[var(--accent)]/45"
        />
      )}

      {/* 48px Flush Panel Header */}
      <div className="linear-header justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={() => navigateWebPageHistory(-1)}
              className="linear-icon-btn h-6 w-6 disabled:opacity-35"
              title="Back"
              aria-label="Back"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              disabled={!canGoForward}
              onClick={() => navigateWebPageHistory(1)}
              className="linear-icon-btn h-6 w-6 disabled:opacity-35"
              title="Forward"
              aria-label="Forward"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <Globe size={13} className="shrink-0 text-[var(--accent-text)]" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-canvas-text">
              {displayTitle}
            </div>
            <div className="truncate font-mono text-[11px] text-canvas-muted">
              {compactPath}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {parsed && parsed.headings.length > 2 && (
            <button
              type="button"
              onClick={() => setTocOpen((v) => !v)}
              title="Table of contents"
              className={`linear-icon-btn ${tocOpen ? "text-[var(--accent-text)]" : ""}`}
            >
              <List size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={() => pageQ.refetch()}
            title="Refresh page"
            className="linear-icon-btn"
          >
            <RefreshCw size={13} className={pageQ.isFetching ? "animate-spin" : ""} />
          </button>
          <button
            type="button"
            onClick={() => openUrl(page.url).catch(() => {})}
            title="Open in external browser"
            className="linear-icon-btn"
          >
            <ExternalLink size={13} />
          </button>
          <button
            type="button"
            onClick={() => setMaximized((v) => !v)}
            title={maximized ? "Restore panel" : "Maximize panel"}
            className="linear-icon-btn"
          >
            {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            type="button"
            onClick={closeWebPage}
            title="Close panel (Esc)"
            className="linear-icon-btn"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Collapsible Table of Contents */}
      {tocOpen && parsed && parsed.headings.length > 0 && (
        <div className="max-h-44 overflow-y-auto border-b border-canvas-border bg-canvas-surface px-4 py-2">
          <div className="mb-1 text-[12.5px] font-semibold text-canvas-muted">
            On this page
          </div>
          <div className="space-y-0.5">
            {parsed.headings.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  const target = bodyRef.current?.querySelector(
                    `[id="${CSS.escape(h.id)}"]`
                  );
                  target?.scrollIntoView({ behavior: "smooth", block: "start" });
                  setTocOpen(false);
                }}
                style={{ paddingLeft: `${(h.level - 1) * 10}px` }}
                className="block w-full truncate py-0.5 text-left text-[12px] text-canvas-muted transition-colors hover:text-canvas-text"
              >
                {h.text}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Body */}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {statusMsg && (
          <div className="mb-3 rounded-md border border-canvas-border bg-canvas-surface px-3 py-2 text-[12px] text-canvas-text">
            {statusMsg}
          </div>
        )}

        {pageQ.isLoading ? (
          <div className="space-y-3 py-4">
            <div className="skeleton h-5 w-2/3 rounded" />
            <div className="skeleton h-3.5 w-full rounded" />
            <div className="skeleton h-3.5 w-5/6 rounded" />
            <div className="skeleton h-28 w-full rounded" />
          </div>
        ) : pageQ.isError ? (
          <div className="space-y-3">
            <ErrorBanner error={pageQ.error} onRetry={() => pageQ.refetch()} />
            <button
              type="button"
              onClick={() => openUrl(page.url).catch(() => {})}
              className="linear-ghost-btn bordered text-canvas-text"
            >
              <ExternalLink size={12} />
              <span>Open in browser</span>
            </button>
          </div>
        ) : pageQ.data?.auth_required ? (
          <div className="mx-auto max-w-sm rounded-lg border border-canvas-border bg-canvas-surface p-5">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-canvas-text">
              <Lock size={14} className="text-[var(--accent-text)]" />
              <span>Sign in to {pageQ.data.host}</span>
            </div>
            {pageQ.data.realm && (
              <p className="mt-1 text-[12px] text-canvas-muted">
                “{pageQ.data.realm}”
              </p>
            )}
            <form onSubmit={handleSignIn} className="mt-3 space-y-2.5">
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username"
                required
                className="linear-input w-full"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
                className="linear-input w-full"
              />
              {authError && (
                <div className="text-[11.5px] text-[var(--status-urgent-text)]">{authError}</div>
              )}
              <button
                type="submit"
                disabled={authSaving}
                className="linear-primary-btn w-full justify-center"
              >
                {authSaving ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <KeyRound size={13} />
                )}
                <span>Sign in</span>
              </button>
            </form>
          </div>
        ) : pageQ.data && !pageQ.data.is_html ? (
          /* Non-HTML binary / executable guard (e.g. COMP3511 myshell) */
          <div className="mx-auto max-w-md rounded-lg border border-canvas-border bg-canvas-surface p-5">
            <div className="flex items-start gap-3">
              <FileTypeIcon
                file={{
                  display_name: displayTitle,
                  url: page.url,
                  content_type: pageQ.data.content_type,
                }}
                size={18}
                variant="badge"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold text-canvas-text">
                  {displayTitle}
                </div>
                <div className="mt-1 text-[12px] text-canvas-muted">
                  This link points to a downloadable file (
                  <span className="font-mono">
                    {pageQ.data.content_type || "application/octet-stream"}
                  </span>
                  ) rather than a webpage.
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const fallbackName =
                        page.url.split("/").filter(Boolean).pop() || "download";
                      handleDownloadDirect(page.url, fallbackName);
                    }}
                    className="linear-primary-btn"
                  >
                    <Download size={13} />
                    <span>Download file</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openUrl(page.url).catch(() => {})}
                    className="linear-ghost-btn bordered"
                  >
                    <ExternalLink size={13} />
                    <span>Open in browser</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : parsed ? (
          <>
            {/* Extracted Files Strip (e.g. starter .ipynb / .zip / PDFs on lab subpage) */}
            {parsed.files.length > 0 && (
              <div className="mb-4 rounded-md border border-canvas-border bg-canvas-surface">
                <button
                  type="button"
                  onClick={() => setFilesExpanded((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-canvas-text"
                >
                  <span className="flex items-center gap-1.5">
                    <FileText size={13} className="text-[var(--accent-text)]" />
                    <span>Files on this page ({parsed.files.length})</span>
                  </span>
                  <ChevronDown
                    size={13}
                    className={`text-canvas-muted transition-transform ${
                      filesExpanded ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                </button>
                {filesExpanded && (
                  <div className="divide-y divide-canvas-border border-t border-canvas-border">
                    {parsed.files.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-[var(--bg-hover)]"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenFile(f)}
                          title={
                            f.title && f.title.toLowerCase() !== f.fileName.toLowerCase()
                              ? `${f.fileName} — ${f.title}`
                              : f.fileName || f.title
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <FileTypeIcon
                            file={{
                              filename: f.fileName,
                              title: f.title,
                              ext: f.ext,
                              url: f.url,
                              content_type: f.mimeType,
                            }}
                            size={14}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-canvas-text hover:text-[var(--accent-text)]">
                              {f.fileName || f.title}
                            </div>
                            {f.title &&
                              f.fileName &&
                              f.title.toLowerCase() !== f.fileName.toLowerCase() && (
                                <div className="truncate text-[11px] text-canvas-muted">
                                  {f.title}
                                </div>
                              )}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <FileExtBadge
                            file={{
                              filename: f.fileName,
                              title: f.title,
                              ext: f.ext,
                              url: f.url,
                              content_type: f.mimeType,
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => handleDownloadDirect(f.url, f.fileName)}
                            title="Save file"
                            className="linear-icon-btn h-6 w-6"
                          >
                            <Download size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Rendered Subpage Content */}
            <div
              onClick={handleBodyClick}
              className="canvas-prose overflow-x-auto text-[13px] leading-relaxed text-canvas-text"
              dangerouslySetInnerHTML={{ __html: parsed.html }}
            />
          </>
        ) : null}
      </div>
    </aside>
  );
};
