import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  EyeOff,
  Loader2,
  MinusCircle,
  Play,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { usePendingWork } from "@/hooks/usePendingWork";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { clearCourseSectionPath } from "@/lib/workspaceMemory";
import { formatDateTime } from "@/lib/format";
import {
  classifyQuizQuestion,
  evaluateQuizCompletionGuard,
  findResumableSubmission,
  formatCountdownClock,
  getActiveAttemptCanvasUrl,
  getRemainingSeconds,
  inspectQuizPreStartRestrictions,
  isQuestionAnswered,
} from "@/lib/quizAttempt";
import {
  areCorrectAnswersVisible,
  fetchQuizReviewData,
  formatQuizAsMarkdown,
  isResultsHiddenForSub,
  type QuizExportMode,
} from "@/lib/quizExport";
import type {
  CanvasCourse,
  QuizQuestion,
  QuizSubmission,
} from "@/types/canvas";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { PrivateValue } from "@/components/common/PrivateValue";
import { useAppStore } from "@/store/useAppStore";
import {
  DetailPageSkeleton,
  ErrorBanner,
  ListSkeleton,
} from "@/components/common/StateViews";

type QuizPhase =
  | "ready"
  | "starting"
  | "active"
  | "review"
  | "completing"
  | "confirmed"
  | "outcome_unknown";

