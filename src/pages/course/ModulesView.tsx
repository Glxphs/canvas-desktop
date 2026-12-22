import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Search,
  Square,
  X,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import {
  loadCourseSyncConfig,
  loadCourseSyncManifest,
  type SyncedItemRecord,
} from "@/lib/localData";
import { resolveModuleFile } from "@/lib/courseSync";
import { exportQuizToMarkdown, htmlToReadableMarkdown } from "@/lib/quizExport";
import { StatusRing } from "@/components/common/LinearGlyphs";
import { deduplicateFilename } from "@/hooks/useBatchSelection";
import { AppDialog } from "@/components/common/AppDialog";
import {
  SyncStatusBadge,
  type OneDriveSyncStatus,
} from "@/components/common/SyncStatusBadge";
import { isTransferStopped, useAppStore, watchStopAll } from "@/store/useAppStore";
import { useAnnotatedPdfs } from "@/hooks/useAnnotatedPdfs";
import { AnnotatedBadge } from "@/components/common/AnnotatedBadge";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import { classifyFileType } from "@/lib/fileTypes";
import type {
  CanvasCourse,
  CanvasFile,
  CanvasModuleItem,
} from "@/types/canvas";
import {
  EmptyState,
  ErrorBanner,
  ListSkeleton,
} from "@/components/common/StateViews";

const TYPE_FILTERS = [
  { id: "all", label: "All" },
  { id: "File", label: "Files" },
  { id: "Assignment", label: "Assignments" },
  { id: "Page", label: "Pages" },
  { id: "Quiz", label: "Quizzes" },
  { id: "Discussion", label: "Discussions" },
] as const;

function isDownloadableItem(item: CanvasModuleItem): boolean {
  return (
    item.type === "File" ||
    (item.type === "Quiz" && item.content_id != null) ||
    (item.type === "Page" && Boolean(item.page_url))
  );
}

function manifestKeyForItem(item: CanvasModuleItem): string {
  if (item.type === "Quiz") return `module-quiz:${item.id}`;
  if (item.type === "Page") return `module-page:${item.id}`;
  return `module-file:${item.id}`;
}

function itemIcon(item: CanvasModuleItem) {
  switch (item.type) {
    case "Assignment":
      return <ClipboardList size={14} className="shrink-0 text-[var(--label-blue)]" />;
    case "Quiz":
      return <HelpCircle size={14} className="shrink-0 text-[var(--label-purple)]" />;
    case "Discussion":
      return <MessageSquare size={14} className="shrink-0 text-[var(--label-teal)]" />;
    case "Page":
      return <FileText size={14} className="shrink-0 text-[var(--label-amber)]" />;
    case "File": {
      const info = classifyFileType({ title: item.title, url: item.url });
      if (info.category !== "other") {
        return <FileTypeIcon file={{ title: item.title, url: item.url }} size={15} />;
      }
      return <Paperclip size={14} className="shrink-0 text-canvas-muted" />;
    }
    case "ExternalUrl":
    case "ExternalTool":
      return <ExternalLink size={14} className="shrink-0 text-canvas-muted" />;
    default:
      return null;
  }
}

interface DownloadTarget {
  moduleName: string;
  item: CanvasModuleItem;
}

