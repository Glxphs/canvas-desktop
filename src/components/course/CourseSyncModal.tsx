import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderSync,
  Globe,
  HelpCircle,
  Home,
  Layers,
  Loader2,
  Square,
  Trash2,
  Unlink,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import {
  clearCourseSyncedFiles,
  clearCourseSyncLastRun,
  clearCourseSyncManifest,
  loadCourseSyncConfig,
  loadCourseSyncLastRun,
  loadCourseSyncManifest,
  loadCourseWebsiteConfig,
  saveCourseSyncConfig,
  type CourseSyncConfig,
  type CourseSyncPartId,
} from "@/lib/localData";
import { cancelCourseSync, runCourseSync } from "@/lib/courseSync";
import { describeCourseSync } from "@/lib/courseSyncStatus";
import {
  formatPrivateCourseName,
  isCourseHidden,
  isNameHidden,
} from "@/lib/privacy";
import { AppDialog } from "@/components/common/AppDialog";
import { PrivateValue } from "@/components/common/PrivateValue";
import { useAppStore } from "@/store/useAppStore";
import type { CanvasCourse } from "@/types/canvas";

const SIZE_LIMIT_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: 25, label: "25 MB" },
  { value: 50, label: "50 MB" },
  { value: 100, label: "100 MB" },
  { value: 250, label: "250 MB" },
  { value: 500, label: "500 MB" },
  { value: null, label: "No limit" },
];

