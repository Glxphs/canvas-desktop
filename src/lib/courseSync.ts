import { canvasApi, externalSiteApi } from "@/lib/canvasApi";
import { parseCourseWebsiteHtml } from "@/lib/courseWebsiteParser";
import {
  formatOrderedName,
  loadCourseWebsiteConfig,
  upsertCourseSyncedItems,
  type CourseSyncConfig,
  type SyncedItemRecord,
  saveCourseSyncLastRun,
} from "@/lib/localData";
import { exportQuizToMarkdown, htmlToReadableMarkdown } from "@/lib/quizExport";
import {
  isTransferStopped,
  useAppStore,
  watchStopAll,
  type LiveSyncItemState,
} from "@/store/useAppStore";
import type {
  CanvasCourse,
  CanvasFile,
  CanvasModuleItem,
  CanvasQuiz,
} from "@/types/canvas";

export async function resolveModuleFile(
  cid: number,
  item: CanvasModuleItem
): Promise<CanvasFile | null> {
  const loaders: Array<() => Promise<CanvasFile>> = [];
  if (item.url) {
    loaders.push(() => canvasApi.getFileByUrl(item.url!));
  }
  if (item.content_id) {
    loaders.push(() => canvasApi.getCourseFile(cid, item.content_id!));
    loaders.push(() => canvasApi.getFile(item.content_id!));
  }
  for (const load of loaders) {
    try {
      const f = await load();
      if (f && f.url) return f;
    } catch {
      // try next fallback
    }
  }
  return null;
}

export function extractLinkedFileIdsFromHtml(html?: string | null): number[] {
  if (!html) return [];
  const ids = new Set<number>();
  const re = /\/files\/(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const id = Number(m[1]);
    if (Number.isFinite(id) && id > 0) ids.add(id);
  }
  return Array.from(ids);
}