export const ModulesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course?: CanvasCourse }>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const annotatedKeys = useAnnotatedPdfs(cid).keys;
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const stopTransfer = useAppStore((s) => s.stopTransfer);
  const liveSyncStates = useAppStore((s) => s.liveSyncStates);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);

  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [openingItemId, setOpeningItemId] = useState<number | null>(null);
  const [openError, setOpenError] = useState<unknown>(null);

  // Selection & Download state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [dlStatus, setDlStatus] = useState<string | null>(null);
  const lastClickedKeyRef = useRef<string | null>(null);
  const cancelRef = useRef(false);
  const activePidRef = useRef<string | null>(null);

  // Read-only sync manifest for OneDrive-style badges
  const [manifest, setManifest] = useState<Record<string, SyncedItemRecord>>(() =>
    loadCourseSyncManifest(accountId, cid)
  );
  const [existsMap, setExistsMap] = useState<Record<string, boolean>>({});

  const modulesQ = useQuery({
    queryKey: ["modules", cid],
    queryFn: () => canvasApi.getModules(cid),
  });

  const modules = modulesQ.data ?? [];
  const hasSyncFolder = Boolean(loadCourseSyncConfig(accountId, cid).folderPath);

  useEffect(() => {
    setManifest(loadCourseSyncManifest(accountId, cid));
  }, [accountId, cid, syncManifestVersion]);

  useEffect(() => {
    setSelectMode(false);
    setSelectedKeys(new Set());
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

  useEffect(() => {
    if (!selectMode || reviewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectMode(false);
        setSelectedKeys(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewOpen, selectMode]);

  const filteredModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return modules
      .map((m) => {
        const items = (m.items ?? []).filter((item) => {
          if (item.type === "SubHeader") {
            return !q && typeFilter === "all";
          }
          if (typeFilter !== "all" && item.type !== typeFilter) return false;
          if (!q) return true;
          return (
            item.title.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q)
          );
        });
        return { ...m, items };
      })
      .filter((m) => {
        if (!q && typeFilter === "all") return true;
        return (m.items?.length ?? 0) > 0;
      });
  }, [modules, search, typeFilter]);

  const visibleTargets = useMemo<DownloadTarget[]>(() => {
    const out: DownloadTarget[] = [];
    for (const m of filteredModules) {
      if (m.state === "locked") continue;
      for (const item of m.items ?? []) {
        if (!isDownloadableItem(item)) continue;
        out.push({ moduleName: m.name, item });
      }
    }
    return out;
  }, [filteredModules]);

  const allTargets = useMemo<DownloadTarget[]>(() => {
    const out: DownloadTarget[] = [];
    for (const m of modules) {
      if (m.state === "locked") continue;
      for (const item of m.items ?? []) {
        if (!isDownloadableItem(item)) continue;
        out.push({ moduleName: m.name, item });
      }
    }
    return out;
  }, [modules]);

  const getBadgeState = (
    item: CanvasModuleItem
  ): { status: OneDriveSyncStatus; localPath?: string } => {
    const mKey = manifestKeyForItem(item);
    const live =
      liveSyncStates[`${cid}:${mKey}`] ??
      (item.type === "File" && item.content_id != null
        ? liveSyncStates[`${cid}:course-file:${item.content_id}`]
        : undefined) ??
      (item.type === "Quiz" && item.content_id != null
        ? liveSyncStates[`${cid}:quiz:${item.content_id}`]
        : undefined);
    if (live) return { status: live };

    const rec =
      manifest[mKey] ??
      (item.type === "File" && item.content_id != null
        ? manifest[`course-file:${item.content_id}`]
        : undefined) ??
      (item.type === "Quiz" && item.content_id != null
        ? manifest[`quiz:${item.content_id}`]
        : undefined);
    if (!rec) return { status: "unsynced" };
    if (existsMap[rec.path] === false) {
      return { status: "missing", localPath: rec.path };
    }
    return { status: "synced", localPath: rec.path };
  };

  if (modulesQ.isLoading) return <ListSkeleton rows={8} />;
  if (modulesQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={modulesQ.error} onRetry={() => modulesQ.refetch()} />
      </div>
    );
  }

  const toggleCollapse = (id: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectItem = (key: string, shiftKey: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedKeyRef.current) {
        const orderedKeys = visibleTargets.map((t) => manifestKeyForItem(t.item));
        const a = orderedKeys.indexOf(lastClickedKeyRef.current);
        const b = orderedKeys.indexOf(key);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const shouldSelect = !prev.has(key);
          for (let i = start; i <= end; i++) {
            if (shouldSelect) next.add(orderedKeys[i]);
            else next.delete(orderedKeys[i]);
          }
          lastClickedKeyRef.current = key;
          return next;
        }
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      lastClickedKeyRef.current = key;
      return next;
    });
  };

  const toggleSelectModule = (modItems: CanvasModuleItem[]) => {
    const keys = modItems.filter(isDownloadableItem).map(manifestKeyForItem);
    if (keys.length === 0) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const allSelected = keys.every((k) => prev.has(k));
      for (const k of keys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const openModuleFile = async (
    item: CanvasModuleItem,
    moduleItems: CanvasModuleItem[]
  ) => {
    setOpenError(null);
    setOpeningItemId(item.id);
    try {
      const file = await resolveModuleFile(cid, item);
      if (file) {
        const fileItems = moduleItems.filter((x) => x.type === "File");
        setPreviewFile(file, [file]);
        if (fileItems.length > 1) {
          Promise.all(
            fileItems.map((fi) =>
              fi.id === item.id
                ? Promise.resolve(file)
                : resolveModuleFile(cid, fi)
            )
          ).then((resolved) => {
            const valid = resolved.filter((x): x is CanvasFile => Boolean(x));
            if (valid.length > 1) setPreviewFile(file, valid);
          });
        }
        return;
      }

      if (item.html_url) {
        await authApi.openAuthenticatedWindow(item.html_url, item.title);
        return;
      }
      navigate(`/courses/${cid}/files`);
    } catch (err) {
      setOpenError(err);
    } finally {
      setOpeningItemId(null);
    }
  };

  const openItem = async (
    item: CanvasModuleItem,
    moduleItems: CanvasModuleItem[]
  ) => {
    setOpenError(null);
    switch (item.type) {
      case "Assignment":
        if (item.content_id) navigate(`/courses/${cid}/assignments/${item.content_id}`);
        break;
      case "Quiz":
        if (item.content_id) navigate(`/courses/${cid}/quizzes/${item.content_id}`);
        break;
      case "Discussion":
        if (item.content_id) navigate(`/courses/${cid}/discussions/${item.content_id}`);
        break;
      case "Page":
        if (item.page_url) navigate(`/courses/${cid}/pages/${item.page_url}`);
        break;
      case "File":
        await openModuleFile(item, moduleItems);
        break;
      case "ExternalUrl":
        if (item.external_url) {
          await authApi.openAuthenticatedWindow(item.external_url, item.title);
        }
        break;
      case "ExternalTool":
        if (item.external_url) {
          try {
            const l = await canvasApi.getSessionlessLaunch(cid, item.external_url);
            await authApi.openAuthenticatedWindow(
              l.url || item.external_url,
              item.title
            );
          } catch {
            await authApi.openAuthenticatedWindow(item.external_url, item.title);
          }
        }
        break;
    }
  };

  const selectedTargets = allTargets.filter((t) =>
    selectedKeys.has(manifestKeyForItem(t.item))
  );
  const visibleTargetKeySet = new Set(
    visibleTargets.map((t) => manifestKeyForItem(t.item))
  );
  const visibleSelectedCount = selectedTargets.filter((t) =>
    visibleTargetKeySet.has(manifestKeyForItem(t.item))
  ).length;
  const hiddenSelectedCount = Math.max(
    0,
    selectedTargets.length - visibleSelectedCount
  );
  const tallyLabel =
    hiddenSelectedCount > 0
      ? `${selectedTargets.length} selected · ${hiddenSelectedCount} hidden`
      : `${selectedTargets.length} selected`;

  const handleDownloadSelected = async () => {
    const snapshot = [...selectedTargets];
    if (snapshot.length === 0) return;
    const picked = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose download folder for ${course?.course_code || "course"}`,
    });
    if (!picked || typeof picked !== "string") return;

    setReviewOpen(false);
    cancelRef.current = false;
    const stoppedAll = watchStopAll();
    const isCancelled = () => cancelRef.current || stoppedAll();
    setDlBusy(true);
    let downloaded = 0;
    let failed = 0;
    let cancelled = false;
    const usedNamesByModule = new Map<string, Set<string>>();
    const getSafeName = (mod: string, name: string) => {
      const k = mod.toLowerCase();
      if (!usedNamesByModule.has(k)) usedNamesByModule.set(k, new Set());
      return deduplicateFilename(name, usedNamesByModule.get(k)!);
    };

    for (let i = 0; i < snapshot.length; i++) {
      if (isCancelled()) {
        cancelled = true;
        break;
      }
      const { moduleName, item } = snapshot[i];
      setDlStatus(`Downloading ${i + 1} / ${snapshot.length}: ${item.title}…`);
      const pid = `mod-dl-${cid}-${item.id}-${Date.now()}`;
      activePidRef.current = pid;

      try {
        if (item.type === "Quiz" && item.content_id != null) {
          const { fileName: rawName, markdown } = await exportQuizToMarkdown(
            cid,
            item.content_id,
            course?.name || course?.course_code
          );
          const fileName = getSafeName(moduleName, rawName);
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          upsertTransfer({
            id: pid,
            kind: "download",
            name: fileName,
            bytes: markdown.length,
            total: markdown.length,
            status: "active",
          });
          const res = await canvasApi.writeTextToSubfolder({
            rootDir: picked,
            subfolder: moduleName,
            fileName,
            content: markdown,
            skipExisting: false,
          });
          downloaded++;
          upsertTransfer({ id: pid, status: "done", destPath: res.path });
        } else if (item.type === "Page" && item.page_url) {
          const p = await canvasApi.getPage(cid, item.page_url);
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          const md = `# ${p.title}\n\n${htmlToReadableMarkdown(p.body)}\n`;
          const fileName = getSafeName(
            moduleName,
            `${(p.title || item.title).replace(/[<>:"/\\|?*]+/g, "_").trim()}.md`
          );
          upsertTransfer({
            id: pid,
            kind: "download",
            name: fileName,
            bytes: md.length,
            total: md.length,
            status: "active",
          });
          const res = await canvasApi.writeTextToSubfolder({
            rootDir: picked,
            subfolder: moduleName,
            fileName,
            content: md,
            skipExisting: false,
          });
          downloaded++;
          upsertTransfer({ id: pid, status: "done", destPath: res.path });
        } else {
          const file = await resolveModuleFile(cid, item);
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          if (!file) {
            failed++;
            continue;
          }
          const fileName = getSafeName(
            moduleName,
            file.display_name || file.filename || item.title
          );
          upsertTransfer({
            id: pid,
            kind: "download",
            name: fileName,
            bytes: 0,
            total: file.size ?? null,
            status: "active",
          });
          const res = await canvasApi.downloadToSubfolder({
            fileUrl: file.url,
            rootDir: picked,
            subfolder: moduleName,
            fileName,
            progressId: pid,
            skipExisting: false,
          });
          downloaded++;
          upsertTransfer({ id: pid, status: "done", destPath: res.path });
        }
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
          kind: "download",
          name: item.title,
          bytes: 0,
          total: null,
          status: "error",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    setDlBusy(false);
    setDlStatus(
      `${cancelled ? "Stopped" : "Downloaded"}: ${downloaded} ${downloaded === 1 ? "item" : "items"}${
        failed ? `, ${failed} failed` : ""
      }`
    );
    setTimeout(() => setDlStatus(null), 5000);
  };

  const hasSearch = search.trim().length > 0;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
            <Search size={13} className="shrink-0 text-canvas-muted" />
            <input
              aria-label="Search modules and items"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search modules & items…"
              className="w-36 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-48"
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

          <div
            className="linear-seg modules-type-tabs"
            role="group"
            aria-label="Filter module items by type"
          >
            {TYPE_FILTERS.map((f) => (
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
            aria-label="Filter module items by type"
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value as (typeof TYPE_FILTERS)[number]["id"])
            }
            className="linear-input modules-type-select py-1 text-[12.5px]"
          >
            {TYPE_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>

          {dlStatus && (
            <span className="text-[12px] font-medium text-[var(--accent-text)]">
              {dlStatus}
            </span>
          )}
          {dlBusy && (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
                if (activePidRef.current) stopTransfer(activePidRef.current);
                setDlStatus("Stopping…");
              }}
              className="inline-flex h-[22px] items-center gap-1 rounded border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-2 text-[11.5px] font-medium text-[var(--status-urgent-text)] hover:opacity-90"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {modules.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => {
                    if (v) setSelectedKeys(new Set());
                    return !v;
                  });
                }}
                className={`linear-ghost-btn bordered h-[24px] px-2 text-[12px] ${
                  selectMode ? "active text-[var(--accent-text)]" : ""
                }`}
              >
                <CheckSquare size={12} />
                <span className="btn-label">
                  {selectMode ? "Done" : "Select"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (collapsed.size === modules.length) setCollapsed(new Set());
                  else setCollapsed(new Set(modules.map((m) => m.id)));
                }}
                className="linear-ghost-btn h-[24px] px-2 text-[12px]"
              >
                {collapsed.size === modules.length ? "Expand all" : "Collapse all"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clean Selection Helper Strip */}
      {selectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--accent-tint)] px-4 py-1.5 text-[12px]">
          <span className="font-medium text-[var(--accent-text)]">
            Selection mode{" "}
            <span className="font-normal text-canvas-muted">
              (click a module or item, Shift+Click for range)
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setSelectedKeys((prev) => {
                  const next = new Set(prev);
                  for (const t of visibleTargets) next.add(manifestKeyForItem(t.item));
                  return next;
                })
              }
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px]"
            >
              Select visible
            </button>
            <button
              type="button"
              disabled={visibleSelectedCount === 0}
              onClick={() =>
                setSelectedKeys((prev) => {
                  const next = new Set(prev);
                  for (const t of visibleTargets) next.delete(manifestKeyForItem(t.item));
                  return next;
                })
              }
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px] disabled:opacity-45"
            >
              Clear visible
            </button>
            <button
              type="button"
              disabled={selectedKeys.size === 0}
              onClick={() => setSelectedKeys(new Set())}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px] disabled:opacity-45"
            >
              Clear all
            </button>
          </div>
        </div>
      )}

      {openError != null && (
        <div className="border-b border-canvas-border px-4 py-3">
          <ErrorBanner error={openError} />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-16">
        {filteredModules.length === 0 ? (
          <EmptyState
            title={
              hasSearch || typeFilter !== "all"
                ? "No matching module items"
                : "No modules published"
            }
            description={
              hasSearch || typeFilter !== "all"
                ? "Try clearing your search or filter."
                : "Your instructor hasn't published any modules yet."
            }
            action={
              hasSearch || typeFilter !== "all" ? (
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
          filteredModules.map((m) => {
            const isCollapsed = !hasSearch && collapsed.has(m.id);
            const locked = m.state === "locked";
            const modDownloadables = (m.items ?? []).filter(isDownloadableItem);
            const fileCount = modDownloadables.length;
            const modSelectedCount = modDownloadables.filter((it) =>
              selectedKeys.has(manifestKeyForItem(it))
            ).length;
            const modAllSelected =
              fileCount > 0 && modSelectedCount === fileCount;
            const modSomeSelected =
              modSelectedCount > 0 && modSelectedCount < fileCount;
            const reqItems = (m.items ?? []).filter((it) => Boolean(it.completion_requirement));
            const reqDoneCount = reqItems.filter((it) => Boolean(it.completion_requirement?.completed)).length;

            return (
              <section key={m.id}>
                <div className="linear-group-head">
                  {selectMode && fileCount > 0 && !locked && (
                    <input
                      type="checkbox"
                      checked={modAllSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = modSomeSelected;
                      }}
                      onChange={() => toggleSelectModule(m.items ?? [])}
                      aria-label={`Select all downloadable items in ${m.name}`}
                      className="mr-1 shrink-0 accent-[var(--accent)]"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => toggleCollapse(m.id)}
                    aria-expanded={!isCollapsed}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight size={13} className="shrink-0 text-canvas-muted" />
                    ) : (
                      <ChevronDown size={13} className="shrink-0 text-canvas-muted" />
                    )}
                    <span className="truncate font-medium text-canvas-text">
                      {m.name}
                    </span>
                    {locked && (
                      <Lock size={12} className="shrink-0 text-canvas-muted" />
                    )}
                    {m.state === "completed" && (
                      <StatusRing status="done" size={14} />
                    )}
                    <span className="gh-count">{m.items?.length ?? 0}</span>
                    {reqItems.length > 0 && (
                      <span className="text-[11.5px] font-normal text-canvas-muted tabular-nums">
                        {reqDoneCount}/{reqItems.length} done
                      </span>
                    )}
                  </button>
                  {m.unlock_at && locked && (
                    <span className="ml-auto text-[12px] font-normal text-canvas-muted tabular-nums">
                      Unlocks {formatDateShort(m.unlock_at)}
                    </span>
                  )}
                </div>

                {!isCollapsed &&
                  (m.items ?? []).map((item) => {
                    if (item.type === "SubHeader") {
                      return (
                        <div
                          key={item.id}
                          className="border-b border-canvas-border bg-[var(--bg-pill)] py-1.5 pr-4 text-[12.5px] font-semibold text-canvas-muted"
                          style={{ paddingLeft: `${24 + item.indent * 18}px` }}
                        >
                          {item.title}
                        </div>
                      );
                    }
                    const done = Boolean(item.completion_requirement?.completed);
                    const isOpening = openingItemId === item.id;
                    const downloadable = isDownloadableItem(item);
                    const key = manifestKeyForItem(item);
                    const isSelected = selectedKeys.has(key);
                    const badge = downloadable
                      ? getBadgeState(item)
                      : null;

                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={locked ? -1 : 0}
                        onClick={(e) => {
                          if (locked || isOpening) return;
                          if (selectMode && downloadable) {
                            toggleSelectItem(key, e.shiftKey);
                            return;
                          }
                          openItem(item, m.items ?? []);
                        }}
                        onKeyDown={(e) => {
                          if (locked || isOpening) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            if (selectMode && downloadable) {
                              toggleSelectItem(key, e.shiftKey);
                            } else {
                              openItem(item, m.items ?? []);
                            }
                          }
                        }}
                        className={`linear-row ${
                          locked
                            ? "cursor-not-allowed bg-[var(--bg-pill)]"
                            : isOpening
                              ? "cursor-wait"
                              : "cursor-pointer"
                        } ${isSelected ? "bg-[var(--bg-selected)]" : ""}`}
                        style={{ paddingLeft: `${24 + item.indent * 18}px` }}
                      >
                        {selectMode && (
                          <span className="flex w-4 shrink-0 items-center justify-center">
                            {downloadable && !locked ? (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => {}}
                                tabIndex={-1}
                                className="pointer-events-none accent-[var(--accent)]"
                              />
                            ) : null}
                          </span>
                        )}

                        {isOpening ? (
                          <Loader2
                            size={14}
                            className="shrink-0 animate-spin text-canvas-primary"
                          />
                        ) : locked ? (
                          <Lock size={14} className="shrink-0 text-canvas-muted" />
                        ) : (
                          itemIcon(item)
                        )}
                        <span
                          className={`r-title ${locked ? "!text-canvas-secondary" : ""}`}
                        >
                          {item.title}
                        </span>

                        <div className="r-right">
                          {(item.type === "Assignment" ||
                            item.type === "Quiz" ||
                            item.type === "Discussion") &&
                            item.content_details && (
                              <span className="hidden items-center gap-1.5 text-[12px] text-canvas-muted tabular-nums sm:inline-flex">
                                {item.content_details.due_at && (
                                  <span>Due {formatDateShort(item.content_details.due_at)}</span>
                                )}
                                {item.content_details.due_at &&
                                  item.content_details.points_possible != null && (
                                    <span aria-hidden="true">·</span>
                                  )}
                                {item.content_details.points_possible != null && (
                                  <span>{item.content_details.points_possible} pts</span>
                                )}
                              </span>
                            )}
                          {item.type === "File" && !locked && (
                            <FileExtBadge
                              file={{ title: item.title, url: item.url }}
                              className="hidden sm:inline-flex"
                            />
                          )}
                          {item.type === "File" &&
                            item.content_id != null &&
                            annotatedKeys.has(`file:${item.content_id}`) && <AnnotatedBadge />}
                          {badge && (
                            <SyncStatusBadge
                              status={badge.status}
                              localPath={badge.localPath}
                              showUnsynced={hasSyncFolder}
                            />
                          )}
                          {locked && (
                            <span className="linear-pill text-[11px] text-canvas-secondary">
                              Locked
                            </span>
                          )}
                          {item.completion_requirement && (
                            <span className="inline-flex min-w-[64px] items-center justify-end gap-1.5 text-[12px] text-canvas-muted">
                              {done ? (
                                <StatusRing status="done" size={14} />
                              ) : (
                                ({
                                  must_view: "Must view",
                                  must_submit: "Must submit",
                                  must_contribute: "Must contribute",
                                  must_mark_done: "Mark done",
                                  min_score: "Min score",
                                }[item.completion_requirement.type] ??
                                  item.completion_requirement.type.replace(/_/g, " "))
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </section>
            );
          })
        )}
      </div>

      {/* Sticky Bottom Download Action Bar (stays visible even when selected items are hidden by filter) */}
      {(selectMode || selectedTargets.length > 0) && selectedTargets.length > 0 && (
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
                setSelectedKeys(new Set());
              }}
              aria-label="Clear selection and exit"
              className="linear-icon-btn h-7 w-7"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <AppDialog
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title={`Selected module items (${selectedTargets.length})`}
        description="Items selected across filters will all be included in this download."
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setSelectedKeys(new Set());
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
              disabled={dlBusy || selectedTargets.length === 0}
              onClick={handleDownloadSelected}
              className="linear-primary-btn"
            >
              <Download size={13} />
              <span>Download {selectedTargets.length}</span>
            </button>
          </>
        }
      >
        <div className="divide-y divide-canvas-border">
          {selectedTargets.map(({ moduleName, item }) => {
            const k = manifestKeyForItem(item);
            return (
              <div key={k} className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-canvas-text">{item.title}</div>
                  <div className="truncate text-[11px] text-canvas-muted">
                    {moduleName} · {item.type}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${item.title} from selection`}
                  onClick={() =>
                    setSelectedKeys((prev) => {
                      const next = new Set(prev);
                      next.delete(k);
                      return next;
                    })
                  }
                  className="linear-icon-btn h-6 w-6"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      </AppDialog>
    </div>
  );
};
