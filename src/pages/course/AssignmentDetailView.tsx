import React, { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FilePen,
  FileUp,
  Globe,
  ListChecks,
  Loader2,
  Plus,
  Send,
  Type,
  X,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { submissionClosedReason } from "@/lib/submissionStatus";
import { formatDateTime, formatRemainingCountdown } from "@/lib/format";
import {
  loadAnnotatedPdfs,
  loadAssignmentChecklist,
  loadCustomReminders,
  recordRecentHistory,
  saveAssignmentChecklist,
  saveCustomReminders,
  type AssignmentChecklistData,
  type CustomReminder,
} from "@/lib/localData";
import { buildDraftKey, clearDraftIfRevisionMatches } from "@/lib/drafts";
import { sanitizeAndRewriteCanvasHtml } from "@/lib/htmlSanitizer";
import { clearCourseSectionPath } from "@/lib/workspaceMemory";
import { useDraft } from "@/hooks/useDraft";
import { usePendingWork } from "@/hooks/usePendingWork";
import { useAppStore } from "@/store/useAppStore";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { FileTypeIcon } from "@/components/common/FileTypeIcon";
import { PrivateValue } from "@/components/common/PrivateValue";
import { validateSubmissionUrl, validateUploadFile } from "@/lib/whatIfGrades";
import { isCompletedAssignment } from "@/pages/AllAssignmentsPage";
import type { CanvasFile, TransferProgress } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import {
  GradeRing,
  hasScoreStats,
  ScoreStatsPanel,
} from "@/components/common/GradeRing";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import {
  DetailPageSkeleton,
  ErrorBanner,
  InlineFeedback,
} from "@/components/common/StateViews";

export const AssignmentDetailView: React.FC = () => {
  const { courseId, assignmentId } = useParams<{ courseId: string; assignmentId: string }>();
  const cid = Number(courseId);
  const aid = Number(assignmentId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const privacy = useAppStore((s) => s.privacy);
  const blurGrades = privacy.enabled && privacy.blurGrades;
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);

  const [checklist, setChecklist] = useState<AssignmentChecklistData>(() =>
    loadAssignmentChecklist(accountId, cid, aid)
  );
  const [newTaskText, setNewTaskText] = useState("");
  const [resubmitExpanded, setResubmitExpanded] = useState(false);
  const [reminders, setReminders] = useState<CustomReminder[]>(() =>
    loadCustomReminders(accountId)
  );

  useEffect(() => {
    setChecklist(loadAssignmentChecklist(accountId, cid, aid));
    setReminders(loadCustomReminders(accountId));
    setResubmitExpanded(false);
  }, [accountId, cid, aid]);

  const updateChecklist = (next: AssignmentChecklistData) => {
    setChecklist(next);
    saveAssignmentChecklist(accountId, cid, aid, next);
  };

  const activeReminder = reminders.find(
    (r) => r.courseId === cid && r.assignmentId === aid && !r.fired
  );

  const setReminderOffset = (minutes: number, title: string, dueAt: string) => {
    const dueMs = new Date(dueAt).getTime();
    if (!Number.isFinite(dueMs)) return;
    const remindAt = new Date(dueMs - minutes * 60_000).toISOString();
    const filtered = reminders.filter(
      (r) => !(r.courseId === cid && r.assignmentId === aid)
    );
    const next: CustomReminder[] = [
      ...filtered,
      {
        id: `${cid}-${aid}-${Date.now()}`,
        courseId: cid,
        assignmentId: aid,
        title,
        dueAt,
        remindAt,
        offsetMinutes: minutes,
        fired: false,
      },
    ];
    setReminders(next);
    saveCustomReminders(accountId, next);
  };

  const clearReminder = () => {
    const next = reminders.filter(
      (r) => !(r.courseId === cid && r.assignmentId === aid)
    );
    setReminders(next);
    saveCustomReminders(accountId, next);
  };

  const [submitTab, setSubmitTab] = useState<"online_upload" | "online_text_entry" | "online_url">("online_upload");
  const textDraftKey =
    accountId && Number.isFinite(cid) && Number.isFinite(aid)
      ? buildDraftKey("asg-text", accountId, cid, aid)
      : null;
  const urlDraftKey =
    accountId && Number.isFinite(cid) && Number.isFinite(aid)
      ? buildDraftKey("asg-url", accountId, cid, aid)
      : null;
  const textDraft = useDraft(textDraftKey);
  const urlDraft = useDraft(urlDraftKey);
  const [pendingFiles, setPendingFiles] = useState<string[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const location = useLocation();
  const annotationsVersion = useAppStore((s) => s.annotationsVersion);
  // Annotated PDFs from this course, newest first, offered as one-click attachments
  const annotatedPdfs = React.useMemo(
    () => (Number.isFinite(cid) ? loadAnnotatedPdfs(accountId, cid) : []),
    // annotationsVersion re-reads the index after a save elsewhere in the app
    [accountId, cid, annotationsVersion]
  );

  // "Attach to assignment" in the PDF viewer navigates here with the file pre-attached
  useEffect(() => {
    const attach = (location.state as { attachFiles?: string[] } | null)?.attachFiles;
    if (!attach?.length) return;
    setPendingFiles((prev) => [...prev, ...attach.filter((p) => !prev.includes(p))]);
    setSubmitTab("online_upload");
    setResubmitExpanded(true);
    // Consume the state so Back/refresh doesn't attach it again
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);
  const [uploadProgress, setUploadProgress] = useState<TransferProgress | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentSuccess, setCommentSuccess] = useState<string | null>(null);

  useEffect(() => {
    const unlisten = listen<TransferProgress>("upload:progress", (ev) => {
      setUploadProgress(ev.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const assignmentQ = useQuery({
    queryKey: ["assignment", cid, aid],
    queryFn: () => canvasApi.getAssignment(cid, aid),
  });

  useEffect(() => {
    const a = assignmentQ.data;
    if (!a) return;
    recordRecentHistory(accountId, {
      id: `assignment:${cid}:${a.id}`,
      kind: "assignment",
      title: a.name,
      subtitle: "Assignment",
      courseId: cid,
      route: `/courses/${cid}/assignments/${a.id}`,
    });
  }, [accountId, assignmentQ.data, cid]);

  const submissionQ = useQuery({
    queryKey: ["submission", cid, aid],
    queryFn: () => canvasApi.getSubmission(cid, aid),
  });

  useEffect(() => {
    const types = assignmentQ.data?.submission_types ?? [];
    if (types.includes("online_upload")) setSubmitTab("online_upload");
    else if (types.includes("online_text_entry")) setSubmitTab("online_text_entry");
    else if (types.includes("online_url")) setSubmitTab("online_url");
  }, [assignmentQ.data]);

  const submitMutation = useMutation({
    retry: false,
    mutationFn: async (vars: {
      tab: "online_upload" | "online_text_entry" | "online_url";
      accountId?: string;
      textValue: string;
      textRevision: number;
      urlValue: string;
      urlRevision: number;
    }) => {
      setSubmitError(null);
      setSubmitSuccess(null);

      if (vars.tab === "online_upload") {
        if (pendingFiles.length === 0) {
          throw new Error("Select at least one file to upload.");
        }
        const allowed = assignmentQ.data?.allowed_extensions;
        const uploadedIds: number[] = [];
        for (let i = 0; i < pendingFiles.length; i++) {
          const fp = pendingFiles[i];
          const fname = fp.split(/[\\/]/).pop() ?? fp;
          const extErr = validateUploadFile(fname, allowed);
          if (extErr) throw new Error(extErr);
          const uploaded: CanvasFile = await canvasApi.uploadSubmissionFile(
            cid,
            aid,
            fp,
            `sub-${aid}-${i}`
          );
          uploadedIds.push(uploaded.id);
        }
        return canvasApi.submitAssignment(cid, aid, {
          submission_type: "online_upload",
          file_ids: uploadedIds,
        });
      }

      if (vars.tab === "online_text_entry") {
        const sanitized = sanitizeAndRewriteCanvasHtml(vars.textValue);
        if (!sanitized.trim() || sanitized === "<p></p>") {
          throw new Error("Please enter your submission text.");
        }
        return canvasApi.submitAssignment(cid, aid, {
          submission_type: "online_text_entry",
          body: sanitized,
        });
      }

      const urlErr = validateSubmissionUrl(vars.urlValue);
      if (urlErr) throw new Error(urlErr);
      return canvasApi.submitAssignment(cid, aid, {
        submission_type: "online_url",
        url: vars.urlValue.trim(),
      });
    },
    onSuccess: (_data, vars) => {
      if (vars.tab === "online_upload") {
        setPendingFiles([]);
      } else if (vars.tab === "online_text_entry") {
        const key = buildDraftKey("asg-text", vars.accountId, cid, aid);
        clearDraftIfRevisionMatches(key, vars.textRevision);
      } else {
        const key = buildDraftKey("asg-url", vars.accountId, cid, aid);
        clearDraftIfRevisionMatches(key, vars.urlRevision);
      }
      setUploadProgress(null);
      setConfirmSubmitOpen(false);
      const receiptTime = new Date().toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      setSubmitSuccess(`Submitted to Canvas at ${receiptTime}. Receipt recorded.`);
      queryClient.invalidateQueries({ queryKey: ["submission", cid, aid] });
      queryClient.invalidateQueries({ queryKey: ["assignment", cid, aid] });
      queryClient.invalidateQueries({ queryKey: ["assignments", cid] });
      queryClient.invalidateQueries({ queryKey: ["todo"] });
    },
    onError: (err) => {
      setUploadProgress(null);
      setConfirmSubmitOpen(false);
      setSubmitError(err instanceof Error ? err.message : String(err));
    },
  });

  usePendingWork({
    id: `assignment-files-${cid}-${aid}`,
    label: "Staged assignment submission files",
    isDirty: pendingFiles.length > 0 && !submitMutation.isPending,
    onDiscard: () => setPendingFiles([]),
  });

  const commentMutation = useMutation({
    retry: false,
    mutationFn: (text: string) => canvasApi.postSubmissionComment(cid, aid, text),
    onSuccess: () => {
      setCommentText("");
      setCommentError(null);
      setCommentSuccess("Comment posted.");
      queryClient.invalidateQueries({ queryKey: ["submission", cid, aid] });
    },
    onError: (err) => {
      setCommentSuccess(null);
      setCommentError(err instanceof Error ? err.message : String(err));
    },
  });

  const loadedAssignment = assignmentQ.data;
  const loadedSub = submissionQ.data ?? loadedAssignment?.submission;
  const loadedCanUpload = Boolean(loadedAssignment?.submission_types?.includes("online_upload"));
  const loadedIsGraded = Boolean(
    loadedSub &&
      (loadedSub.workflow_state === "graded" ||
        (loadedSub.score !== null && loadedSub.score !== undefined))
  );
  const loadedShowComposerBody =
    !loadedIsGraded ||
    resubmitExpanded ||
    pendingFiles.length > 0 ||
    textDraft.hasDraft ||
    urlDraft.hasDraft;

  useEffect(() => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (
      !isTauri ||
      !loadedCanUpload ||
      !loadedShowComposerBody ||
      submitTab !== "online_upload"
    ) {
      setIsDragOver(false);
      return;
    }
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    try {
      const win = getCurrentWindow();
      if (typeof win.onDragDropEvent !== "function") return;
      win
        .onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDragOver(true);
          } else if (payload.type === "leave") {
            setIsDragOver(false);
          } else if (payload.type === "drop") {
            setIsDragOver(false);
            if (Array.isArray(payload.paths) && payload.paths.length > 0) {
              setSubmitError(null);
              setSubmitSuccess(null);
              setPendingFiles((prev) => [
                ...prev,
                ...payload.paths.filter((p) => !prev.includes(p)),
              ]);
            }
          }
        })
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // ignore if window drag-drop API is unavailable
    }
    return () => {
      cancelled = true;
      setIsDragOver(false);
      if (unlisten) unlisten();
    };
  }, [loadedCanUpload, loadedShowComposerBody, submitTab]);

  if (assignmentQ.isLoading) return <DetailPageSkeleton />;
  if (assignmentQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={assignmentQ.error} onRetry={() => assignmentQ.refetch()} />
      </div>
    );
  }

  const a = assignmentQ.data!;
  const sub = submissionQ.data ?? a.submission;
  const types = a.submission_types ?? [];
  const canUpload = types.includes("online_upload");
  const canText = types.includes("online_text_entry");
  const canUrl = types.includes("online_url");
  const isExternalTool = types.includes("external_tool");
  const closedReason = submissionClosedReason({ ...a, submission: sub });
  const lockNote =
    a.locked_for_user && a.lock_explanation
      ? new DOMParser().parseFromString(a.lock_explanation, "text/html").body.textContent
      : closedReason;
  const canSubmitNative = (canUpload || canText || canUrl) && !closedReason;

  const pickFiles = async () => {
    const selected = await openFileDialog({ multiple: true });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setPendingFiles((prev) => [...prev, ...paths]);
  };

  const launchExternal = async () => {
    try {
      const launch = await canvasApi.getSessionlessLaunch(
        cid,
        a.external_tool_tag_attributes?.url,
        aid
      );
      await authApi.openAuthenticatedWindow(launch.url || a.html_url, a.name);
    } catch {
      await authApi.openAuthenticatedWindow(a.html_url, a.name);
    }
  };

  const isGraded = loadedIsGraded;
  const showComposerBody = loadedShowComposerBody;

  const handleRequestSubmit = () => {
    setSubmitError(null);
    setSubmitSuccess(null);
    if (submitTab === "online_upload") {
      if (pendingFiles.length === 0) {
        setSubmitError("Select at least one file to upload.");
        return;
      }
      for (const fp of pendingFiles) {
        const fname = fp.split(/[\\/]/).pop() ?? fp;
        const extErr = validateUploadFile(fname, a.allowed_extensions);
        if (extErr) {
          setSubmitError(extErr);
          return;
        }
      }
    } else if (submitTab === "online_text_entry") {
      const sanitized = sanitizeAndRewriteCanvasHtml(textDraft.value);
      if (!sanitized.trim() || sanitized === "<p></p>") {
        setSubmitError("Please enter your submission text.");
        return;
      }
    } else {
      const urlErr = validateSubmissionUrl(urlDraft.value);
      if (urlErr) {
        setSubmitError(urlErr);
        return;
      }
    }
    setConfirmSubmitOpen(true);
  };

  const timeLeft = formatRemainingCountdown(a.due_at);
  const isPastDue = Boolean(a.due_at && Date.parse(a.due_at) < Date.now());
  const nextAttemptNumber = (sub?.attempt ?? 0) + 1;
  const textWordCount = textDraft.value
    .replace(/<[^>]+>/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  const instructionsSection = (
    <div className="border-t border-canvas-border pt-5">
      {a.description ? (
        <CanvasHtmlRenderer html={a.description} />
      ) : (
        <p className="text-sm italic text-canvas-muted">No assignment instructions provided.</p>
      )}
    </div>
  );

  const rubricSection =
    a.rubric && a.rubric.length > 0 ? (
      <div className="overflow-x-auto border-y border-canvas-border">
        <div className="border-b border-canvas-border bg-canvas-surface-alt px-5 py-3 text-sm font-bold">
          Rubric
        </div>
        <div className="divide-y divide-canvas-border">
          {a.rubric.map((crit) => {
            const graded = sub?.rubric_assessment?.[crit.id];
            return (
              <div key={crit.id} className="flex items-start justify-between gap-4 px-5 py-3.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{crit.description}</div>
                  {crit.long_description && (
                    <div className="mt-0.5 text-xs text-canvas-muted">{crit.long_description}</div>
                  )}
                  {graded?.comments && (
                    <div className="mt-1.5 rounded bg-canvas-surface-alt px-2.5 py-1.5 text-xs italic">
                      "{graded.comments}"
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right font-semibold tabular-nums">
                  {graded?.points !== undefined ? (
                    <PrivateValue hidden={blurGrades} placeholder="Hidden">
                      {`${graded.points} / ${crit.points}`}
                    </PrivateValue>
                  ) : (
                    `${crit.points} pts`
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    ) : null;

  const submissionDetailsSection = sub ? (
    <div className="border-t border-canvas-border pt-5">
      <h3 className="mb-3 text-sm font-bold">Your submission and comments</h3>
      {(sub.submitted_at || submitSuccess) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-3.5 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium border-[var(--accent)]/35 bg-[var(--accent-tint)] text-[var(--accent-text)]"
            >
              <CheckCircle2 size={11} />
              <span>{isGraded ? "Graded" : "Submitted"}</span>
            </span>
            {sub.late && (
              <span className="inline-flex items-center rounded-full border border-[var(--status-progress-border)] bg-[var(--status-progress-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-progress-text)]">
                Late
              </span>
            )}
            <span className="font-medium text-canvas-text tabular-nums">
              {sub.attempt ? `Attempt ${sub.attempt}` : "Recorded"}
            </span>
            {sub.submitted_at && (
              <span className="text-canvas-muted tabular-nums">
                · {formatDateTime(sub.submitted_at)}
              </span>
            )}
          </div>
          {a.html_url && (
            <button
              type="button"
              onClick={() => authApi.openAuthenticatedWindow(a.html_url, a.name)}
              className="linear-ghost-btn bordered h-[24px] px-2 text-[11.5px]"
            >
              <ExternalLink size={11} />
              <span>View on Canvas</span>
            </button>
          )}
        </div>
      )}
      {(sub.attachments ?? []).length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {sub.attachments!.map((att) => (
            <button
              key={att.id}
              type="button"
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  authApi.openAuthenticatedWindow(att.url, att.display_name).catch(() => {});
                } else {
                  setPreviewFile(att, sub.attachments ?? [att]);
                }
              }}
              title="Click to preview inline · Ctrl+Click to open externally"
              className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface-alt px-3 py-1 text-xs text-canvas-text transition-colors hover:border-canvas-primary hover:text-[var(--accent-text)]"
            >
              <FileTypeIcon file={att} size={13} />
              <span className="max-w-[240px] truncate">{att.display_name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        {(sub.submission_comments ?? []).map((c) => (
          <div
            key={c.id}
            className="rounded-lg border border-canvas-border bg-canvas-bg p-3 text-xs"
          >
            <div className="mb-1 flex justify-between font-semibold">
              <span>{c.author_name}</span>
              <span className="font-normal text-canvas-muted">{formatDateTime(c.created_at)}</span>
            </div>
            <p className="whitespace-pre-wrap text-canvas-text">{c.comment}</p>
          </div>
        ))}
      </div>

      {commentError && (
        <div className="mt-3">
          <InlineFeedback
            status="error"
            message={commentError}
            onDismiss={() => setCommentError(null)}
          />
        </div>
      )}
      {commentSuccess && (
        <div className="mt-3">
          <InlineFeedback
            status="success"
            message={commentSuccess}
            onDismiss={() => setCommentSuccess(null)}
          />
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!commentText.trim() || commentMutation.isPending) return;
          commentMutation.mutate(commentText.trim());
        }}
        className="mt-4 flex gap-2"
      >
        <input
          aria-label="Assignment comment"
          value={commentText}
          onChange={(e) => {
            setCommentSuccess(null);
            setCommentText(e.target.value);
          }}
          placeholder="Add a comment for your instructor…"
          className="linear-input flex-1"
        />
        <button
          type="submit"
          disabled={!commentText.trim() || commentMutation.isPending}
          className="linear-primary-btn h-auto px-3.5"
        >
          <Send size={13} /> {commentMutation.isPending ? "Posting…" : "Post"}
        </button>
      </form>
    </div>
  ) : null;

  const composerSection =
    canSubmitNative || isExternalTool ? (
      <div className="min-w-0 border-t border-canvas-border pt-5 wrap-anywhere">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isGraded ? (
            <button
              type="button"
              aria-expanded={showComposerBody}
              onClick={() => setResubmitExpanded((v) => !v)}
              className="linear-ghost-btn bordered"
            >
              {showComposerBody ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>{showComposerBody ? "Hide resubmission" : "Resubmit assignment"}</span>
            </button>
          ) : (
            <h3 className="text-base font-bold">
              {sub?.submitted_at ? "Submit a new attempt" : "Submit assignment"}
            </h3>
          )}
          {isExternalTool && (
            <button
              type="button"
              onClick={launchExternal}
              className="linear-primary-btn"
            >
              <ExternalLink size={13} /> Open External Tool
            </button>
          )}
        </div>

        {canSubmitNative && showComposerBody && (
          <div className="mt-4">
            <div className="mb-4 flex flex-wrap gap-1 border-b border-canvas-border pb-3">
              <div className="linear-seg">
                {canUpload && (
                  <button
                    type="button"
                    onClick={() => setSubmitTab("online_upload")}
                    className={`linear-seg-tab ${submitTab === "online_upload" ? "active" : ""}`}
                  >
                    <FileUp size={13} /> File upload
                  </button>
                )}
                {canText && (
                  <button
                    type="button"
                    onClick={() => setSubmitTab("online_text_entry")}
                    className={`linear-seg-tab ${submitTab === "online_text_entry" ? "active" : ""}`}
                  >
                    <Type size={13} /> Text entry
                  </button>
                )}
                {canUrl && (
                  <button
                    type="button"
                    onClick={() => setSubmitTab("online_url")}
                    className={`linear-seg-tab ${submitTab === "online_url" ? "active" : ""}`}
                  >
                    <Globe size={13} /> Website URL
                  </button>
                )}
              </div>
            </div>

            {submitTab === "online_upload" && (
              <div className="space-y-3">
                {annotatedPdfs.length > 0 && (
                  <div className="rounded-lg border border-canvas-border bg-[var(--bg-main)] p-2.5">
                    <div className="mb-1.5 text-[12.5px] font-semibold text-canvas-muted">
                      Your annotated PDFs
                    </div>
                    <ul className="space-y-0.5">
                      {annotatedPdfs.map((rec) => {
                        const attached = pendingFiles.includes(rec.path);
                        return (
                          <li key={rec.key} className="flex items-center gap-2 text-[12.5px]">
                            <FilePen size={13} className="shrink-0 text-[var(--accent-text)]" />
                            <span className="min-w-0 flex-1 truncate text-canvas-text" title={rec.path}>
                              {rec.file.display_name}
                            </span>
                            <span className="shrink-0 text-[11px] text-canvas-muted">
                              {formatDateTime(rec.savedAt)}
                            </span>
                            <button
                              type="button"
                              disabled={attached}
                              onClick={() => setPendingFiles((prev) => [...prev, rec.path])}
                              className="linear-ghost-btn bordered h-[24px] shrink-0 px-2 text-[11.5px] disabled:opacity-50"
                            >
                              {attached ? "Attached" : "Attach"}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                <button
                  type="button"
                  onClick={pickFiles}
                  className={`flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
                    isDragOver
                      ? "border-[var(--accent)] bg-[var(--bg-selected)]"
                      : "border-canvas-border bg-canvas-bg hover:border-canvas-primary"
                  }`}
                >
                  <FileUp size={24} className="mb-2 text-canvas-primary" />
                  <span className="text-sm font-semibold">
                    {isDragOver
                      ? "Release to attach"
                      : "Drop files here or click to choose"}
                  </span>
                  {a.allowed_extensions && a.allowed_extensions.length > 0 && (
                    <span className="mt-1 text-xs text-canvas-muted">
                      Allowed: {a.allowed_extensions.join(", ")}
                    </span>
                  )}
                </button>
                {pendingFiles.length > 0 && (
                  <ul className="space-y-1.5">
                    {pendingFiles.map((fp, i) => (
                      <li
                        key={i}
                        className="flex items-center justify-between rounded-lg border border-canvas-border bg-canvas-surface-alt px-3 py-2 text-xs"
                      >
                        <span className="truncate">{fp.split(/[\\/]/).pop()}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${fp.split(/[\\/]/).pop() ?? "file"}`}
                          onClick={() =>
                            setPendingFiles((prev) => prev.filter((_, idx) => idx !== i))
                          }
                          className="text-canvas-muted hover:text-[var(--status-urgent-text)]"
                        >
                          <X size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {uploadProgress && (
                  <div className="space-y-1 text-xs text-canvas-muted">
                    <div className="flex justify-between capitalize">
                      <span>{uploadProgress.stage}...</span>
                      {uploadProgress.total && (
                        <span>
                          {Math.round((uploadProgress.bytes / uploadProgress.total) * 100)}%
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-surface-alt">
                      <div
                        className="h-full bg-canvas-primary transition-all"
                        style={{
                          width: uploadProgress.total
                            ? `${Math.min(100, (uploadProgress.bytes / uploadProgress.total) * 100)}%`
                            : "40%",
                        }}
                      />
                    </div>
                  </div>
                )}
                <p className="text-[11.5px] text-canvas-muted">
                  Files you add stay here until you submit. You will be asked before leaving
                  this page or closing the app.
                </p>
              </div>
            )}

            {submitTab === "online_text_entry" && (
              <div className="space-y-2">
                {textDraft.hasDraft &&
                  sub?.submitted_at &&
                  textDraft.updatedAt &&
                  Date.parse(sub.submitted_at) > textDraft.updatedAt && (
                    <div
                      role="note"
                      className="rounded-md border border-[var(--status-progress-border,var(--status-progress))] bg-[var(--status-progress-bg,transparent)] px-3 py-2 text-[12px] text-[var(--status-progress-text,var(--status-progress))]"
                    >
                      A newer submission was recorded on Canvas ({formatDateTime(sub.submitted_at)}). Review your restored draft before resubmitting.
                    </div>
                  )}
                <RichTextEditor
                  value={sanitizeAndRewriteCanvasHtml(textDraft.value)}
                  onChange={(html) => {
                    setSubmitSuccess(null);
                    textDraft.setValue(html);
                  }}
                  placeholder="Enter your assignment response..."
                />
                {textDraft.hasDraft && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-canvas-muted">
                    <span>
                      {textDraft.storageFailed
                        ? "Draft in memory only (storage unavailable — leaving this window may lose it)"
                        : "Draft kept in this window (not yet submitted to Canvas)"}
                    </span>
                    <button
                      type="button"
                      onClick={() => textDraft.discard()}
                      className="font-medium text-canvas-secondary hover:underline"
                    >
                      Discard draft
                    </button>
                  </div>
                )}
              </div>
            )}

            {submitTab === "online_url" && (
              <div className="space-y-2">
                {urlDraft.hasDraft &&
                  sub?.submitted_at &&
                  urlDraft.updatedAt &&
                  Date.parse(sub.submitted_at) > urlDraft.updatedAt && (
                    <div
                      role="note"
                      className="rounded-md border border-[var(--status-progress-border,var(--status-progress))] bg-[var(--status-progress-bg,transparent)] px-3 py-2 text-[12px] text-[var(--status-progress-text,var(--status-progress))]"
                    >
                      A newer submission was recorded on Canvas ({formatDateTime(sub.submitted_at)}). Review your restored URL draft before resubmitting.
                    </div>
                  )}
                <input
                  aria-label="Submission website URL"
                  value={urlDraft.value}
                  onChange={(e) => {
                    setSubmitSuccess(null);
                    urlDraft.setValue(e.target.value);
                  }}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm outline-none focus:border-canvas-primary"
                />
                {urlDraft.hasDraft && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-canvas-muted">
                    <span>
                      {urlDraft.storageFailed
                        ? "Draft in memory only (storage unavailable)"
                        : "Draft kept in this window (not yet submitted to Canvas)"}
                    </span>
                    <button
                      type="button"
                      onClick={() => urlDraft.discard()}
                      className="font-medium text-canvas-secondary hover:underline"
                    >
                      Discard draft
                    </button>
                  </div>
                )}
              </div>
            )}

            {submitError && (
              <div className="mt-3">
                <InlineFeedback
                  status="error"
                  message={submitError}
                  onDismiss={() => setSubmitError(null)}
                />
              </div>
            )}
            {submitSuccess && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-2 text-[12.5px] text-[var(--status-success-text)]">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>{submitSuccess}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigate("/deadlines")}
                    className="text-[12px] font-medium underline underline-offset-2 hover:opacity-85"
                  >
                    Back to Deadlines
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss submission confirmation"
                    onClick={() => setSubmitSuccess(null)}
                    className="text-current hover:opacity-80"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={submitMutation.isPending}
                onClick={handleRequestSubmit}
                className="linear-primary-btn h-8 px-4"
              >
                {submitMutation.isPending && <Loader2 size={14} className="animate-spin" />}
                {submitMutation.isPending ? "Submitting…" : "Submit assignment"}
              </button>
            </div>
          </div>
        )}
      </div>
    ) : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            clearCourseSectionPath(cid, "assignments");
            navigate(`/courses/${cid}/assignments`);
          }}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-canvas-secondary hover:text-canvas-text"
        >
          <ArrowLeft size={14} /> Back to Assignments
        </button>
        {a.due_at && (!isPastDue || activeReminder) && (
          <div className="flex items-center gap-1">
            <Bell size={12} className="text-canvas-muted" />
            <select
              aria-label="Custom reminder before due date"
              value={activeReminder ? String(activeReminder.offsetMinutes) : ""}
              onChange={(e) => {
                if (!e.target.value) clearReminder();
                else setReminderOffset(Number(e.target.value), a.name, a.due_at!);
              }}
              className="linear-input py-0.5 text-[11.5px]"
            >
              <option value="">No reminder</option>
              <option value="60">Remind 1h before</option>
              <option value="120">Remind 2h before</option>
              <option value="360">Remind 6h before</option>
              <option value="1440">Remind 1d before</option>
            </select>
          </div>
        )}
      </div>

      {/* Header */}
      <div className="min-w-0 wrap-anywhere">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-[24px] font-semibold tracking-tight">{a.name}</h2>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-canvas-secondary">
              <span>
                {a.due_at ? (
                  <>
                    Due <strong className="font-semibold text-canvas-text">{formatDateTime(a.due_at)}</strong>
                  </>
                ) : (
                  "No due date"
                )}
              </span>
              {a.points_possible != null && <span>{a.points_possible} points</span>}
              <span>
                Hand in:{" "}
                {types
                  .map(
                    (t) =>
                      ({
                        online_upload: "File upload",
                        online_text_entry: "Text entry",
                        online_url: "Website URL",
                        media_recording: "Media recording",
                        external_tool: "External tool",
                        on_paper: "On paper",
                        none: "Nothing",
                      }[t] ?? t.replace(/_/g, " "))
                  )
                  .join(", ") || "Nothing"}
              </span>
              {a.allowed_extensions && a.allowed_extensions.length > 0 && (
                <span>Accepts {a.allowed_extensions.join(", ")}</span>
              )}
            </div>
          </div>

          {sub && sub.workflow_state === "submitted" && (sub.score === null || sub.score === undefined) && (
            <div className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--status-success-text)]">
              <CheckCircle2 size={15} />
              <span>Submitted</span>
            </div>
          )}
          {!isCompletedAssignment({ ...a, submission: sub }) &&
            (sub?.missing ? (
              <span className="rounded-md bg-[var(--status-urgent-bg)] px-2.5 py-1 text-[13px] font-semibold text-[var(--status-urgent-text)]">
                Missing
              </span>
            ) : (
              timeLeft && (
                <span
                  className={`text-[13.5px] font-semibold tabular-nums ${
                    Date.parse(a.due_at ?? "") - Date.now() < 3 * 86_400_000
                      ? "text-[var(--status-progress-text)]"
                      : "text-canvas-secondary"
                  }`}
                >
                  {timeLeft} left
                </span>
              )
            ))}
        </div>

        {closedReason && (canUpload || canText || canUrl || a.locked_for_user) && (
          <div className="mt-4 rounded-lg border border-[var(--status-progress-border)] bg-[var(--status-progress-bg)] p-3 text-xs text-[var(--status-progress-text)]">
            {lockNote}
          </div>
        )}

        {((sub && sub.score !== null && sub.score !== undefined) ||
          hasScoreStats(a.score_statistics)) && (
          <div className="mt-5 flex flex-col gap-5 border-t border-canvas-border pt-5 sm:flex-row sm:items-center">
            {sub && sub.score !== null && sub.score !== undefined && (
              <div className="flex shrink-0 items-center gap-4">
                <PrivateValue
                  hidden={blurGrades}
                  placeholder="Hidden grade"
                  allowReveal
                  revealLabel="Reveal assignment score temporarily"
                >
                  <div className="flex items-center gap-4">
                    <GradeRing
                      percentage={
                        a.points_possible != null && a.points_possible > 0
                          ? (sub.score / a.points_possible) * 100
                          : null
                      }
                      size={116}
                      strokeWidth={7}
                      label={
                        Number.isInteger(sub.score)
                          ? String(sub.score)
                          : sub.score.toFixed(1)
                      }
                      sublabel={
                        a.points_possible != null
                          ? `/ ${
                              Number.isInteger(a.points_possible)
                                ? a.points_possible
                                : a.points_possible.toFixed(1)
                            }`
                          : "pts"
                      }
                    />
                    {!hasScoreStats(a.score_statistics) && (
                      <div>
                        <div className="flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)]">
                          <CheckCircle2 size={14} />
                          <span>
                            {sub.workflow_state === "graded" ? "Graded" : "Submitted"}
                          </span>
                        </div>
                        {a.points_possible != null && a.points_possible > 0 && (
                          <div className="mt-0.5 text-xs text-canvas-muted tabular-nums">
                            {((sub.score / a.points_possible) * 100).toFixed(1)}%
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </PrivateValue>
              </div>
            )}

            {hasScoreStats(a.score_statistics) && a.score_statistics && (
              <div className="min-w-0 flex-1">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-canvas-muted">
                    Class score statistics
                  </span>
                  {sub && sub.workflow_state === "graded" && (
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent-text)]">
                      <CheckCircle2 size={12} />
                      Graded
                    </span>
                  )}
                </div>
                <ScoreStatsPanel
                  stats={a.score_statistics}
                  pointsPossible={a.points_possible}
                  yourScore={blurGrades ? null : sub?.score}
                  frameless
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lifecycle-driven section ordering:
          Graded: Rubric & TA Feedback first, then Instructions, Checklist, and collapsed Resubmit.
          Ungraded: Instructions & Submission Composer first, then Rubric, Checklist, and prior attempts. */}
      {isGraded ? (
        <>
          {rubricSection}
          {submissionDetailsSection}
          {instructionsSection}
        </>
      ) : (
        <>
          {instructionsSection}
          {composerSection}
          {rubricSection}
        </>
      )}

      {/* Personal Checklist & Study Notes */}
      <div className="border-t border-canvas-border pt-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-canvas-text">
            <ListChecks size={14} className="text-[var(--accent-text)]" />
            <span>Personal checklist &amp; notes</span>
          </h3>
          {checklist.tasks.length > 0 && (
            <span className="text-[12px] text-canvas-muted tabular-nums">
              {checklist.tasks.filter((t) => t.done).length} / {checklist.tasks.length} done
            </span>
          )}
        </div>

        {checklist.tasks.length > 0 && (
          <div className="mb-3 divide-y divide-canvas-border rounded-md border border-canvas-border">
            {checklist.tasks.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-2.5 px-3 py-2 text-[13px]"
              >
                <input
                  type="checkbox"
                  checked={t.done}
                  onChange={(e) =>
                    updateChecklist({
                      ...checklist,
                      tasks: checklist.tasks.map((x) =>
                        x.id === t.id ? { ...x, done: e.target.checked } : x
                      ),
                    })
                  }
                />
                <span
                  className={`min-w-0 flex-1 ${
                    t.done ? "text-canvas-muted line-through" : "text-canvas-text"
                  }`}
                >
                  {t.text}
                </span>
                <button
                  type="button"
                  aria-label="Remove sub-task"
                  onClick={() =>
                    updateChecklist({
                      ...checklist,
                      tasks: checklist.tasks.filter((x) => x.id !== t.id),
                    })
                  }
                  className="linear-icon-btn h-6 w-6 hover:text-[var(--status-urgent-text)]"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = newTaskText.trim();
            if (!trimmed) return;
            updateChecklist({
              ...checklist,
              tasks: [
                ...checklist.tasks,
                { id: `t-${Date.now()}`, text: trimmed, done: false },
              ],
            });
            setNewTaskText("");
          }}
          className="mb-3 flex gap-2"
        >
          <input
            value={newTaskText}
            onChange={(e) => setNewTaskText(e.target.value)}
            placeholder="Add a personal sub-task (e.g., Check rubric, Run tests)…"
            className="linear-input flex-1 text-[12.5px]"
          />
          <button type="submit" className="linear-ghost-btn bordered h-auto px-3 text-[12px]">
            <Plus size={12} /> Add
          </button>
        </form>

        <textarea
          value={checklist.notes}
          onChange={(e) => updateChecklist({ ...checklist, notes: e.target.value })}
          rows={2}
          placeholder="Private study notes for this assignment (saved locally)…"
          className="linear-input w-full text-[12.5px]"
        />
      </div>

      {isGraded ? composerSection : submissionDetailsSection}

      <ConfirmDialog
        open={confirmSubmitOpen}
        onCancel={() => {
          if (!submitMutation.isPending) setConfirmSubmitOpen(false);
        }}
        onConfirm={() => {
          submitMutation.mutate({
            tab: submitTab,
            accountId,
            textValue: textDraft.value,
            textRevision: textDraft.revision,
            urlValue: urlDraft.value,
            urlRevision: urlDraft.revision,
          });
        }}
        title={sub?.submitted_at ? "Submit new attempt?" : "Submit assignment?"}
        confirmLabel="Confirm & submit"
        cancelLabel="Cancel"
        pending={submitMutation.isPending}
        error={submitError}
        description={
          <div className="space-y-2.5 text-[12.5px]">
            <div className="rounded-md border border-canvas-border bg-[var(--bg-surface-alt)] px-3 py-2 text-canvas-text">
              <div className="font-semibold">{a.name}</div>
              <div className="mt-0.5 text-[12px] text-canvas-secondary">
                Attempt {nextAttemptNumber} ·{" "}
                {submitTab === "online_upload"
                  ? "File upload"
                  : submitTab === "online_text_entry"
                    ? "Text entry"
                    : "Website URL"}
              </div>
              {submitTab === "online_upload" && (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12px] text-canvas-secondary">
                  {pendingFiles.map((fp, idx) => (
                    <li key={idx} className="break-all">
                      {fp.split(/[\\/]/).pop() ?? fp}
                    </li>
                  ))}
                </ul>
              )}
              {submitTab === "online_text_entry" && (
                <div className="mt-1.5 text-[12px] text-canvas-secondary tabular-nums">
                  {textWordCount} {textWordCount === 1 ? "word" : "words"} ready to submit
                </div>
              )}
              {submitTab === "online_url" && (
                <div className="mt-1.5 break-all font-mono text-[11.5px] text-canvas-secondary">
                  {urlDraft.value.trim()}
                </div>
              )}
            </div>
            {isPastDue && (
              <div
                role="note"
                className="rounded-md border border-[var(--status-progress-border)] bg-[var(--status-progress-bg)] px-3 py-2 text-[12px] text-[var(--status-progress-text)]"
              >
                Past due date — Canvas will mark this attempt as Late.
              </div>
            )}
          </div>
        }
      />
    </div>
  );
};