function sanitizeMdName(title: string, fallback: string): string {
  const cleaned = title.replace(/[<>:"/\\|?*]+/g, "_").trim() || fallback;
  return cleaned.toLowerCase().endsWith(".md") ? cleaned : `${cleaned}.md`;
}

// Per-course cancellation flags
const cancelFlags = new Map<number, boolean>();
/** The transfer each course sync is running, so stopping can end it mid-file. */
const activeSyncPids = new Map<number, string>();

export function cancelCourseSync(courseId: number): void {
  cancelFlags.set(courseId, true);
  const store = useAppStore.getState();
  const pid = activeSyncPids.get(courseId);
  if (pid) store.stopTransfer(pid);
  const current = store.activeSyncCourses[courseId];
  if (current) {
    store.setActiveSyncCourse(courseId, {
      ...current,
      status: "Stopping…",
      stopping: true,
    });
  }
}

export interface CourseSyncResult {
  downloaded: number;
  skipped: number;
  /** Files skipped because they exceed the course's size limit. */
  filtered: number;
  failed: number;
  cancelled: boolean;
}

type SyncJob =
  | {
      kind: "markdown-text";
      liveKey: string;
      manifestKey: string;
      recordKind: "file" | "quiz";
      itemId: number;
      contentId?: number;
      moduleId?: number;
      subfolder: string;
      fileName: string;
      label: string;
      loadMarkdown: () => Promise<string>;
    }
  | {
      kind: "canvas-file";
      liveKey: string;
      manifestKey: string;
      itemId: number;
      moduleId?: number;
      subfolder: string;
      label: string;
      prefixIndex?: number;
      prefixOrder?: boolean;
      resolveFile: () => Promise<CanvasFile | null>;
      precheckTitle?: string;
    }
  | {
      kind: "external-file";
      liveKey: string;
      manifestKey: string;
      subfolder: string;
      fileName: string;
      fileUrl: string;
      label: string;
    };

export async function runCourseSync(params: {
  accountId?: string | null;
  course: CanvasCourse;
  config: CourseSyncConfig;
  silentIfNothingNew?: boolean;
}): Promise<CourseSyncResult> {
  const { accountId, course, config } = params;
  const cid = course.id;
  const rootDir = config.folderPath;
  if (!rootDir) {
    return { downloaded: 0, skipped: 0, filtered: 0, failed: 0, cancelled: false };
  }

  const maxBytes =
    config.maxFileSizeMb != null ? config.maxFileSizeMb * 1024 * 1024 : null;
  // Unknown size (null) is allowed through; Rust enforces the cap while streaming
  const exceedsLimit = (size?: number | null) =>
    maxBytes != null && typeof size === "number" && size > maxBytes;

  const store = useAppStore.getState();
  cancelFlags.set(cid, false);
  const stoppedAll = watchStopAll();
  const isCancelled = () => Boolean(cancelFlags.get(cid)) || stoppedAll();
  store.setActiveSyncCourse(cid, {
    status: "Scanning enabled course sections…",
    done: 0,
    total: 0,
  });

  const jobs: SyncJob[] = [];
  let preFiltered = 0;

  try {
    // 1. Home Page
    if (config.parts.home.enabled) {
      let homeTitle = "Front Page";
      let homeHtml = "";
      if (course.default_view === "wiki") {
        const fp = await canvasApi.getFrontPage(cid).catch(() => null);
        if (fp?.body) {
          homeTitle = fp.title || "Front Page";
          homeHtml = fp.body;
        }
      }
      if (!homeHtml && course.syllabus_body) {
        homeTitle = "Syllabus";
        homeHtml = course.syllabus_body;
      }
      if (homeHtml) {
        const md = `# ${homeTitle}\n\n${htmlToReadableMarkdown(homeHtml)}\n`;
        jobs.push({
          kind: "markdown-text",
          liveKey: `${cid}:home:page`,
          manifestKey: "home:page",
          recordKind: "file",
          itemId: cid,
          subfolder: "Home",
          fileName: sanitizeMdName(homeTitle, "Home"),
          label: `Home: ${homeTitle}`,
          loadMarkdown: async () => md,
        });

        if (config.parts.home.includeLinkedFiles) {
          const linkedIds = extractLinkedFileIdsFromHtml(homeHtml);
          for (const fid of linkedIds) {
            jobs.push({
              kind: "canvas-file",
              liveKey: `${cid}:course-file:${fid}`,
              manifestKey: `course-file:${fid}`,
              itemId: fid,
              subfolder: "Home",
              label: `Home file #${fid}`,
              resolveFile: async () => {
                try {
                  return await canvasApi.getCourseFile(cid, fid);
                } catch {
                  return await canvasApi.getFile(fid).catch(() => null);
                }
              },
            });
          }
        }
      }
    }

    // 2. Modules
    if (config.parts.modules.enabled) {
      const modules = await canvasApi.getModules(cid).catch(() => []);

      modules.forEach((m, modIdx) => {
        if (m.state === "locked") return;
        const modFolder = `Modules/${formatOrderedName(
          modIdx,
          m.name,
          config.prefixOrder
        )}`;
        let itemOrder = 0;

        for (const item of m.items ?? []) {
          if (item.type === "File") {
            const idx = itemOrder++;
            jobs.push({
              kind: "canvas-file",
              liveKey: `${cid}:module-file:${item.id}`,
              manifestKey: `module-file:${item.id}`,
              itemId: item.id,
              moduleId: m.id,
              subfolder: modFolder,
              label: item.title,
              prefixIndex: idx,
              prefixOrder: config.prefixOrder,
              precheckTitle: item.title,
              resolveFile: () => resolveModuleFile(cid, item),
            });
          } else if (
            item.type === "Quiz" &&
            item.content_id != null &&
            config.parts.modules.includeQuizzes
          ) {
            const idx = itemOrder++;
            const qid = item.content_id;
            jobs.push({
              kind: "markdown-text",
              liveKey: `${cid}:module-quiz:${item.id}`,
              manifestKey: `module-quiz:${item.id}`,
              recordKind: "quiz",
              itemId: item.id,
              contentId: qid,
              moduleId: m.id,
              subfolder: modFolder,
              fileName: formatOrderedName(
                idx,
                sanitizeMdName(item.title, `Quiz_${qid}`),
                config.prefixOrder
              ),
              label: item.title,
              loadMarkdown: async () => {
                const res = await exportQuizToMarkdown(
                  cid,
                  qid,
                  course.name || course.course_code,
                  config.parts.quizzes.mode
                );
                return res.markdown;
              },
            });
          } else if (
            item.type === "Page" &&
            item.page_url &&
            config.parts.modules.includePages
          ) {
            const idx = itemOrder++;
            const slug = item.page_url;
            jobs.push({
              kind: "markdown-text",
              liveKey: `${cid}:module-page:${item.id}`,
              manifestKey: `module-page:${item.id}`,
              recordKind: "file",
              itemId: item.id,
              moduleId: m.id,
              subfolder: modFolder,
              fileName: formatOrderedName(
                idx,
                sanitizeMdName(item.title, slug),
                config.prefixOrder
              ),
              label: item.title,
              loadMarkdown: async () => {
                const p = await canvasApi.getPage(cid, slug);
                return `# ${p.title}\n\n${htmlToReadableMarkdown(p.body)}\n`;
              },
            });
          }
        }
      });
    }

    // 3. Course Files
    if (config.parts.files.enabled) {
      const [folders, files] = await Promise.all([
        canvasApi.getFolders(cid).catch(() => []),
        canvasApi.getCourseFiles(cid).catch(() => []),
      ]);
      const folderMap = new Map(folders.map((f) => [f.id, f.name]));

      for (const f of files) {
        if (exceedsLimit(f.size)) {
          preFiltered++;
          continue;
        }
        const sub = (f.folder_id && folderMap.get(f.folder_id)) || "Root";
        jobs.push({
          kind: "canvas-file",
          liveKey: `${cid}:course-file:${f.id}`,
          manifestKey: `course-file:${f.id}`,
          itemId: f.id,
          subfolder: `Files/${sub}`,
          label: f.display_name,
          resolveFile: async () => f,
        });
      }
    }

    // 4. Quizzes
    if (config.parts.quizzes.enabled) {
      const quizzes: CanvasQuiz[] = await canvasApi
        .getQuizzes(cid)
        .catch(() => []);
      for (const q of quizzes) {
        const suffix =
          config.parts.quizzes.mode === "practice" ? " (Practice)" : "";
        jobs.push({
          kind: "markdown-text",
          liveKey: `${cid}:quiz:${q.id}`,
          manifestKey: `quiz:${q.id}`,
          recordKind: "quiz",
          itemId: q.id,
          contentId: q.id,
          subfolder: "Quizzes",
          fileName: sanitizeMdName(`${q.title}${suffix}`, `Quiz_${q.id}`),
          label: q.title,
          loadMarkdown: async () => {
            const res = await exportQuizToMarkdown(
              cid,
              q.id,
              course.name || course.course_code,
              config.parts.quizzes.mode
            );
            return res.markdown;
          },
        });
      }
    }

    // 5. Pages & Syllabus
    if (config.parts.pages.enabled) {
      const pages = await canvasApi.getPages(cid).catch(() => []);
      for (const p of pages) {
        jobs.push({
          kind: "markdown-text",
          liveKey: `${cid}:page:${p.url}`,
          manifestKey: `page:${p.url}`,
          recordKind: "file",
          itemId: p.page_id ?? 0,
          subfolder: "Pages",
          fileName: sanitizeMdName(p.title, p.url),
          label: p.title,
          loadMarkdown: async () => {
            const full = await canvasApi.getPage(cid, p.url);
            return `# ${full.title}\n\n${htmlToReadableMarkdown(full.body)}\n`;
          },
        });
      }
      if (config.parts.pages.includeSyllabus && course.syllabus_body) {
        jobs.push({
          kind: "markdown-text",
          liveKey: `${cid}:page:syllabus`,
          manifestKey: "page:syllabus",
          recordKind: "file",
          itemId: cid,
          subfolder: "Pages",
          fileName: "Syllabus.md",
          label: "Syllabus",
          loadMarkdown: async () =>
            `# Syllabus — ${course.name}\n\n${htmlToReadableMarkdown(
              course.syllabus_body
            )}\n`,
        });
      }
    }

    // 6. External Course Website files
    if (config.parts.website?.enabled) {
      const webCfg = loadCourseWebsiteConfig(accountId, cid);
      if (webCfg?.enabled && webCfg.url) {
        const page = await externalSiteApi.fetchPage(webCfg.url).catch(() => null);
        if (page && !page.auth_required && page.is_html && page.html) {
          const parsed = parseCourseWebsiteHtml(
            page.html,
            page.final_url || webCfg.url
          );
          for (const f of parsed.allFiles) {
            jobs.push({
              kind: "external-file",
              liveKey: `${cid}:website-file:${f.url}`,
              manifestKey: `website-file:${f.url}`,
              subfolder: `Website/${f.sectionTitle}`,
              fileName: f.fileName,
              fileUrl: f.url,
              label: f.title,
            });
          }
        }
      }
    }

    // Publish all jobs as "queued" immediately for OneDrive-style row badges
    const initialQueue: Record<string, LiveSyncItemState> = {};
    for (const job of jobs) {
      initialQueue[job.liveKey] = "queued";
    }
    useAppStore.getState().setLiveSyncStates(initialQueue);

    let downloaded = 0;
    let skipped = 0;
    let filtered = preFiltered;
    let failed = 0;
    let cancelled = false;
    let processed = 0;

    for (let i = 0; i < jobs.length; i++) {
      processed = i;
      if (isCancelled()) {
        cancelled = true;
        break;
      }
      const job = jobs[i];
      useAppStore.getState().patchLiveSyncState(job.liveKey, "downloading");
      useAppStore.getState().setActiveSyncCourse(cid, {
        status: `Syncing ${i + 1} / ${jobs.length}: ${job.label}…`,
        done: i,
        total: jobs.length,
      });

      const pid = `sync-${cid}-${i}-${Date.now()}`;
      activeSyncPids.set(cid, pid);

      try {
        if (job.kind === "markdown-text") {
          const md = await job.loadMarkdown();
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          useAppStore.getState().upsertTransfer({
            id: pid,
            kind: "download",
            name: job.fileName,
            bytes: md.length,
            total: md.length,
            status: "active",
          });
          const res = await canvasApi.writeTextToSubfolder({
            rootDir,
            subfolder: job.subfolder,
            fileName: job.fileName,
            content: md,
            skipExisting: true,
          });
          if (res.path) {
            const rec: SyncedItemRecord = {
              key: job.manifestKey,
              kind: job.recordKind,
              itemId: job.itemId,
              contentId: job.contentId,
              moduleId: job.moduleId,
              path: res.path,
              syncedAt: new Date().toISOString(),
            };
            upsertCourseSyncedItems(accountId, cid, [rec]);
            useAppStore.getState().bumpSyncManifestVersion();
          }
          if (res.status === "skipped") {
            skipped++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "skipped", destPath: res.path });
          } else {
            downloaded++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "done", destPath: res.path });
          }
          useAppStore.getState().patchLiveSyncState(job.liveKey, null);
        } else if (job.kind === "external-file") {
          useAppStore.getState().upsertTransfer({
            id: pid,
            kind: "download",
            name: job.fileName,
            bytes: 0,
            total: null,
            status: "active",
          });
          const res = await externalSiteApi.downloadToSubfolder(
            job.fileUrl,
            rootDir,
            job.subfolder,
            job.fileName,
            pid,
            true,
            maxBytes
          );
          if (res.status === "too_large") {
            filtered++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "skipped" });
            useAppStore.getState().patchLiveSyncState(job.liveKey, null);
            continue;
          }
          if (res.path) {
            const rec: SyncedItemRecord = {
              key: job.manifestKey,
              kind: "file",
              itemId: 0,
              path: res.path,
              syncedAt: new Date().toISOString(),
            };
            upsertCourseSyncedItems(accountId, cid, [rec]);
            useAppStore.getState().bumpSyncManifestVersion();
          }
          if (res.status === "skipped") {
            skipped++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "skipped", destPath: res.path });
          } else {
            downloaded++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "done", destPath: res.path });
          }
          useAppStore.getState().patchLiveSyncState(job.liveKey, null);
        } else {
          const file = await job.resolveFile();
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          if (!file) {
            failed++;
            useAppStore.getState().patchLiveSyncState(job.liveKey, "error");
            continue;
          }
          const rawName = file.display_name || file.filename || job.label;
          if (exceedsLimit(file.size)) {
            filtered++;
            useAppStore.getState().patchLiveSyncState(job.liveKey, null);
            continue;
          }

          const fileName =
            job.prefixIndex != null
              ? formatOrderedName(
                  job.prefixIndex,
                  rawName,
                  Boolean(job.prefixOrder)
                )
              : rawName;

          useAppStore.getState().upsertTransfer({
            id: pid,
            kind: "download",
            name: fileName,
            bytes: 0,
            total: file.size ?? null,
            status: "active",
          });
          const res = await canvasApi.downloadToSubfolder({
            fileUrl: file.url,
            rootDir,
            subfolder: job.subfolder,
            fileName,
            progressId: pid,
            skipExisting: true,
          });
          if (res.path) {
            const rec: SyncedItemRecord = {
              key: job.manifestKey,
              kind: "file",
              itemId: job.itemId,
              contentId: file.id,
              moduleId: job.moduleId,
              path: res.path,
              syncedAt: new Date().toISOString(),
              updatedAt: file.updated_at ?? null,
            };
            upsertCourseSyncedItems(accountId, cid, [rec]);
            useAppStore.getState().bumpSyncManifestVersion();
          }
          if (res.status === "skipped") {
            skipped++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "skipped", destPath: res.path });
          } else {
            downloaded++;
            useAppStore
              .getState()
              .upsertTransfer({ id: pid, status: "done", destPath: res.path });
          }
          useAppStore.getState().patchLiveSyncState(job.liveKey, null);
        }
      } catch (e) {
        if (isTransferStopped(e)) {
          useAppStore.getState().patchLiveSyncState(job.liveKey, null);
          if (isCancelled()) {
            cancelled = true;
            break;
          }
          continue; // only this file was stopped (downloads panel)
        }
        failed++;
        useAppStore.getState().patchLiveSyncState(job.liveKey, "error");
        useAppStore.getState().upsertTransfer({
          id: pid,
          kind: "download",
          name: job.label,
          bytes: 0,
          total: null,
          status: "error",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    activeSyncPids.delete(cid);
    if (!cancelled) processed = jobs.length;
    saveCourseSyncLastRun(accountId, cid, {
      finishedAt: new Date().toISOString(),
      downloaded,
      skipped,
      filtered,
      failed,
      processed,
      total: jobs.length,
      cancelled,
    });
    useAppStore.getState().clearLiveSyncStatesForCourse(cid);
    useAppStore.getState().setActiveSyncCourse(cid, null);
    useAppStore.getState().bumpSyncManifestVersion();
    return { downloaded, skipped, filtered, failed, cancelled };
  } catch (e) {
    saveCourseSyncLastRun(accountId, cid, {
      finishedAt: new Date().toISOString(),
      downloaded: 0,
      skipped: 0,
      filtered: preFiltered,
      failed: 1,
      processed: 0,
      total: jobs.length,
      cancelled: false,
      error: e instanceof Error ? e.message : String(e),
    });
    useAppStore.getState().clearLiveSyncStatesForCourse(cid);
    useAppStore.getState().setActiveSyncCourse(cid, null);
    useAppStore.getState().bumpSyncManifestVersion();
    return {
      downloaded: 0,
      skipped: 0,
      filtered: preFiltered,
      failed: 1,
      cancelled: false,
    };
  }
}