export const CourseSyncModal: React.FC<{
  open: boolean;
  onClose: () => void;
  course: CanvasCourse;
}> = ({ open, onClose, course }) => {
  const cid = course.id;
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const privacy = useAppStore((s) => s.privacy);
  const orderedCourseIds = (
    queryClient.getQueryData<CanvasCourse[]>(["courses"]) ?? []
  ).map((c) => c.id);
  const hideCourse = isCourseHidden(privacy);
  const hidePath = hideCourse || isNameHidden(privacy);
  const activeSync = useAppStore((s) => s.activeSyncCourses[cid]);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);
  const isOffline = useAppStore((s) => s.isOffline);
  const bumpSyncManifestVersion = useAppStore((s) => s.bumpSyncManifestVersion);

  const [config, setConfig] = useState<CourseSyncConfig>(() =>
    loadCourseSyncConfig(accountId, cid)
  );
  const [expandedPart, setExpandedPart] = useState<CourseSyncPartId | null>(
    "modules"
  );
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [unlinkOnRemove, setUnlinkOnRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (open) {
      setConfig(loadCourseSyncConfig(accountId, cid));
      setConfirmRemove(false);
    }
  }, [accountId, cid, open]);

  if (!open) return null;

  const manifestRecords = Object.values(
    loadCourseSyncManifest(accountId, cid)
  );
  const websiteConfig = loadCourseWebsiteConfig(accountId, cid);
  void syncManifestVersion;

  const updateConfig = (next: CourseSyncConfig) => {
    setConfig(next);
    saveCourseSyncConfig(accountId, cid, next);
  };

  const pickFolder = async () => {
    const picked = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose sync folder for ${course.course_code || course.name}`,
    });
    if (picked && typeof picked === "string") {
      updateConfig({ ...config, folderPath: picked });
      return picked;
    }
    return null;
  };

  const handleSyncNow = async () => {
    setResultMsg(null);
    let current = config;
    if (!current.folderPath) {
      const picked = await pickFolder();
      if (!picked) return;
      current = { ...current, folderPath: picked };
    }
    // The outcome is persisted as the course's last run and shown in the footer
    await runCourseSync({
      accountId,
      course,
      config: current,
    });
  };

  const handleUnlink = () => {
    updateConfig({ ...config, folderPath: null, autoSync: false });
    setConfirmRemove(false);
    setResultMsg("Sync folder unlinked (local files kept).");
  };

  const handleRemoveSyncedFiles = async () => {
    if (!config.folderPath || manifestRecords.length === 0) return;
    setRemoving(true);
    try {
      const res = await canvasApi.removeSyncedFiles(
        config.folderPath,
        manifestRecords.map((r) => r.path)
      );
      clearCourseSyncManifest(accountId, cid);
      clearCourseSyncedFiles(accountId, cid);
      clearCourseSyncLastRun(accountId, cid);
      bumpSyncManifestVersion();
      if (unlinkOnRemove) {
        updateConfig({ ...config, folderPath: null, autoSync: false });
      }
      setConfirmRemove(false);
      setResultMsg(
        `Removed ${res.removed} synced ${res.removed === 1 ? "file" : "files"}${
          res.failed ? ` (${res.failed} failed)` : ""
        }.`
      );
    } finally {
      setRemoving(false);
    }
  };

  const partRows: Array<{
    id: CourseSyncPartId;
    label: string;
    icon: React.ReactNode;
    enabled: boolean;
    summary: string;
    onToggle: (v: boolean) => void;
    /** Extra options; rows without a body don't expand. */
    body?: React.ReactNode;
  }> = [
    {
      id: "home",
      label: "Home Page",
      icon: <Home size={14} className="text-canvas-muted" />,
      enabled: config.parts.home.enabled,
      summary: config.parts.home.includeLinkedFiles
        ? "Page .md + linked files"
        : "Page .md only",
      onToggle: (enabled) =>
        updateConfig({
          ...config,
          parts: { ...config.parts, home: { ...config.parts.home, enabled } },
        }),
      body: (
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-canvas-text">
            <input
              type="checkbox"
              checked={config.parts.home.includeLinkedFiles}
              onChange={(e) =>
                updateConfig({
                  ...config,
                  parts: {
                    ...config.parts,
                    home: {
                      ...config.parts.home,
                      includeLinkedFiles: e.target.checked,
                    },
                  },
                })
              }
              className="accent-[var(--accent)]"
            />
            <span>Also download files linked on the Home page</span>
        </label>
      ),
    },
    {
      id: "modules",
      label: "Modules",
      icon: <Layers size={14} className="text-[var(--label-blue)]" />,
      enabled: config.parts.modules.enabled,
      summary: [
        "Files",
        config.parts.modules.includeQuizzes ? "quizzes" : null,
        config.parts.modules.includePages ? "pages" : null,
      ]
        .filter(Boolean)
        .join(", "),
      onToggle: (enabled) =>
        updateConfig({
          ...config,
          parts: {
            ...config.parts,
            modules: { ...config.parts.modules, enabled },
          },
        }),
      body: (
          <div className="flex flex-wrap gap-4 text-[12px] text-canvas-text">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={config.parts.modules.includeQuizzes}
                onChange={(e) =>
                  updateConfig({
                    ...config,
                    parts: {
                      ...config.parts,
                      modules: {
                        ...config.parts.modules,
                        includeQuizzes: e.target.checked,
                      },
                    },
                  })
                }
                className="accent-[var(--accent)]"
              />
              <span>Include module quizzes (.md)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={config.parts.modules.includePages}
                onChange={(e) =>
                  updateConfig({
                    ...config,
                    parts: {
                      ...config.parts,
                      modules: {
                        ...config.parts.modules,
                        includePages: e.target.checked,
                      },
                    },
                  })
                }
                className="accent-[var(--accent)]"
              />
              <span>Include module pages (.md)</span>
            </label>
          </div>
      ),
    },
    {
      id: "files",
      label: "Files",
      icon: <Folder size={14} className="text-[var(--label-teal)]" />,
      enabled: config.parts.files.enabled,
      summary: "All course files",
      onToggle: (enabled) =>
        updateConfig({
          ...config,
          parts: { ...config.parts, files: { ...config.parts.files, enabled } },
        }),
    },
    {
      id: "quizzes",
      label: "Quizzes",
      icon: <HelpCircle size={14} className="text-[var(--label-purple)]" />,
      enabled: config.parts.quizzes.enabled,
      summary:
        config.parts.quizzes.mode === "practice"
          ? "Practice sheets, answers at the end"
          : "With answers",
      onToggle: (enabled) =>
        updateConfig({
          ...config,
          parts: {
            ...config.parts,
            quizzes: { ...config.parts.quizzes, enabled },
          },
        }),
      body: (
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="text-canvas-muted">Export format</span>
          <div className="linear-seg">
            <button
              type="button"
              onClick={() =>
                updateConfig({
                  ...config,
                  parts: {
                    ...config.parts,
                    quizzes: { ...config.parts.quizzes, mode: "review" },
                  },
                })
              }
              className={`linear-seg-tab h-[22px] text-[11.5px] ${
                config.parts.quizzes.mode === "review" ? "active" : ""
              }`}
            >
              Review (.md)
            </button>
            <button
              type="button"
              onClick={() =>
                updateConfig({
                  ...config,
                  parts: {
                    ...config.parts,
                    quizzes: { ...config.parts.quizzes, mode: "practice" },
                  },
                })
              }
              className={`linear-seg-tab h-[22px] text-[11.5px] ${
                config.parts.quizzes.mode === "practice" ? "active" : ""
              }`}
            >
              Practice (.md)
            </button>
          </div>
        </div>
      ),
    },
    {
      id: "pages",
      label: "Pages & Syllabus",
      icon: <FileText size={14} className="text-[var(--label-amber)]" />,
      enabled: config.parts.pages.enabled,
      summary: config.parts.pages.includeSyllabus
        ? "Wiki pages + Syllabus (.md)"
        : "Wiki pages (.md)",
      onToggle: (enabled) =>
        updateConfig({
          ...config,
          parts: { ...config.parts, pages: { ...config.parts.pages, enabled } },
        }),
      body: (
        <label className="flex cursor-pointer items-center gap-2 text-[12px] text-canvas-text">
          <input
            type="checkbox"
            checked={config.parts.pages.includeSyllabus}
            onChange={(e) =>
              updateConfig({
                ...config,
                parts: {
                  ...config.parts,
                  pages: {
                    ...config.parts.pages,
                    includeSyllabus: e.target.checked,
                  },
                },
              })
            }
            className="accent-[var(--accent)]"
          />
          <span>Also export course Syllabus (Syllabus.md)</span>
        </label>
      ),
    },
    ...(websiteConfig?.enabled
      ? [
          {
            id: "website" as CourseSyncPartId,
            label: "Course Website",
            icon: <Globe size={14} className="text-[var(--accent-text)]" />,
            enabled: config.parts.website.enabled,
            summary: "All website files",
            onToggle: (enabled: boolean) =>
              updateConfig({
                ...config,
                parts: {
                  ...config.parts,
                  website: { ...config.parts.website, enabled },
                },
              }),
            body: (
              <div className="truncate font-mono text-[11px] text-canvas-muted">
                {websiteConfig.url}
              </div>
            ),
          },
        ]
      : []),
  ];

  const anyPartEnabled = partRows.some((r) => r.enabled);
  const syncView = describeCourseSync({
    folderPath: config.folderPath,
    active: activeSync,
    lastRun: loadCourseSyncLastRun(accountId, cid),
    isOffline,
  });

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <FolderSync size={15} className="text-[var(--accent-text)]" />
          <span>Course Sync Settings</span>
        </span>
      }
      description={(() => {
        if (hideCourse) {
          return formatPrivateCourseName(
            privacy,
            course.course_code || course.name,
            cid,
            orderedCourseIds
          );
        }
        if (!course.course_code) return course.name;
        const escaped = course.course_code.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const cleanName = course.name.replace(new RegExp(`^${escaped}\\s*[:\\-–—·]?\\s*`, "i"), "").trim();
        return cleanName && cleanName !== course.course_code
          ? `${course.course_code} — ${cleanName}`
          : course.course_code;
      })()}
      size="lg"
      bodyClassName="space-y-4"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="min-w-0 flex-1 truncate text-[12px] text-canvas-muted">
            {activeSync ? (
              <span
                className={`font-medium tabular-nums ${
                  activeSync.stopping
                    ? "text-[var(--status-progress-text,var(--status-progress))]"
                    : "text-[var(--accent-text)]"
                }`}
              >
                {activeSync.status}
              </span>
            ) : resultMsg ? (
              <span className="font-medium text-canvas-secondary">
                {resultMsg}
              </span>
            ) : syncView.kind === "unlinked" ? (
              <span>
                {manifestRecords.length === 0
                  ? "Nothing synced yet"
                  : `${manifestRecords.length} synced ${manifestRecords.length === 1 ? "item" : "items"}`}
              </span>
            ) : (
              <span
                title={syncView.detail}
                className={`tabular-nums ${
                  syncView.tone === "urgent"
                    ? "font-medium text-[var(--status-urgent-text,var(--status-urgent))]"
                    : syncView.tone === "progress"
                      ? "font-medium text-[var(--status-progress-text,var(--status-progress))]"
                      : ""
                }`}
              >
                {syncView.detail}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {activeSync ? (
              <button
                type="button"
                onClick={() => cancelCourseSync(cid)}
                disabled={activeSync.stopping}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-3 text-[12px] font-medium text-[var(--status-urgent-text)] hover:opacity-90"
              >
                <Square size={10} fill="currentColor" />
                <span>{activeSync.stopping ? "Stopping…" : "Stop"}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!anyPartEnabled || isOffline}
                onClick={handleSyncNow}
                className="linear-primary-btn h-[30px] px-3.5 text-[12.5px]"
              >
                <FolderSync size={13} />
                <span>{syncView.kind === "stopped" ? "Resume sync" : "Sync now"}</span>
              </button>
            )}
          </div>
        </div>
      }
    >
          {/* Local Folder */}
          <div className="rounded-lg border border-canvas-border bg-[var(--bg-main)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-canvas-muted">
                Local sync folder
              </span>
              <div className="flex items-center gap-1.5">
                {config.folderPath && (
                  <button
                    type="button"
                    onClick={() => canvasApi.openFolder(config.folderPath!)}
                    className="linear-ghost-btn h-[22px] px-1.5 text-[11.5px]"
                  >
                    <FolderOpen size={11} />
                    <span>Open</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={pickFolder}
                  className="linear-ghost-btn bordered h-[22px] px-2 text-[11.5px]"
                >
                  {config.folderPath ? "Change" : "Choose folder"}
                </button>
              </div>
            </div>

            {config.folderPath ? (
              <div className="mt-1.5 space-y-2">
                <div
                  className="truncate font-mono text-[11.5px] text-canvas-secondary"
                  title={hidePath ? undefined : config.folderPath}
                >
                  <PrivateValue
                    hidden={hidePath}
                    placeholder="Local sync folder linked"
                    allowReveal
                    revealLabel="Reveal sync folder path"
                  >
                    {config.folderPath}
                  </PrivateValue>
                </div>

                {!confirmRemove ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleUnlink}
                      className="inline-flex items-center gap-1 text-[11.5px] text-canvas-muted hover:text-canvas-text"
                    >
                      <Unlink size={11} />
                      <span>Unlink folder</span>
                    </button>
                    {manifestRecords.length > 0 && (
                      <>
                        <span className="text-canvas-muted/40">·</span>
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(true)}
                          className="inline-flex items-center gap-1 text-[11.5px] text-[var(--status-urgent-text)] hover:underline"
                        >
                          <Trash2 size={11} />
                          <span>Remove {manifestRecords.length} synced {manifestRecords.length === 1 ? "file" : "files"}</span>
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="rounded border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] p-2.5 text-[11.5px]">
                    <p className="text-canvas-text">
                      Delete {manifestRecords.length} synced {manifestRecords.length === 1 ? "file" : "files"} from this computer?
                    </p>
                    <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-canvas-muted">
                      <input
                        type="checkbox"
                        checked={unlinkOnRemove}
                        onChange={(e) => setUnlinkOnRemove(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Also unlink sync folder</span>
                    </label>
                    <div className="mt-2 flex justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={removing}
                        onClick={() => setConfirmRemove(false)}
                        className="rounded px-2 py-0.5 text-canvas-muted hover:text-canvas-text"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={removing}
                        onClick={handleRemoveSyncedFiles}
                        className="inline-flex items-center gap-1 rounded bg-[#b42318] px-2.5 py-0.5 font-medium text-white hover:opacity-90 disabled:opacity-50 dark:bg-[#dc2626]"
                      >
                        {removing && <Loader2 size={11} className="animate-spin" />}
                        <span>Delete files</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-1.5 text-[12px] text-canvas-muted">
                No folder linked yet. Choose a local folder to sync selected
                course parts.
              </p>
            )}
          </div>

          {/* Per-Part Toggles */}
          <div>
            <div className="mb-2 text-[12.5px] font-semibold text-canvas-muted">
              Parts to sync
            </div>
            <div className="divide-y divide-canvas-border overflow-hidden rounded-lg border border-canvas-border bg-[var(--bg-main)]">
              {partRows.map((part) => {
                const isOpen = expandedPart === part.id;
                return (
                  <div key={part.id}>
                    <div className="flex items-center gap-2.5 px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={part.enabled}
                        onChange={(e) => {
                          part.onToggle(e.target.checked);
                          if (e.target.checked && part.body) setExpandedPart(part.id);
                        }}
                        aria-label={`Sync ${part.label}`}
                        className="accent-[var(--accent)]"
                      />
                      {part.body ? (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedPart(isOpen ? null : part.id)
                          }
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {part.icon}
                          <span className="text-[13px] font-medium text-canvas-text">
                            {part.label}
                          </span>
                          <span className="ml-auto truncate text-[11.5px] text-canvas-muted">
                            {part.enabled ? part.summary : "Off"}
                          </span>
                          {isOpen ? (
                            <ChevronDown size={13} className="shrink-0 text-canvas-muted" />
                          ) : (
                            <ChevronRight size={13} className="shrink-0 text-canvas-muted" />
                          )}
                        </button>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {part.icon}
                          <span className="text-[13px] font-medium text-canvas-text">
                            {part.label}
                          </span>
                          {/* Chevron-width spacer keeps summaries aligned with expandable rows */}
                          <span className="ml-auto truncate pr-[21px] text-[11.5px] text-canvas-muted">
                            {part.enabled ? part.summary : "Off"}
                          </span>
                        </div>
                      )}
                    </div>
                    {isOpen && part.body && (
                      <div className="border-t border-canvas-border bg-[var(--bg-pill)] px-3.5 py-2.5">
                        {part.body}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Global Options */}
          <div className="space-y-2 rounded-lg border border-canvas-border bg-[var(--bg-main)] px-3.5 py-2.5 text-[12px]">
            <label className="flex items-center justify-between gap-2 text-canvas-text">
              <span>
                Skip files larger than
                <span className="block text-[11.5px] text-canvas-muted">
                  Keeps lecture videos and datasets out of the folder
                </span>
              </span>
              <select
                value={config.maxFileSizeMb ?? "none"}
                onChange={(e) =>
                  updateConfig({
                    ...config,
                    maxFileSizeMb:
                      e.target.value === "none" ? null : Number(e.target.value),
                  })
                }
                className="linear-input py-0.5 text-[12px] tabular-nums"
              >
                {SIZE_LIMIT_OPTIONS.map((o) => (
                  <option key={o.label} value={o.value ?? "none"}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-canvas-text">
              <span>Number files in module order (01 - …)</span>
              <input
                type="checkbox"
                checked={config.prefixOrder}
                onChange={(e) =>
                  updateConfig({ ...config, prefixOrder: e.target.checked })
                }
                className="accent-[var(--accent)]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-canvas-text">
              <span>Auto-sync new items when opening this course</span>
              <input
                type="checkbox"
                checked={config.autoSync}
                onChange={(e) =>
                  updateConfig({ ...config, autoSync: e.target.checked })
                }
                className="accent-[var(--accent)]"
              />
            </label>
          </div>
    </AppDialog>
  );
};
