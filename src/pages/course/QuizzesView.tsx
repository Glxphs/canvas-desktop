import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  BookOpen,
  CheckSquare,
  Clock,
  Download,
  HelpCircle,
  Loader2,
  Lock,
  Search,
  Square,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { inspectQuizPreStartRestrictions } from "@/lib/quizAttempt";
import {
  loadCourseSyncConfig,
  loadCourseSyncManifest,
  type SyncedItemRecord,
} from "@/lib/localData";
import {
  exportQuizToMarkdown,
  formatCombinedQuizStudyGuide,
  type QuizExportMode,
} from "@/lib/quizExport";
import { useAppStore, watchStopAll } from "@/store/useAppStore";
import { LabelPill } from "@/components/common/LinearGlyphs";
import {
  SyncStatusBadge,
  type OneDriveSyncStatus,
} from "@/components/common/SyncStatusBadge";
import { EmptyState, ErrorBanner, ListSkeleton } from "@/components/common/StateViews";
import type { CanvasCourse, CanvasQuiz } from "@/types/canvas";

export const QuizzesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course?: CanvasCourse }>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const liveSyncStates = useAppStore((s) => s.liveSyncStates);
  const syncManifestVersion = useAppStore((s) => s.syncManifestVersion);

  const [search, setSearch] = useState("");
  const [quizFilter, setQuizFilter] = useState<"all" | "open" | "locked">("all");
  const [exportMode, setExportMode] = useState<QuizExportMode>("review");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  // Selection mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const lastClickedIdRef = useRef<number | null>(null);
  const cancelRef = useRef(false);

  const [manifest, setManifest] = useState<Record<string, SyncedItemRecord>>(() =>
    loadCourseSyncManifest(accountId, cid)
  );
  const [existsMap, setExistsMap] = useState<Record<string, boolean>>({});

  const quizzesQ = useQuery({
    queryKey: ["quizzes", cid],
    queryFn: () => canvasApi.getQuizzes(cid),
  });

  const hasSyncFolder = Boolean(loadCourseSyncConfig(accountId, cid).folderPath);

  useEffect(() => {
    setManifest(loadCourseSyncManifest(accountId, cid));
  }, [accountId, cid, syncManifestVersion]);

  useEffect(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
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
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectMode(false);
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectMode]);

  const recordByQuizId = useMemo(() => {
    const map = new Map<number, SyncedItemRecord>();
    for (const rec of Object.values(manifest)) {
      if (rec.kind !== "quiz") continue;
      if (rec.contentId != null) map.set(rec.contentId, rec);
      if (rec.key.startsWith("quiz:")) map.set(rec.itemId, rec);
    }
    return map;
  }, [manifest]);

  const getBadgeState = (
    quiz: CanvasQuiz
  ): { status: OneDriveSyncStatus; localPath?: string } => {
    const live = liveSyncStates[`${cid}:quiz:${quiz.id}`];
    if (live) return { status: live };
    const rec = recordByQuizId.get(quiz.id);
    if (!rec) return { status: "unsynced" };
    if (existsMap[rec.path] === false) {
      return { status: "missing", localPath: rec.path };
    }
    return { status: "synced", localPath: rec.path };
  };

  if (quizzesQ.isLoading) return <ListSkeleton rows={6} />;
  if (quizzesQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={quizzesQ.error} onRetry={() => quizzesQ.refetch()} />
      </div>
    );
  }

  const allQuizzes = quizzesQ.data ?? [];
  const q = search.trim().toLowerCase();
  const list = allQuizzes.filter((item) => {
    if (quizFilter === "open" && item.locked_for_user) return false;
    if (quizFilter === "locked" && !item.locked_for_user) return false;
    if (q && !item.title.toLowerCase().includes(q)) return false;
    return true;
  });

  const downloadSingleQuiz = async (quiz: CanvasQuiz) => {
    setDownloadingId(quiz.id);
    try {
      const { fileName, markdown } = await exportQuizToMarkdown(
        cid,
        quiz.id,
        course?.name || course?.course_code,
        exportMode
      );
      try {
        const dest = await saveDialog({
          defaultPath: fileName,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        if (dest) {
          await canvasApi.writeTextFile(dest, markdown);
          setBulkStatus(`Saved ${fileName}`);
          setTimeout(() => setBulkStatus(null), 4000);
        }
      } catch {
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadSelected = async (targetQuizzes: CanvasQuiz[]) => {
    if (targetQuizzes.length === 0) return;

    const picked = await openDialog({
      directory: true,
      multiple: false,
      title: `Choose folder for ${course?.course_code || "course"} quizzes`,
    });
    if (!picked || typeof picked !== "string") return;

    cancelRef.current = false;
    const stoppedAll = watchStopAll();
    const isCancelled = () => cancelRef.current || stoppedAll();
    setBulkBusy(true);
    let saved = 0;
    let failed = 0;
    let cancelled = false;

    for (let i = 0; i < targetQuizzes.length; i++) {
      if (isCancelled()) {
        cancelled = true;
        break;
      }
      const quiz = targetQuizzes[i];
      setBulkStatus(
        `Exporting ${i + 1} / ${targetQuizzes.length}: ${quiz.title}…`
      );
      const pid = `quiz-export-${cid}-${quiz.id}-${Date.now()}`;
      try {
        const { fileName, markdown } = await exportQuizToMarkdown(
          cid,
          quiz.id,
          course?.name || course?.course_code,
          exportMode
        );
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
          subfolder: "Quizzes",
          fileName,
          content: markdown,
          skipExisting: false,
        });
        saved++;
        upsertTransfer({ id: pid, status: "done", destPath: res.path });
      } catch (e) {
        failed++;
        upsertTransfer({
          id: pid,
          kind: "download",
          name: `${quiz.title}.md`,
          bytes: 0,
          total: null,
          status: "error",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    setBulkBusy(false);
    setBulkStatus(
      `${cancelled ? "Stopped" : "Downloaded"}: ${saved} ${saved === 1 ? "quiz" : "quizzes"}${
        failed ? `, ${failed} failed` : ""
      }`
    );
    setTimeout(() => setBulkStatus(null), 5000);
  };

  const runCombinedStudyGuide = async (targetQuizzes: CanvasQuiz[]) => {
    if (targetQuizzes.length === 0) return;
    cancelRef.current = false;
    setBulkBusy(true);
    const entries: Array<{
      quiz: CanvasQuiz;
      reviewSub: Awaited<ReturnType<typeof exportQuizToMarkdown>>["reviewSub"];
      questions: Awaited<ReturnType<typeof exportQuizToMarkdown>>["questions"];
    }> = [];

    for (let i = 0; i < targetQuizzes.length; i++) {
      if (cancelRef.current) break;
      const quiz = targetQuizzes[i];
      setBulkStatus(
        `Building study guide (${i + 1} / ${targetQuizzes.length}): ${quiz.title}…`
      );
      try {
        const res = await exportQuizToMarkdown(
          cid,
          quiz.id,
          course?.name || course?.course_code,
          exportMode
        );
        entries.push({
          quiz: res.quiz,
          reviewSub: res.reviewSub,
          questions: res.questions,
        });
      } catch {
        // skip failed quiz
      }
    }

    setBulkBusy(false);
    if (cancelRef.current || entries.length === 0) {
      setBulkStatus(cancelRef.current ? "Stopped." : "No quizzes exported.");
      setTimeout(() => setBulkStatus(null), 3000);
      return;
    }

    const courseLabel = course?.course_code || course?.name || `Course_${cid}`;
    const combinedMd = formatCombinedQuizStudyGuide({
      courseName: course?.name || courseLabel,
      mode: exportMode,
      entries,
    });
    const safeCourse = courseLabel.replace(/[<>:"/\\|?*]+/g, "_").trim();
    const fileName = `${safeCourse} - Quiz Study Guide${
      exportMode === "practice" ? " (Practice)" : ""
    }.md`;

    try {
      const dest = await saveDialog({
        defaultPath: fileName,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (dest) {
        await canvasApi.writeTextFile(dest, combinedMd);
        setBulkStatus(`Saved combined study guide (${entries.length} quizzes)`);
        setTimeout(() => setBulkStatus(null), 5000);
      } else {
        setBulkStatus(null);
      }
    } catch {
      const blob = new Blob([combinedMd], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setBulkStatus(`Downloaded study guide (${entries.length} quizzes)`);
      setTimeout(() => setBulkStatus(null), 5000);
    }
  };

  const toggleSelectQuiz = (quizId: number, shiftKey: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedIdRef.current != null) {
        const ordered = list.map((x) => x.id);
        const a = ordered.indexOf(lastClickedIdRef.current);
        const b = ordered.indexOf(quizId);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const shouldSelect = !prev.has(quizId);
          for (let i = start; i <= end; i++) {
            if (shouldSelect) next.add(ordered[i]);
            else next.delete(ordered[i]);
          }
          lastClickedIdRef.current = quizId;
          return next;
        }
      }
      if (next.has(quizId)) next.delete(quizId);
      else next.add(quizId);
      lastClickedIdRef.current = quizId;
      return next;
    });
  };

  const selectedQuizzes = list.filter((x) => selectedIds.has(x.id));

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
            <Search size={12} className="text-canvas-muted" />
            <input
              aria-label="Search quizzes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search quizzes…"
              className="w-40 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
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
          <div className="linear-seg" role="group" aria-label="Filter quizzes by status">
            {(
              [
                ["all", "All"],
                ["open", "Open"],
                ["locked", "Locked"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={quizFilter === id}
                onClick={() => setQuizFilter(id)}
                className={`linear-seg-tab h-[22px] text-[12px] ${
                  quizFilter === id ? "active" : ""
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {bulkStatus && (
            <span className="text-[12px] font-medium text-[var(--accent-text)]">
              {bulkStatus}
            </span>
          )}
          {bulkBusy && (
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
                setBulkStatus("Stopping…");
              }}
              className="inline-flex h-[22px] items-center gap-1 rounded border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-2 text-[11.5px] font-medium text-[var(--status-urgent-text)] hover:opacity-90"
            >
              <Square size={10} fill="currentColor" />
              <span>Stop</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {list.length > 0 && (
            <>
              <div className="inline-flex items-center gap-1.5">
                <span className="hidden text-[11.5px] text-canvas-muted xl:inline">Export:</span>
                <div
                  className="linear-seg"
                  role="group"
                  aria-label="Markdown export format"
                  title="Choose Markdown export format: Review includes answers, Practice hides answers"
                >
                  <button
                    type="button"
                    aria-pressed={exportMode === "review"}
                    onClick={() => setExportMode("review")}
                    className={`linear-seg-tab h-[22px] text-[11.5px] ${
                      exportMode === "review" ? "active" : ""
                    }`}
                  >
                    Review
                  </button>
                  <button
                    type="button"
                    aria-pressed={exportMode === "practice"}
                    onClick={() => setExportMode("practice")}
                    className={`linear-seg-tab h-[22px] text-[11.5px] ${
                      exportMode === "practice" ? "active" : ""
                    }`}
                  >
                    Practice
                  </button>
                </div>
              </div>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => runCombinedStudyGuide(list)}
                title="Combine all visible quizzes into one single Markdown study guide"
                className="linear-ghost-btn bordered h-[24px] px-2 text-[12px]"
              >
                <BookOpen size={12} />
                <span className="btn-label">Study guide</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => {
                    if (v) setSelectedIds(new Set());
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
            </>
          )}
          <span className="ml-1 tabular-nums">
            {list.length} {list.length === 1 ? "quiz" : "quizzes"}
          </span>
        </div>
      </div>

      {selectMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--accent-tint)] px-4 py-1.5 text-[12px]">
          <span className="font-medium text-[var(--accent-text)]">
            Selection mode{" "}
            <span className="font-normal text-canvas-muted">
              (Shift+Click for range)
            </span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(list.map((x) => x.id)))}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px]"
            >
              Select all
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setSelectedIds(new Set())}
              className="linear-ghost-btn bordered h-[22px] bg-[var(--bg-surface)] px-2 text-[11.5px] disabled:opacity-45"
            >
              Deselect all
            </button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-16">
        {list.length === 0 ? (
          allQuizzes.length > 0 && (search.trim() !== "" || quizFilter !== "all") ? (
            <EmptyState
              icon={<HelpCircle size={28} />}
              title="No matching quizzes"
              description="Try clearing your search or status filter to see all published quizzes."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setQuizFilter("all");
                  }}
                  className="linear-ghost-btn bordered"
                >
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={<HelpCircle size={28} />}
              title="No quizzes found"
              description="Published quizzes will appear here. New Quizzes can also be launched from Assignments."
            />
          )
        ) : (
          list.map((quiz) => {
            const isSelected = selectedIds.has(quiz.id);
            const badge = getBadgeState(quiz);
            return (
              <div
                key={quiz.id}
                className={`linear-row min-h-[48px] py-2 ${
                  isSelected ? "bg-[var(--bg-selected)]" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    if (selectMode) {
                      toggleSelectQuiz(quiz.id, e.shiftKey);
                      return;
                    }
                    navigate(`/courses/${cid}/quizzes/${quiz.id}`);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  {selectMode && (
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => {}}
                      tabIndex={-1}
                      className="pointer-events-none shrink-0 accent-[var(--accent)]"
                    />
                  )}
                  {quiz.locked_for_user ? (
                    <Lock size={14} className="shrink-0 text-canvas-muted" />
                  ) : (
                    <HelpCircle size={15} className="shrink-0 text-[var(--label-purple)]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-canvas-text">
                      {quiz.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[12px] text-canvas-muted">
                      {quiz.question_count != null && (
                        <span className="tabular-nums">
                          {quiz.question_count}{" "}
                          {quiz.question_count === 1 ? "question" : "questions"}
                        </span>
                      )}
                      {quiz.time_limit ? (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock size={11} /> {quiz.time_limit} min
                        </span>
                      ) : null}
                      {quiz.allowed_attempts != null && (
                        <span className="tabular-nums">
                          {quiz.allowed_attempts === -1
                            ? "Unlimited attempts"
                            : `${quiz.allowed_attempts} ${quiz.allowed_attempts === 1 ? "attempt" : "attempts"}`}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                <div className="r-right">
                  <SyncStatusBadge
                    status={badge.status}
                    localPath={badge.localPath}
                    showUnsynced={hasSyncFolder}
                  />
                  <div className="r-pills">
                    {quiz.locked_for_user && (
                      <LabelPill color="var(--text-3)" label="Locked" />
                    )}
                    {!quiz.locked_for_user &&
                      !inspectQuizPreStartRestrictions(quiz).canStartInApp && (
                        <LabelPill color="var(--label-amber)" label="Canvas only" />
                      )}
                  </div>
                  <span className="r-date w-[112px] shrink-0">
                    {formatDateShort(quiz.due_at)}
                  </span>
                  <span className="w-[66px] shrink-0 text-right text-[12px] font-medium text-canvas-secondary tabular-nums">
                    {quiz.points_possible != null ? `${quiz.points_possible} pts` : "—"}
                  </span>
                  {!selectMode && (
                    <button
                      type="button"
                      disabled={downloadingId === quiz.id || bulkBusy}
                      onClick={() => downloadSingleQuiz(quiz)}
                      title="Download quiz as Markdown (.md)"
                      aria-label={`Download ${quiz.title} as Markdown`}
                      className="linear-icon-btn h-7 w-7 shrink-0"
                    >
                      {downloadingId === quiz.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Download size={13} />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Sticky Bottom Download Action Bar */}
      {selectMode && selectedQuizzes.length > 0 && (
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 border-t border-canvas-border bg-[var(--bg-surface)] px-4 py-2.5 shadow-[0_-6px_20px_rgba(0,0,0,0.16)]">
          <span className="text-[12.5px] font-semibold text-canvas-text tabular-nums">
            {selectedQuizzes.length} selected
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => runCombinedStudyGuide(selectedQuizzes)}
              className="linear-ghost-btn bordered h-[28px] px-2.5 text-[12px]"
            >
              <BookOpen size={12} />
              <span>Study guide ({selectedQuizzes.length})</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleDownloadSelected(selectedQuizzes)}
              className="linear-primary-btn h-[28px] px-3 text-[12px]"
            >
              {bulkBusy ? (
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
                setSelectedIds(new Set());
              }}
              aria-label="Exit selection mode"
              className="linear-icon-btn h-7 w-7"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
