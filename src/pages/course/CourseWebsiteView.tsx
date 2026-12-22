import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { open as openDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  PanelRightOpen,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { externalSiteApi } from "@/lib/canvasApi";
import {
  clearCourseWebsiteConfig,
  loadCourseSyncManifest,
  recordRecentHistory,
  saveCourseWebsiteConfig,
  type CourseWebsiteConfig,
} from "@/lib/localData";
import {
  websiteFileToCanvasFile,
  type ParsedWebsiteSection,
  type WebsiteFileItem,
} from "@/lib/courseWebsiteParser";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { isTransferStopped, useAppStore, watchStopAll } from "@/store/useAppStore";
import type { CanvasCourse } from "@/types/canvas";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import { DetailPageSkeleton, ErrorBanner } from "@/components/common/StateViews";
import {
  SyncStatusBadge,
  type OneDriveSyncStatus,
} from "@/components/common/SyncStatusBadge";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import {
  classifyFileType,
  FILE_TYPE_FILTERS,
  matchesFileTypeFilter,
} from "@/lib/fileTypes";

interface CourseOutletCtx {
  course: CanvasCourse;
  color: string;
}

export const CourseWebsiteView: React.FC = () => {
  const { courseId, sectionId } = useParams<{
    courseId: string;
    sectionId?: string;
  }>();
  const cid = Number(courseId);
  const { course } = useOutletContext<CourseOutletCtx>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const openWebPage = useAppStore((s) => s.openWebPage);
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const liveSyncStates = useAppStore((s) => s.liveSyncStates);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);

  const web = useCourseWebsite(cid, {
    course_code: course.course_code,
    name: course.name,
  });

  // URL setup form
  const [urlInput, setUrlInput] = useState(
    () => web.config?.url ?? web.suggestedUrl ?? ""
  );
  const [urlError, setUrlError] = useState<string | null>(null);
  const [editingUrl, setEditingUrl] = useState(false);
  const [confirmUnlinkOpen, setConfirmUnlinkOpen] = useState(false);

  // Basic Auth form (only shown when 401 is returned)
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authSaving, setAuthSaving] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Section view state: selection & bulk download
  const [viewMode, setViewMode] = useState<"content" | "files">("content");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [extFilter, setExtFilter] = useState<string>("all");
  const [downloadingBulk, setDownloadingBulk] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [overviewSearch, setOverviewSearch] = useState("");

  const manifest = useMemo(() => {
    void syncManifestVersion;
    return loadCourseSyncManifest(accountId, cid);
  }, [accountId, cid, syncManifestVersion]);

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

  const activeSection: ParsedWebsiteSection | null = useMemo(() => {
    if (!sectionId || !web.parsed) return null;
    return web.parsed.sections.find((s) => s.id === sectionId) ?? null;
  }, [sectionId, web.parsed]);

  useEffect(() => {
    if (!activeSection) return;
    recordRecentHistory(accountId, {
      id: `web-sec:${cid}:${activeSection.id}`,
      kind: "website-section",
      title: activeSection.title,
      subtitle: `${course.course_code || course.name} · Website`,
      courseId: cid,
      route: `/courses/${cid}/website/${activeSection.id}`,
    });
  }, [accountId, activeSection, cid, course.course_code, course.name]);

  const filteredSectionFiles = useMemo(() => {
    const list = activeSection?.files ?? [];
    if (extFilter === "all") return list;
    return list.filter((f) =>
      matchesFileTypeFilter(
        classifyFileType({
          filename: f.fileName,
          title: f.title,
          ext: f.ext,
          url: f.url,
          content_type: f.mimeType,
        }),
        extFilter
      )
    );
  }, [activeSection, extFilter]);

  const handleSaveUrl = (targetUrl?: string) => {
    const raw = (targetUrl ?? urlInput).trim();
    if (!raw) {
      setUrlError("Enter a course website address.");
      return;
    }
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalized);
    } catch {
      setUrlError("Enter a valid website URL (for example https://course.example.edu/cs101/).");
      return;
    }
    if (
      (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") ||
      (!parsedUrl.hostname.includes(".") && parsedUrl.hostname !== "localhost") ||
      /\s/.test(raw)
    ) {
      setUrlError("Enter a valid http:// or https:// address with a domain name.");
      return;
    }
    setUrlError(null);
    const next: CourseWebsiteConfig = {
      url: parsedUrl.toString(),
      enabled: true,
      hiddenSectionIds: web.config?.hiddenSectionIds ?? [],
      showOverlappingSections: web.config?.showOverlappingSections ?? false,
    };
    saveCourseWebsiteConfig(accountId, cid, next);
    setUrlInput(parsedUrl.toString());
    setEditingUrl(false);
  };

  const executeUnlink = () => {
    setConfirmUnlinkOpen(false);
    clearCourseWebsiteConfig(accountId, cid);
    setEditingUrl(false);
    navigate(`/courses/${cid}/website`, { replace: true });
  };

  const handleToggleSectionVisibility = (secId: string) => {
    if (!web.config) return;
    const hidden = new Set(web.config.hiddenSectionIds);
    if (hidden.has(secId)) hidden.delete(secId);
    else hidden.add(secId);
    saveCourseWebsiteConfig(accountId, cid, {
      ...web.config,
      hiddenSectionIds: Array.from(hidden),
    });
  };

  const handleToggleShowOverlapping = () => {
    if (!web.config) return;
    saveCourseWebsiteConfig(accountId, cid, {
      ...web.config,
      showOverlappingSections: !web.config.showOverlappingSections,
    });
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!web.authHost || !username.trim()) return;
    setAuthSaving(true);
    setAuthError(null);
    try {
      await externalSiteApi.saveCredential(web.authHost, username.trim(), password);
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: ["course-website"] });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthSaving(false);
    }
  };

  const openFileItem = async (file: WebsiteFileItem, allInSection: WebsiteFileItem[]) => {
    if (file.previewable) {
      const playlist = allInSection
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
    if (!activeSection || selectedUrls.size === 0) return;
    const folder = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose folder for ${activeSection.title}`,
    });
    if (!folder || typeof folder !== "string") return;

    const chosen = filteredSectionFiles.filter((f) => selectedUrls.has(f.url));
    setDownloadingBulk(true);
    let downloaded = 0;
    let failed = 0;

    const stoppedAll = watchStopAll();
    for (const file of chosen) {
      if (stoppedAll()) break;
      const pid = `ext-bulk-${Date.now()}-${downloaded}`;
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
          activeSection.title,
          file.fileName,
          pid,
          true
        );
        upsertTransfer({ id: pid, status: "done", destPath: res.path });
        downloaded++;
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
    setStatusMsg(
      (stoppedAll() ? "Stopped. " : "") +
      (failed > 0
        ? `Downloaded ${downloaded} files (${failed} failed)`
        : `Downloaded ${downloaded} files to ${activeSection.title}`)
    );
    setTimeout(() => setStatusMsg(null), 3500);
  };

  // Intercept clicks inside rendered website HTML so downloadable files open in FilePreviewPanel
  const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest("a");
    if (!anchor) return;

    const internalSec = anchor.getAttribute("data-website-section");
    if (internalSec && web.parsed?.sections.some((s) => s.id === internalSec)) {
      e.preventDefault();
      navigate(`/courses/${cid}/website/${internalSec}`);
      return;
    }

    const extFileUrl = anchor.getAttribute("data-ext-file-url");
    if (extFileUrl && activeSection) {
      const matched = activeSection.files.find((f) => f.url === extFileUrl);
      if (matched) {
        e.preventDefault();
        openFileItem(matched, activeSection.files);
        return;
      }
    }

    const subpageUrl = anchor.getAttribute("data-ext-subpage-url");
    if (subpageUrl && web.parsed) {
      e.preventDefault();
      openWebPage({
        url: subpageUrl,
        title:
          anchor.getAttribute("data-ext-subpage-title") ||
          anchor.textContent?.trim() ||
          "Subpage",
        courseBaseUrl: web.parsed.baseDirUrl || web.config!.url,
        courseId: cid,
      });
      return;
    }

    const href = anchor.getAttribute("href");
    if (href && /^https?:\/\//i.test(href)) {
      e.preventDefault();
      openUrl(href).catch(() => {});
    }
  };

  // ---------------- State 1: No website linked yet (or editing URL) ----------------
  if (!web.config || editingUrl) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-8">
        <div className="rounded-lg border border-canvas-border bg-canvas-surface p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-canvas-border bg-canvas-bg text-[var(--accent-text)]">
              <Globe size={18} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[14px] font-semibold text-canvas-text">
                {web.config ? "Course Website Settings" : "Link External Course Website"}
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-canvas-muted">
                Finds sections that Canvas doesn’t have (like Lecture Notes, Labs,
                Past Exams, Homework, and Schedule) and adds them to this course. Password-protected sites will only ask for credentials when needed.
              </p>
            </div>
          </div>

          {web.suggestedUrl && (!web.config || web.config.url !== web.suggestedUrl) && (
            <button
              type="button"
              onClick={() => handleSaveUrl(web.suggestedUrl!)}
              className="mt-4 flex w-full items-center justify-between gap-2 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-tint)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--accent)]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles size={14} className="shrink-0 text-[var(--accent-text)]" />
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-canvas-text">
                    Detected HKUST CSE course website
                  </div>
                  <div className="truncate font-mono text-[11.5px] text-[var(--accent-text)]">
                    {web.suggestedUrl}
                  </div>
                </div>
              </div>
              <span className="shrink-0 text-[11.5px] font-medium text-[var(--accent-text)]">
                Connect →
              </span>
            </button>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveUrl();
            }}
            className="mt-4 space-y-3"
          >
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-canvas-muted">
                Course website URL
              </label>
              <input
                type="url"
                value={urlInput}
                aria-invalid={Boolean(urlError)}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="https://course.cse.ust.hk/comp3511/"
                required
                className={`linear-input w-full font-mono text-[12.5px] ${
                  urlError ? "border-[var(--status-urgent)]" : ""
                }`}
              />
              {urlError && (
                <p
                  role="alert"
                  className="mt-1.5 text-[12px] text-[var(--status-urgent-text,var(--status-urgent))]"
                >
                  {urlError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button type="submit" className="linear-primary-btn">
                  <Globe size={13} />
                  <span>{web.config ? "Update URL" : "Connect website"}</span>
                </button>
                {editingUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlError(null);
                      setEditingUrl(false);
                    }}
                    className="linear-ghost-btn bordered"
                  >
                    Cancel
                  </button>
                )}
              </div>
              {web.config && (
                <button
                  type="button"
                  onClick={() => setConfirmUnlinkOpen(true)}
                  className="linear-ghost-btn text-[var(--status-urgent-text)] hover:bg-[var(--status-urgent-bg)]"
                >
                  <Trash2 size={13} />
                  <span>Unlink</span>
                </button>
              )}
            </div>
          </form>
        </div>

        <ConfirmDialog
          open={confirmUnlinkOpen}
          onCancel={() => setConfirmUnlinkOpen(false)}
          onConfirm={executeUnlink}
          title="Unlink external course website?"
          description="This removes the linked course website URL and your hidden section preferences for this course. Any saved site login credentials remain in Settings."
          confirmLabel="Unlink website"
          cancelLabel="Cancel"
          destructive
        />
      </div>
    );
  }

  // ---------------- State 2: Loading ----------------
  if (web.isLoading) {
    return <DetailPageSkeleton />;
  }

  // ---------------- State 3: 401 Basic Auth Required ----------------
  if (web.authRequired) {
    return (
      <div className="mx-auto max-w-md px-6 py-10">
        <div className="rounded-lg border border-canvas-border bg-canvas-surface p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-canvas-border bg-canvas-bg text-[var(--accent-text)]">
              <Lock size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[14.5px] font-semibold text-canvas-text">
                Sign in to {web.authHost}
              </h2>
              <p className="mt-1 text-[12px] text-canvas-muted">
                {web.authRealm
                  ? `Server says: “${web.authRealm}”`
                  : "This course website requires HTTP Basic Authentication."}
              </p>
              <p className="mt-1 text-[11.5px] text-canvas-muted">
                Credentials are stored locally and shared across all courses on{" "}
                <span className="font-mono text-canvas-text">{web.authHost}</span>.
              </p>
            </div>
          </div>

          <form onSubmit={handleSignIn} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-canvas-muted">
                Username
              </label>
              <input
                type="text"
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ITSC / CSD username"
                required
                className="linear-input w-full"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-canvas-muted">
                Password
              </label>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
                className="linear-input w-full"
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-3 py-2 text-[12px] text-[var(--status-urgent-text)]"
              >
                {authError}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="submit"
                disabled={authSaving}
                className="linear-primary-btn"
              >
                {authSaving ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <KeyRound size={13} />
                )}
                <span>Sign in</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingUrl(true)}
                className="linear-ghost-btn"
              >
                Change URL
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ---------------- State 4: Fetch Error ----------------
  if (web.error) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-6 py-8">
        <ErrorBanner error={web.error} />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => web.refetch()}
            className="linear-ghost-btn bordered"
          >
            <RefreshCw size={13} />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={() => setEditingUrl(true)}
            className="linear-ghost-btn bordered"
          >
            <Settings2 size={13} />
            <span>Change URL</span>
          </button>
        </div>
      </div>
    );
  }

  // ---------------- State 5: Individual Parsed Section View ----------------
  if (sectionId && activeSection) {
    const fileCount = activeSection.files.length;
    const allFilteredSelected =
      filteredSectionFiles.length > 0 &&
      filteredSectionFiles.every((f) => selectedUrls.has(f.url));

    return (
      <div className="mx-auto max-w-5xl px-6 py-5">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-border pb-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[20px] font-semibold tracking-tight text-canvas-text">
              {activeSection.title}
            </h2>
            <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-canvas-muted">
              <span className="truncate font-mono">{web.parsed?.host}</span>
              {fileCount > 0 && (
                <>
                  <span>·</span>
                  <span>
                    {fileCount} {fileCount === 1 ? "file" : "files"}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {fileCount > 0 && (
              <SegmentedTabs
                ariaLabel="Website section view"
                tabClassName="h-[24px] text-[12px]"
                value={viewMode}
                onChange={(next) => {
                  setViewMode(next);
                  if (next === "content") setSelectMode(false);
                }}
                items={[
                  { id: "content", label: "Page" },
                  { id: "files", label: `Files (${fileCount})` },
                ]}
              />
            )}

            {fileCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next = !selectMode;
                  setSelectMode(next);
                  if (next) setViewMode("files");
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
            <button
              type="button"
              onClick={() =>
                openUrl(`${web.config!.url.split("#")[0]}#${activeSection.id}`).catch(() => {})
              }
              title="Open in browser"
              className="linear-icon-btn"
            >
              <ExternalLink size={13} />
            </button>
            <Link
              to={`/courses/${cid}/website`}
              title="Manage website sections"
              className="linear-icon-btn"
            >
              <Settings2 size={13} />
            </Link>
          </div>
        </div>

        {statusMsg && (
          <div className="mt-3 rounded-md border border-canvas-border bg-canvas-surface px-3 py-2 text-[12px] text-canvas-text">
            {statusMsg}
          </div>
        )}

        {/* Selection toolbar (only in select mode) */}
        {selectMode && fileCount > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-canvas-border bg-canvas-surface px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILE_TYPE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setExtFilter(f.id)}
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    extFilter === f.id
                      ? "border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent-text)]"
                      : "border-canvas-border text-canvas-muted hover:text-canvas-text"
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (allFilteredSelected) {
                    setSelectedUrls(new Set());
                  } else {
                    setSelectedUrls(new Set(filteredSectionFiles.map((f) => f.url)));
                  }
                }}
                className="ml-1 text-[11.5px] text-[var(--accent-text)] hover:underline"
              >
                {allFilteredSelected ? "Deselect all" : "Select all"}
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

        {/* Files view */}
        {viewMode === "files" && fileCount > 0 ? (
          <div className="mt-4 divide-y divide-canvas-border rounded-md border border-canvas-border bg-canvas-surface">
            {filteredSectionFiles.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12.5px] text-canvas-muted">
                No files match this filter.
              </div>
            ) : (
              filteredSectionFiles.map((file) => {
                const checked = selectedUrls.has(file.url);
                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-hover)]"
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
                          openFileItem(file, filteredSectionFiles);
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
                          <Square size={15} className="shrink-0 text-canvas-muted" />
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
                      <SyncStatusBadge
                        status={getFileSyncInfo(file).status}
                        localPath={getFileSyncInfo(file).localPath}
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
              })
            )}
          </div>
        ) : (
          /* Rendered HTML Content View */
          <div className="mt-4">
            <div
              onClick={handleContentClick}
              className="canvas-prose overflow-x-auto text-[13px] leading-relaxed text-canvas-text"
              dangerouslySetInnerHTML={{ __html: activeSection.html }}
            />
          </div>
        )}
      </div>
    );
  }

  // ---------------- State 6: Course Website Overview & Section Manager ----------------
  const allSections = web.parsed?.sections ?? [];
  const hiddenSet = new Set(web.config.hiddenSectionIds);
  const qOverview = overviewSearch.trim().toLowerCase();
  const filteredOverviewSections = qOverview
    ? allSections.filter(
        (s) =>
          s.title.toLowerCase().includes(qOverview) ||
          s.textPreview.toLowerCase().includes(qOverview) ||
          s.files.some(
            (f) =>
              f.title.toLowerCase().includes(qOverview) ||
              f.fileName.toLowerCase().includes(qOverview)
          )
      )
    : allSections;
  const matchedSubpages = qOverview
    ? (web.parsed?.allSubpages ?? [])
        .filter((sp) => sp.title.toLowerCase().includes(qOverview))
        .slice(0, 8)
    : [];

  return (
    <div className="mx-auto max-w-4xl px-6 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-canvas-border pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Globe size={16} className="text-[var(--accent-text)]" />
            <h2 className="truncate text-[20px] font-semibold tracking-tight text-canvas-text">
              {web.parsed?.title || "Course Website"}
            </h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-canvas-muted">
            <span className="truncate font-mono">{web.config.url}</span>
            <span>·</span>
            <span>
              {web.additionalSections.length}{" "}
              {web.additionalSections.length === 1 ? "section" : "sections"} added to this course
            </span>
            <span>·</span>
            <span>{web.parsed?.allFiles.length ?? 0} downloadable files</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => web.refetch()}
            className="linear-ghost-btn bordered"
          >
            <RefreshCw size={13} className={web.isFetching ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => openUrl(web.config!.url).catch(() => {})}
            className="linear-ghost-btn bordered"
          >
            <ExternalLink size={13} />
            <span>Open</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setUrlInput(web.config!.url);
              setEditingUrl(true);
            }}
            className="linear-ghost-btn bordered"
          >
            <Settings2 size={13} />
            <span>Edit URL</span>
          </button>
        </div>
      </div>

      {/* Overlap toggle */}
      <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-canvas-border bg-canvas-surface px-4 py-2.5">
        <div>
          <div className="text-[12.5px] font-medium text-canvas-text">
            Only add sections Canvas doesn’t have
          </div>
          <div className="text-[11.5px] text-canvas-muted">
            Hides sections that duplicate visible Canvas tabs (like Announcements, People, or Syllabus).
          </div>
        </div>
        <button
          type="button"
          onClick={handleToggleShowOverlapping}
          className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
            !web.config.showOverlappingSections
              ? "bg-[var(--accent)] justify-end"
              : "bg-[var(--bg-badge)] justify-start"
          }`}
          aria-pressed={!web.config.showOverlappingSections}
        >
          <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
        </button>
      </div>

      {/* Quick search across sections, subpages & files */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            size={13}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-canvas-muted"
          />
          <input
            type="text"
            value={overviewSearch}
            onChange={(e) => setOverviewSearch(e.target.value)}
            placeholder="Search sections, lab pages, or files…"
            className="linear-input w-full py-1.5 pr-7 pl-8 text-[12.5px]"
          />
          {overviewSearch && (
            <button
              type="button"
              onClick={() => setOverviewSearch("")}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-canvas-muted hover:text-canvas-text"
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {(web.parsed?.allFiles.length ?? 0) > 0 && (
          <Link
            to={`/courses/${cid}/website/files`}
            className="linear-ghost-btn bordered shrink-0"
          >
            <FileText size={13} />
            <span>All Files ({web.parsed!.allFiles.length})</span>
          </Link>
        )}
      </div>

      {matchedSubpages.length > 0 && (
        <div className="mt-3 rounded-md border border-canvas-border bg-canvas-surface">
          <div className="border-b border-canvas-border px-3.5 py-1.5 text-[12.5px] font-semibold text-canvas-muted">
            Matching subpages (opens in side panel)
          </div>
          <div className="divide-y divide-canvas-border">
            {matchedSubpages.map((sp) => (
              <button
                key={sp.id}
                type="button"
                onClick={() =>
                  openWebPage({
                    url: sp.url,
                    title: sp.title,
                    courseBaseUrl: web.parsed!.baseDirUrl || web.config!.url,
                    courseId: cid,
                  })
                }
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
              >
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-medium text-canvas-text">
                    {sp.title}
                  </div>
                  <div className="truncate text-[11px] text-canvas-muted">
                    {sp.sectionTitle}
                  </div>
                </div>
                <PanelRightOpen size={13} className="shrink-0 text-canvas-muted" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Section list */}
      <div className="mt-4 divide-y divide-canvas-border rounded-md border border-canvas-border bg-canvas-surface">
        {filteredOverviewSections.length === 0 ? (
          <div className="px-4 py-10 text-center text-[13px] text-canvas-muted">
            {qOverview
              ? "No sections match your search."
              : "No structured sections were detected on this page."}
          </div>
        ) : (
          filteredOverviewSections.map((sec) => {
            const overlapsCanvas =
              Boolean(sec.canvasOverlap) &&
              web.visibleCanvasTabIds.has(sec.canvasOverlap!);
            const isAutoExcluded =
              sec.isHeroOnly ||
              (!web.config!.showOverlappingSections && overlapsCanvas);
            const isManuallyHidden = hiddenSet.has(sec.id);
            const shownInSidebar = !isAutoExcluded && !isManuallyHidden;

            return (
              <div
                key={sec.id}
                className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]"
              >
                <Link
                  to={`/courses/${cid}/website/${sec.id}`}
                  className="min-w-0 flex-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-canvas-text">
                      {sec.title}
                    </span>
                    {sec.files.length > 0 && (
                      <span className="rounded bg-[var(--bg-badge)] px-1.5 py-0.5 text-[11px] font-medium text-canvas-muted tabular-nums">
                        {sec.files.length} {sec.files.length === 1 ? "file" : "files"}
                      </span>
                    )}
                    {overlapsCanvas && (
                      <span className="rounded border border-canvas-border px-1.5 py-0.5 text-[11px] text-canvas-muted">
                        In Canvas ({sec.canvasOverlap})
                      </span>
                    )}
                    {shownInSidebar && (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-tint)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">
                        <Check size={10} />
                        Added
                      </span>
                    )}
                  </div>
                  {sec.textPreview && (
                    <p className="mt-0.5 truncate text-[11.5px] text-canvas-muted">
                      {sec.textPreview}
                    </p>
                  )}
                </Link>

                {!isAutoExcluded && (
                  <button
                    type="button"
                    onClick={() => handleToggleSectionVisibility(sec.id)}
                    title={
                      isManuallyHidden
                        ? "Add this section to the course"
                        : "Remove this section from the course"
                    }
                    className="linear-icon-btn shrink-0"
                  >
                    {isManuallyHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