export const QuizTakerView: React.FC = () => {
  const { courseId, quizId } = useParams<{ courseId: string; quizId: string }>();
  const cid = Number(courseId);
  const qid = Number(quizId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course?: CanvasCourse }>();
  const queryClient = useQueryClient();
  const privacy = useAppStore((s) => s.privacy);
  const blurGrades = privacy.enabled && privacy.blurGrades;

  const [phase, setPhase] = useState<QuizPhase>("ready");
  const [activeSub, setActiveSub] = useState<QuizSubmission | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [questionsLoaded, setQuestionsLoaded] = useState(false);
  const [questionsLoadError, setQuestionsLoadError] = useState<string | null>(null);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [answers, setAnswers] = useState<Record<number, unknown>>({});
  const [confirmStartOpen, setConfirmStartOpen] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [completedMsg, setCompletedMsg] = useState<string | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<number | null>(null);
  const [downloadingMd, setDownloadingMd] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const startInFlightRef = useRef(false);
  const submitInFlightRef = useRef(false);

  const draftKey = activeSub ? `canvas-desktop-quiz-draft:${cid}:${qid}:${activeSub.id}` : null;

  useEffect(() => {
    if (!draftKey || phase === "confirmed") return;
    try {
      if (Object.keys(answers).length > 0) {
        window.sessionStorage.setItem(draftKey, JSON.stringify(answers));
      }
    } catch {
      // ignore storage quota errors
    }
  }, [answers, draftKey, phase]);

  const clearQuizDraft = (subId?: number) => {
    const id = subId ?? activeSub?.id;
    if (!id) return;
    try {
      window.sessionStorage.removeItem(`canvas-desktop-quiz-draft:${cid}:${qid}:${id}`);
    } catch {
      // ignore
    }
  };

  const restoreQuizDraft = (subId: number): Record<number, unknown> => {
    try {
      const raw = window.sessionStorage.getItem(`canvas-desktop-quiz-draft:${cid}:${qid}:${subId}`);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<number, unknown>) : {};
    } catch {
      return {};
    }
  };

  usePendingWork({
    id: `quiz-attempt-${cid}-${qid}`,
    label: "In-progress quiz attempt with unsaved answers",
    isDirty: Boolean(activeSub && Object.keys(answers).length > 0 && phase !== "confirmed"),
  });

  const quizQ = useQuery({
    queryKey: ["quiz", cid, qid],
    queryFn: () => canvasApi.getQuiz(cid, qid),
  });

  const subsQ = useQuery({
    queryKey: ["quiz-subs", cid, qid],
    queryFn: () => canvasApi.getQuizSubmissions(cid, qid),
  });

  const quiz = quizQ.data;
  const pastSubs = useMemo(() => {
    const list = subsQ.data?.quiz_submissions ?? [];
    return [...list].sort((a, b) => (b.attempt ?? 0) - (a.attempt ?? 0));
  }, [subsQ.data]);

  const resumableSub = useMemo(() => findResumableSubmission(pastSubs), [pastSubs]);

  const completedSubs = useMemo(
    () =>
      pastSubs.filter(
        (s) => s.workflow_state !== "untaken" && s.workflow_state !== "preview"
      ),
    [pastSubs]
  );

  const reviewSub = useMemo(() => {
    if (selectedAttemptId != null) {
      return (
        completedSubs.find((s) => s.id === selectedAttemptId) ??
        completedSubs[0] ??
        null
      );
    }
    return completedSubs[0] ?? null;
  }, [completedSubs, selectedAttemptId]);

  const resultsHidden = quiz ? isResultsHiddenForSub(quiz, reviewSub) : false;
  const canLoadReview = Boolean(
    quiz &&
      !activeSub &&
      !resultsHidden &&
      (reviewSub != null || quiz.published !== false)
  );

  const reviewQ = useQuery({
    queryKey: [
      "quiz-review",
      cid,
      qid,
      reviewSub?.id ?? "none",
      reviewSub?.attempt ?? 0,
      quiz?.assignment_id ?? 0,
    ],
    enabled: canLoadReview,
    retry: false,
    queryFn: () => fetchQuizReviewData(cid, quiz!, reviewSub),
  });

  const mergedReviewQuestions = reviewQ.data ?? [];

  // Keep timed-attempt clock synchronized without auto-submitting on expiry
  useEffect(() => {
    if (!activeSub || !quiz?.time_limit) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    const syncNow = () => setNowMs(Date.now());
    document.addEventListener("visibilitychange", syncNow);
    window.addEventListener("online", syncNow);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", syncNow);
      window.removeEventListener("online", syncNow);
    };
  }, [activeSub, quiz?.time_limit]);

  const loadQuestionsForAttempt = async (sub: QuizSubmission) => {
    setLoadingQuestions(true);
    setQuestionsLoadError(null);
    try {
      const qRes = await canvasApi.getQuizSubmissionQuestions(sub.id);
      const qs = Array.isArray(qRes?.quiz_submission_questions)
        ? qRes.quiz_submission_questions
        : [];
      setQuestions(qs);
      setQuestionsLoaded(true);
      setPhase("active");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setQuestionsLoadError(msg);
      setQuestionsLoaded(false);
      setPhase("active");
    } finally {
      setLoadingQuestions(false);
    }
  };

  const startMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (startInFlightRef.current) {
        throw new Error("Attempt start already in progress.");
      }
      if (!quiz) throw new Error("This quiz hasn’t loaded yet.");
      const restrictions = inspectQuizPreStartRestrictions(quiz);
      if (!restrictions.canStartInApp) {
        throw new Error(restrictions.reasons.join(" "));
      }
      startInFlightRef.current = true;
      setError(null);
      setCompletedMsg(null);
      setPhase("starting");
      try {
        const res = await canvasApi.startQuizSubmission(
          cid,
          qid,
          accessCode.trim() || undefined
        );
        const sub = res.quiz_submissions[0];
        if (!sub) throw new Error("Canvas did not return a quiz submission.");
        // Retain attempt ID BEFORE loading questions so a fetch failure never triggers a second start
        setActiveSub(sub);
        setQuestions([]);
        setQuestionsLoaded(false);
        setQuestionsLoadError(null);
        setAnswers({});
        return sub;
      } finally {
        startInFlightRef.current = false;
      }
    },
    onSuccess: async (sub) => {
      await loadQuestionsForAttempt(sub);
    },
    onError: (err) => {
      setPhase(activeSub ? "active" : "ready");
      setError(err instanceof Error ? err.message : String(err));
    },
  });

  const handleResumeAttempt = async (sub: QuizSubmission) => {
    setError(null);
    setCompletedMsg(null);
    setActiveSub(sub);
    setQuestions([]);
    setQuestionsLoaded(false);
    setQuestionsLoadError(null);
    setAnswers(restoreQuizDraft(sub.id));
    await loadQuestionsForAttempt(sub);
  };

  const completionGuard = useMemo(() => {
    if (!quiz) {
      return {
        canSubmit: false,
        reasons: ["This quiz hasn’t loaded yet."],
        answeredCount: 0,
        blankCount: 0,
        informationalCount: 0,
        unsupportedQuestions: [] as QuizQuestion[],
        malformedQuestions: [] as QuizQuestion[],
        blankQuestions: [] as QuizQuestion[],
      };
    }
    return evaluateQuizCompletionGuard({
      quiz,
      activeSub,
      questions,
      answers,
      questionsLoaded,
      loadError: questionsLoadError,
    });
  }, [activeSub, answers, questions, questionsLoadError, questionsLoaded, quiz]);

  const submitMutation = useMutation({
    retry: false,
    mutationFn: async () => {
      if (submitInFlightRef.current) {
        throw new Error("Submission is already in progress.");
      }
      if (!quiz) throw new Error("This quiz hasn’t loaded yet.");
      const guard = evaluateQuizCompletionGuard({
        quiz,
        activeSub,
        questions,
        answers,
        questionsLoaded,
        loadError: questionsLoadError,
      });
      if (!guard.canSubmit) {
        throw new Error(guard.reasons.join(" "));
      }
      if (!activeSub || !activeSub.validation_token) {
        throw new Error("Quiz session missing validation token.");
      }
      submitInFlightRef.current = true;
      setError(null);
      setPhase("completing");
      try {
        const formatted = Object.entries(answers).map(([id, answer]) => ({
          id: Number(id),
          answer,
        }));
        if (formatted.length > 0) {
          await canvasApi.answerQuizQuestions(
            activeSub.id,
            activeSub.attempt,
            activeSub.validation_token,
            formatted
          );
        }
        await canvasApi.completeQuizSubmission(
          cid,
          qid,
          activeSub.id,
          activeSub.attempt,
          activeSub.validation_token
        );
      } finally {
        submitInFlightRef.current = false;
      }
    },
    onSuccess: () => {
      clearQuizDraft();
      setActiveSub(null);
      setQuestions([]);
      setQuestionsLoaded(false);
      setAnswers({});
      setPhase("confirmed");
      setCompletedMsg("Quiz submitted successfully!");
      queryClient.invalidateQueries({ queryKey: ["quiz-subs", cid, qid] });
      queryClient.invalidateQueries({ queryKey: ["quiz-review", cid, qid] });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      // Treat completion failures after network call as unknown outcome until refetched
      setPhase("outcome_unknown");
    },
  });

  const handleVerifySubmissionState = async () => {
    setError(null);
    const refetched = await subsQ.refetch();
    const list = refetched.data?.quiz_submissions ?? [];
    const matching = activeSub ? list.find((s) => s.id === activeSub.id) : undefined;
    if (matching && matching.workflow_state !== "untaken") {
      clearQuizDraft(matching.id);
      setActiveSub(null);
      setQuestions([]);
      setQuestionsLoaded(false);
      setAnswers({});
      setPhase("confirmed");
      setCompletedMsg("Confirmed: Canvas recorded your quiz submission.");
      queryClient.invalidateQueries({ queryKey: ["quiz-review", cid, qid] });
    } else {
      setPhase("active");
      setCompletedMsg(null);
      setError(
        "Your attempt is still open on Canvas. Review your answers before trying again or continue in Canvas."
      );
    }
  };

  if (quizQ.isLoading) return <DetailPageSkeleton />;
  if (quizQ.isError || !quiz) {
    return (
      <div className="p-6">
        <ErrorBanner error={quizQ.error} onRetry={() => quizQ.refetch()} />
      </div>
    );
  }

  const restrictions = inspectQuizPreStartRestrictions(quiz);
  const showCorrectAnswers = areCorrectAnswersVisible(quiz);
  const canTakeQuiz =
    !activeSub &&
    !quiz.locked_for_user &&
    !subsQ.isLoading &&
    (reviewSub == null || reviewSub.attempts_left !== 0);
  const activeAttemptUrl = getActiveAttemptCanvasUrl(quiz, activeSub);
  const remainingSec = activeSub ? getRemainingSeconds(quiz, activeSub, nowMs) : null;
  const answerableCount =
    completionGuard.answeredCount + completionGuard.blankCount;
  const timerMilestone: "5m" | "1m" | "expired" | null =
    remainingSec === null
      ? null
      : remainingSec <= 0
        ? "expired"
        : remainingSec <= 60
          ? "1m"
          : remainingSec <= 300
            ? "5m"
            : null;
  const timerAnnouncement =
    timerMilestone === "expired"
      ? "Quiz time limit reached"
      : timerMilestone === "1m"
        ? "1 minute remaining on quiz"
        : timerMilestone === "5m"
          ? "5 minutes remaining on quiz"
          : "";
  const timerBadgeCls =
    remainingSec === null
      ? ""
      : remainingSec <= 60
        ? "border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] text-[var(--status-urgent-text)]"
        : remainingSec <= 300
          ? "border border-[var(--status-progress-border)] bg-[var(--status-progress-bg)] text-[var(--status-progress-text)]"
          : "border border-canvas-border bg-[var(--bg-badge)] text-canvas-text";

  const handleDownloadMarkdown = async (mode: QuizExportMode) => {
    setDownloadingMd(true);
    setError(null);
    try {
      const reviewQuestions =
        mergedReviewQuestions.length > 0 || !canLoadReview
          ? mergedReviewQuestions
          : await fetchQuizReviewData(cid, quiz, reviewSub);
      const md = formatQuizAsMarkdown({
        quiz,
        courseName: course?.name || course?.course_code,
        reviewSub,
        questions: reviewQuestions,
        mode,
      });
      const baseName =
        quiz.title.replace(/[<>:"/\\|?*]+/g, "_").trim() || `Quiz_${quiz.id}`;
      const safeName = `${baseName}${mode === "practice" ? " (Practice)" : ""}.md`;
      try {
        const dest = await saveDialog({
          defaultPath: safeName,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
        if (dest) {
          await canvasApi.writeTextFile(dest, md);
          setCompletedMsg(`Saved quiz to ${dest}`);
        }
      } catch {
        const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = safeName;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingMd(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <button
        type="button"
        onClick={() => {
          clearCourseSectionPath(cid, "quizzes");
          navigate(`/courses/${cid}/quizzes`);
        }}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-canvas-muted hover:text-canvas-text"
      >
        <ArrowLeft size={14} /> Back to Quizzes
      </button>

      <div className="min-w-0 wrap-anywhere">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-canvas-text">{quiz.title}</h2>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-canvas-muted">
              <span>
                <strong>Due:</strong> {formatDateTime(quiz.due_at)}
              </span>
              <span>
                <strong>Points:</strong> {quiz.points_possible ?? "—"}
              </span>
              <span>
                <strong>Questions:</strong> {quiz.question_count}
              </span>
              <span>
                <strong>Time Limit:</strong>{" "}
                {quiz.time_limit ? `${quiz.time_limit} min` : "None"}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloadingMd}
              onClick={() => handleDownloadMarkdown("review")}
              className="linear-ghost-btn bordered"
              title="Download quiz with your answers & correct answers (.md)"
            >
              {downloadingMd ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Download size={13} />
              )}{" "}
              Save with answers
            </button>
            <button
              type="button"
              disabled={downloadingMd}
              onClick={() => handleDownloadMarkdown("practice")}
              className="linear-ghost-btn bordered"
              title="Download practice sheet (blank questions + collapsible answer key at bottom)"
            >
              <Download size={13} /> Save as practice
            </button>
            <button
              type="button"
              onClick={() =>
                authApi.openAuthenticatedWindow(
                  activeSub
                    ? activeAttemptUrl
                    : reviewSub?.result_url || reviewSub?.html_url || quiz.html_url,
                  quiz.title
                )
              }
              className="linear-ghost-btn bordered"
            >
              <ExternalLink size={13} />{" "}
              {activeSub ? "Continue in Canvas" : "Open in Canvas window"}
            </button>
          </div>
        </div>

        {quiz.description && (
          <div className="mt-4 border-t border-canvas-border pt-4">
            <CanvasHtmlRenderer html={quiz.description} />
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] px-3 py-2 text-xs text-[var(--status-urgent-text)]"
          >
            {error}
          </div>
        )}
        {completedMsg && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-[var(--status-success)]/40 bg-[var(--status-success)]/10 px-3 py-2 text-xs text-[var(--status-success-text,var(--status-success))]"
          >
            {completedMsg}
          </div>
        )}

        {/* Pre-start resume banner if an attempt is already in progress on Canvas */}
        {!activeSub && resumableSub && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--accent)]/35 bg-[var(--bg-selected)] px-4 py-3 text-xs">
            <div>
              <div className="font-semibold text-canvas-text">
                Attempt {resumableSub.attempt} is currently in progress
              </div>
              <p className="mt-0.5 text-canvas-secondary">
                Resume this existing attempt instead of starting a new one.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  authApi.openAuthenticatedWindow(
                    getActiveAttemptCanvasUrl(quiz, resumableSub),
                    quiz.title
                  )
                }
                className="linear-ghost-btn bordered"
              >
                <ExternalLink size={12} /> Continue in Canvas
              </button>
              <button
                type="button"
                disabled={loadingQuestions}
                onClick={() => handleResumeAttempt(resumableSub)}
                className="linear-primary-btn"
              >
                {loadingQuestions ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Play size={13} />
                )}
                Resume attempt
              </button>
            </div>
          </div>
        )}

        {/* Pre-start restriction guard */}
        {!activeSub && !resumableSub && !restrictions.canStartInApp && (
          <div
            role="note"
            className="mt-5 space-y-2 rounded-lg border border-[var(--status-progress)]/40 bg-[var(--status-progress)]/10 px-4 py-3 text-xs"
          >
            <div className="flex items-center gap-2 font-semibold text-canvas-text">
              <AlertTriangle size={14} className="shrink-0 text-[var(--status-progress-text,var(--status-progress))]" />
              <span>{quiz.locked_for_user ? "This quiz is locked" : "This quiz must be taken in Canvas"}</span>
            </div>
            <ul className="list-disc space-y-0.5 pl-5 text-canvas-secondary">
              {restrictions.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            {!quiz.locked_for_user && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => authApi.openAuthenticatedWindow(quiz.html_url, quiz.title)}
                  className="linear-primary-btn"
                >
                  <ExternalLink size={13} /> Open in Canvas
                </button>
              </div>
            )}
          </div>
        )}

        {canTakeQuiz && !resumableSub && restrictions.canStartInApp && (
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-canvas-border pt-4">
            {quiz.has_access_code !== false && (
              <input
                aria-label={quiz.has_access_code ? "Quiz access code" : "Quiz access code (if required)"}
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                placeholder={quiz.has_access_code ? "Access code" : "Access code (if required)"}
                className="linear-input py-1.5 text-xs"
              />
            )}
            <button
              type="button"
              disabled={startMutation.isPending || phase === "starting"}
              onClick={() => {
                const requiresStartConfirm =
                  (quiz.allowed_attempts != null && quiz.allowed_attempts > 0) ||
                  (quiz.time_limit != null &&
                    quiz.time_limit > 0 &&
                    quiz.quiz_type !== "practice_quiz");
                if (requiresStartConfirm) {
                  setConfirmStartOpen(true);
                } else {
                  startMutation.mutate();
                }
              }}
              className="linear-primary-btn h-8 px-4"
            >
              {startMutation.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              {completedSubs.length > 0 ? "Take quiz again" : "Take quiz"}
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmStartOpen}
        onCancel={() => setConfirmStartOpen(false)}
        onConfirm={() => {
          setConfirmStartOpen(false);
          startMutation.mutate();
        }}
        title={`Start "${quiz.title}"?`}
        description={
          <div className="space-y-1.5">
            <p>Starting this quiz immediately records an attempt on Canvas.</p>
            <ul className="list-disc pl-4 text-[12px] text-canvas-muted">
              {quiz.time_limit != null && quiz.time_limit > 0 && (
                <li>
                  Time limit: <strong className="text-canvas-text">{quiz.time_limit} minutes</strong> (timer starts immediately and may not pause if you leave).
                </li>
              )}
              {quiz.allowed_attempts != null && quiz.allowed_attempts > 0 && (
                <li>
                  Allowed attempts: <strong className="text-canvas-text">{quiz.allowed_attempts}</strong> ({Math.max(0, quiz.allowed_attempts - completedSubs.length)} remaining).
                </li>
              )}
            </ul>
          </div>
        }
        confirmLabel="Start quiz now"
      />

      {/* Active Quiz Attempt */}
      {activeSub && (
        <div className="space-y-4">
          <div className="sr-only" aria-live="assertive">
            {timerAnnouncement}
          </div>
          <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-canvas-border bg-[var(--bg-surface)]/95 px-4 py-2.5 text-xs backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-canvas-text">
                Attempt {activeSub.attempt} in progress
              </span>
              {questionsLoaded && (
                <span className="text-canvas-secondary tabular-nums">
                  {completionGuard.answeredCount} / {answerableCount} answered
                </span>
              )}
              {remainingSec !== null && (
                <span
                  data-timer-urgency={timerMilestone ?? "normal"}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono font-medium tabular-nums ${timerBadgeCls}`}
                >
                  <Clock size={12} />
                  {remainingSec <= 0
                    ? "Time expired"
                    : `${formatCountdownClock(remainingSec)} remaining`}
                </span>
              )}
            </div>
            <span className="text-canvas-muted">
              Leaving this page may not pause the Canvas timer.
            </span>
          </div>

          {phase === "outcome_unknown" && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--status-urgent-border,var(--status-urgent))] bg-[var(--status-urgent-bg,transparent)] px-4 py-3 text-xs"
            >
              <div>
                <div className="font-semibold text-canvas-text">
                  Submission status could not be confirmed
                </div>
                <p className="mt-0.5 text-canvas-secondary">
                  Check the attempt status on Canvas before attempting to submit again.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleVerifySubmissionState}
                  disabled={subsQ.isFetching}
                  className="linear-primary-btn"
                >
                  {subsQ.isFetching ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  Check attempt status
                </button>
                <button
                  type="button"
                  onClick={() =>
                    authApi.openAuthenticatedWindow(activeAttemptUrl, quiz.title)
                  }
                  className="linear-ghost-btn bordered"
                >
                  <ExternalLink size={12} /> Continue in Canvas
                </button>
              </div>
            </div>
          )}

          {loadingQuestions && (
            <div className="py-4">
              <ListSkeleton rows={4} />
            </div>
          )}

          {questionsLoadError && !loadingQuestions && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-[var(--status-urgent)]/40 bg-[var(--status-urgent)]/10 px-4 py-3 text-xs"
            >
              <div className="font-semibold text-canvas-text">
                Could not load questions for attempt {activeSub.attempt}
              </div>
              <p className="text-canvas-secondary">{questionsLoadError}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => loadQuestionsForAttempt(activeSub)}
                  className="linear-primary-btn"
                >
                  <RefreshCw size={12} /> Retry loading questions
                </button>
                <button
                  type="button"
                  onClick={() =>
                    authApi.openAuthenticatedWindow(activeAttemptUrl, quiz.title)
                  }
                  className="linear-ghost-btn bordered"
                >
                  <ExternalLink size={12} /> Continue in Canvas
                </button>
              </div>
            </div>
          )}

          {/* Guard summary warning when unsupported/malformed/incomplete */}
          {questionsLoaded && !completionGuard.canSubmit && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-[var(--status-progress)]/45 bg-[var(--status-progress)]/10 px-4 py-3 text-xs"
            >
              <div className="flex items-center gap-2 font-semibold text-canvas-text">
                <AlertTriangle size={14} className="shrink-0" />
                <span>Cannot submit this quiz in Canvas Desktop</span>
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-canvas-secondary">
                {completionGuard.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() =>
                    authApi.openAuthenticatedWindow(activeAttemptUrl, quiz.title)
                  }
                  className="linear-primary-btn"
                >
                  <ExternalLink size={13} /> Continue in Canvas
                </button>
              </div>
            </div>
          )}

          {/* Active Question List */}
          {questionsLoaded &&
            phase !== "review" &&
            questions.map((q, idx) => {
              const info = classifyQuizQuestion(q);
              return (
                <div
                  key={q.id}
                  id={`quiz-q-${q.id}`}
                  className="border-t border-canvas-border pt-5"
                >
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-canvas-muted">
                    <span>
                      {info.capability === "informational"
                        ? "Information"
                        : `Question ${idx + 1}`}
                    </span>
                    {info.capability !== "informational" && (
                      <span>{q.points_possible} pts</span>
                    )}
                  </div>
                  <CanvasHtmlRenderer html={q.question_text} className="mb-3" />

                  {info.capability === "unsupported" || info.capability === "malformed" ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-progress)]/45 bg-[var(--status-progress)]/10 px-3 py-2.5 text-xs text-canvas-text"
                    >
                      <span>{info.reason}</span>
                      <button
                        type="button"
                        onClick={() =>
                          authApi.openAuthenticatedWindow(activeAttemptUrl, quiz.title)
                        }
                        className="linear-ghost-btn bordered h-[26px] text-xs"
                      >
                        <ExternalLink size={12} /> Continue in Canvas
                      </button>
                    </div>
                  ) : null}

                  {info.capability === "supported" &&
                    (q.question_type === "multiple_choice_question" ||
                      q.question_type === "true_false_question") && (
                      <div className="space-y-2">
                        {(q.answers ?? []).map((ans) => (
                          <label
                            key={ans.id}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm hover:border-canvas-primary/50"
                          >
                            <input
                              type="radio"
                              name={`q-${q.id}`}
                              checked={answers[q.id] === ans.id}
                              onChange={() =>
                                setAnswers((prev) => ({ ...prev, [q.id]: ans.id }))
                              }
                            />
                            <span>{ans.text}</span>
                          </label>
                        ))}
                      </div>
                    )}

                  {info.capability === "supported" &&
                    q.question_type === "multiple_answers_question" && (
                      <div className="space-y-2">
                        {(q.answers ?? []).map((ans) => {
                          const current = (answers[q.id] as number[] | undefined) ?? [];
                          const checked = current.includes(ans.id);
                          return (
                            <label
                              key={ans.id}
                              className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setAnswers((prev) => ({
                                    ...prev,
                                    [q.id]: checked
                                      ? current.filter((x) => x !== ans.id)
                                      : [...current, ans.id],
                                  }))
                                }
                              />
                              <span>{ans.text}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                  {info.capability === "supported" &&
                    (q.question_type === "short_answer_question" ||
                      q.question_type === "numerical_question") && (
                      <input
                        aria-label={`Answer for question ${idx + 1}`}
                        value={
                          answers[q.id] === undefined || answers[q.id] === null
                            ? ""
                            : String(answers[q.id])
                        }
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Enter your answer..."
                        className="linear-input w-full py-2 text-sm"
                      />
                    )}

                  {info.capability === "supported" &&
                    q.question_type === "essay_question" && (
                      <textarea
                        aria-label={`Essay answer for question ${idx + 1}`}
                        value={
                          answers[q.id] === undefined || answers[q.id] === null
                            ? ""
                            : String(answers[q.id])
                        }
                        onChange={(e) =>
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        rows={5}
                        placeholder="Write your essay answer..."
                        className="linear-input w-full py-2 text-sm"
                      />
                    )}
                </div>
              );
            })}

          {/* Review step before final submission */}
          {questionsLoaded && phase === "review" && (
            <section
              aria-label="Review answers"
              className="space-y-4 rounded-lg border border-canvas-border bg-[var(--bg-surface)] p-5"
            >
              <div>
                <h3 className="text-base font-semibold text-canvas-text">
                  Review answers before submitting
                </h3>
                <p className="mt-1 text-xs text-canvas-secondary">
                  {completionGuard.answeredCount} answered ·{" "}
                  {completionGuard.blankCount} unanswered
                  {completionGuard.informationalCount > 0
                    ? ` (${completionGuard.informationalCount} informational item${completionGuard.informationalCount === 1 ? "" : "s"} excluded)`
                    : ""}
                </p>
              </div>
              <div className="divide-y divide-canvas-border rounded-md border border-canvas-border text-xs">
                {questions
                  .filter((q) => classifyQuizQuestion(q).capability !== "informational")
                  .map((q) => {
                    const idx = questions.findIndex((item) => item.id === q.id);
                    const answered = isQuestionAnswered(q, answers[q.id]);
                    return (
                      <div
                        key={q.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2"
                      >
                        <span className="font-medium text-canvas-text">
                          Question {idx + 1}: {q.question_name || q.question_type}
                        </span>
                        <div className="flex items-center gap-3">
                          <span
                            className={
                              answered
                                ? "text-[var(--status-success-text,var(--status-success))]"
                                : "text-[var(--status-progress-text,var(--status-progress))]"
                            }
                          >
                            {answered ? "Answered" : "Blank"}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setPhase("active");
                              window.setTimeout(() => {
                                document
                                  .getElementById(`quiz-q-${q.id}`)
                                  ?.scrollIntoView({ block: "nearest" });
                              }, 0);
                            }}
                            className="text-[var(--accent-text)] hover:underline"
                          >
                            Jump to question
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPhase("active")}
                  disabled={submitMutation.isPending}
                  className="linear-ghost-btn bordered"
                >
                  Return to quiz
                </button>
                <button
                  type="button"
                  disabled={!completionGuard.canSubmit || submitMutation.isPending}
                  onClick={() => submitMutation.mutate()}
                  className="linear-primary-btn h-9 px-5"
                >
                  {submitMutation.isPending ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Send size={14} />
                  )}
                  Submit quiz
                </button>
              </div>
            </section>
          )}

          {questionsLoaded && phase !== "review" && phase !== "outcome_unknown" && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-canvas-border pt-4">
              <span className="text-xs text-canvas-muted tabular-nums">
                {completionGuard.answeredCount} answered ·{" "}
                {completionGuard.blankCount} unanswered
              </span>
              <button
                type="button"
                disabled={!completionGuard.canSubmit || submitMutation.isPending}
                onClick={() => setPhase("review")}
                className="linear-primary-btn h-9 px-5"
              >
                Review answers
              </button>
            </div>
          )}
        </div>
      )}

      {/* Attempt History */}
      {completedSubs.length > 0 && !activeSub && (
        <div className="border-t border-canvas-border pt-5">
          <h3 className="mb-3 text-sm font-semibold text-canvas-text">
            Attempt History
          </h3>
          <div className="divide-y divide-canvas-border overflow-hidden rounded-lg border border-canvas-border text-xs">
            {completedSubs.map((s) => {
              const selected = reviewSub?.id === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedAttemptId(s.id)}
                  className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left transition-colors ${
                    selected
                      ? "bg-[var(--bg-selected)] text-canvas-text"
                      : "hover:bg-[var(--bg-hover)] text-canvas-secondary"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-medium text-canvas-text">
                      Attempt {s.attempt}
                    </span>
                    <span className="text-canvas-muted">
                      {formatDateTime(s.finished_at ?? s.started_at)}
                    </span>
                  </span>
                  <span className="font-semibold text-canvas-text tabular-nums">
                    {s.score !== null && s.score !== undefined ? (
                      <PrivateValue hidden={blurGrades} placeholder="Hidden">
                        {`${s.score} / ${s.quiz_points_possible ?? quiz.points_possible ?? "—"}`}
                      </PrivateValue>
                    ) : (
                      s.workflow_state
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Published Questions & Answers Review */}
      {!activeSub && (reviewSub != null || mergedReviewQuestions.length > 0) && (
        <div className="border-t border-canvas-border pt-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-canvas-text">
                {reviewSub
                  ? `Questions & Answers · Attempt ${reviewSub.attempt}`
                  : "Questions and answers"}
              </h3>
              {!showCorrectAnswers && !resultsHidden && (
                <p className="mt-0.5 text-xs text-canvas-muted">
                  Correct answers are currently hidden by your instructor.
                </p>
              )}
            </div>
            {reviewSub && reviewSub.score != null && (
              <PrivateValue
                hidden={blurGrades}
                placeholder="Hidden"
                allowReveal
                revealLabel="Reveal quiz attempt score temporarily"
                className="rounded-md bg-[var(--bg-badge)] px-2.5 py-1 text-xs font-semibold text-canvas-text tabular-nums"
              >
                {`Score: ${reviewSub.score} / ${reviewSub.quiz_points_possible ?? quiz.points_possible ?? "—"}`}
              </PrivateValue>
            )}
          </div>

          {resultsHidden ? (
            <div className="flex items-center gap-2.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-4 py-3 text-xs text-canvas-muted">
              <EyeOff size={15} className="shrink-0" />
              <span>
                {quiz.hide_results === "until_after_last_attempt"
                  ? "Quiz results are hidden until after your last attempt."
                  : "Your instructor has hidden results for this quiz."}
              </span>
            </div>
          ) : reviewQ.isLoading ? (
            <ListSkeleton rows={4} />
          ) : mergedReviewQuestions.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-4 py-3 text-xs text-canvas-muted">
              <span>
                Canvas restricts direct API access to this quiz&apos;s published
                questions. You can view the full results in the Canvas window.
              </span>
              <button
                type="button"
                onClick={() =>
                  authApi.openAuthenticatedWindow(
                    reviewSub?.result_url || reviewSub?.html_url || quiz.html_url,
                    quiz.title
                  )
                }
                className="linear-ghost-btn bordered h-[26px] text-xs"
              >
                <ExternalLink size={12} /> View results in Canvas
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {mergedReviewQuestions.map((q, idx) => {
                const isCorrect = q.correct === true;
                const isPartial = q.correct === "partial";
                const isIncorrect = q.correct === false;

                return (
                  <div
                    key={q.id}
                    className="rounded-lg border border-canvas-border bg-[var(--bg-surface)] p-4"
                  >
                    <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        {isCorrect ? (
                          <CheckCircle2
                            size={15}
                            className="shrink-0 text-[var(--status-success)]"
                          />
                        ) : isIncorrect ? (
                          <XCircle
                            size={15}
                            className="shrink-0 text-[var(--status-urgent)]"
                          />
                        ) : isPartial ? (
                          <MinusCircle
                            size={15}
                            className="shrink-0 text-[var(--status-progress)]"
                          />
                        ) : null}
                        <span className="font-semibold text-canvas-text">
                          Question {idx + 1}
                        </span>
                      </div>
                      <span className="font-medium text-canvas-secondary tabular-nums">
                        {q.pointsEarned != null ? (
                          <PrivateValue hidden={blurGrades} placeholder="Hidden">
                            {`${q.pointsEarned} / ${q.pointsPossible} pts`}
                          </PrivateValue>
                        ) : (
                          `${q.pointsPossible} pts`
                        )}
                      </span>
                    </div>

                    {q.questionText ? (
                      <CanvasHtmlRenderer
                        html={q.questionText}
                        className="mb-3 text-sm"
                      />
                    ) : (
                      <p className="mb-3 text-xs italic text-canvas-muted">
                        Question text not returned by Canvas API.
                      </p>
                    )}

                    {/* Choice-based answers */}
                    {q.answers.length > 0 && (
                      <div className="space-y-1.5">
                        {q.answers.map((ans) => {
                          const isSelected = q.studentAnswerIds.has(ans.id);
                          const isKeyCorrect =
                            showCorrectAnswers &&
                            typeof ans.weight === "number" &&
                            ans.weight > 0;

                          let borderCls = "border-canvas-border bg-canvas-bg";
                          if (isSelected && isKeyCorrect) {
                            borderCls =
                              "border-[var(--status-success)]/60 bg-[var(--status-success)]/10";
                          } else if (isSelected && isIncorrect) {
                            borderCls =
                              "border-[var(--status-urgent)]/60 bg-[var(--status-urgent)]/10";
                          } else if (isKeyCorrect) {
                            borderCls =
                              "border-[var(--status-success)]/45 bg-[var(--status-success)]/5";
                          } else if (isSelected) {
                            borderCls =
                              "border-[var(--accent)]/60 bg-[var(--accent-tint)]";
                          }

                          return (
                            <div
                              key={ans.id}
                              className={`flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-xs ${borderCls}`}
                            >
                              <div className="min-w-0 flex-1 text-canvas-text">
                                {ans.html ? (
                                  <CanvasHtmlRenderer html={ans.html} />
                                ) : (
                                  <span>
                                    {ans.left && ans.right
                                      ? `${ans.left} → ${ans.right}`
                                      : ans.text}
                                  </span>
                                )}
                                {(ans.comments_html || ans.comments) && (
                                  <div className="mt-1 text-[11px] text-canvas-muted">
                                    {ans.comments_html ? (
                                      <CanvasHtmlRenderer html={ans.comments_html} />
                                    ) : (
                                      ans.comments
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {isSelected && (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                      isIncorrect && !isKeyCorrect
                                        ? "bg-[var(--status-urgent-bg)] text-[var(--status-urgent-text)]"
                                        : isCorrect || isKeyCorrect
                                          ? "bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                                          : "bg-[var(--bg-badge)] text-canvas-secondary"
                                    }`}
                                  >
                                    Your answer
                                  </span>
                                )}
                                {isKeyCorrect && (
                                  <span className="inline-flex items-center gap-1 rounded bg-[var(--status-success-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-success-text)]">
                                    <Check size={11} /> Correct
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Free-text / numerical / essay student response */}
                    {q.studentText && (
                      <div className="mt-2.5 rounded-md border border-canvas-border bg-canvas-bg px-3 py-2 text-xs">
                        <div className="mb-1 text-[11px] font-medium text-canvas-muted">
                          Your answer
                        </div>
                        <div className="whitespace-pre-wrap text-canvas-text">
                          {q.studentText}
                        </div>
                      </div>
                    )}

                    {q.comments && (
                      <div className="mt-2.5 rounded-md border border-canvas-border bg-[var(--bg-pill)] px-3 py-2 text-xs text-canvas-secondary">
                        <CanvasHtmlRenderer html={q.comments} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
