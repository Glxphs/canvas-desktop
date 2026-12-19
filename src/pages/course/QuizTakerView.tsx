import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2, Play, Send } from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import type { QuizQuestion, QuizSubmission } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { ErrorBanner, Spinner } from "@/components/common/StateViews";

export const QuizTakerView: React.FC = () => {
  const { courseId, quizId } = useParams<{ courseId: string; quizId: string }>();
  const cid = Number(courseId);
  const qid = Number(quizId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeSub, setActiveSub] = useState<QuizSubmission | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, unknown>>({});
  const [accessCode, setAccessCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [completedMsg, setCompletedMsg] = useState<string | null>(null);

  const quizQ = useQuery({
    queryKey: ["quiz", cid, qid],
    queryFn: () => canvasApi.getQuiz(cid, qid),
  });

  const subsQ = useQuery({
    queryKey: ["quiz-subs", cid, qid],
    queryFn: () => canvasApi.getQuizSubmissions(cid, qid),
  });

  const startMutation = useMutation({
    mutationFn: async () => {
      setError(null);
      setCompletedMsg(null);
      const res = await canvasApi.startQuizSubmission(
        cid,
        qid,
        accessCode.trim() || undefined
      );
      const sub = res.quiz_submissions[0];
      if (!sub) throw new Error("Canvas did not return a quiz submission.");
      const qRes = await canvasApi.getQuizSubmissionQuestions(sub.id);
      return { sub, qs: qRes.quiz_submission_questions };
    },
    onSuccess: ({ sub, qs }) => {
      setActiveSub(sub);
      setQuestions(qs);
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!activeSub || !activeSub.validation_token) {
        throw new Error("Quiz session missing validation token.");
      }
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
    },
    onSuccess: () => {
      setActiveSub(null);
      setQuestions([]);
      setAnswers({});
      setCompletedMsg("Quiz submitted successfully!");
      queryClient.invalidateQueries({ queryKey: ["quiz-subs", cid, qid] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  if (quizQ.isLoading) return <Spinner label="Loading quiz..." />;
  if (quizQ.isError) return <div className="p-6"><ErrorBanner error={quizQ.error} /></div>;

  const quiz = quizQ.data!;
  const pastSubs = subsQ.data?.quiz_submissions ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <button
        onClick={() => navigate(`/courses/${cid}/quizzes`)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-canvas-muted hover:text-canvas-text"
      >
        <ArrowLeft size={14} /> Back to Quizzes
      </button>

      <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold">{quiz.title}</h2>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-canvas-muted">
              <span><strong>Due:</strong> {formatDateTime(quiz.due_at)}</span>
              <span><strong>Points:</strong> {quiz.points_possible ?? "—"}</span>
              <span><strong>Questions:</strong> {quiz.question_count}</span>
              <span><strong>Time Limit:</strong> {quiz.time_limit ? `${quiz.time_limit} min` : "None"}</span>
            </div>
          </div>
          <button
            onClick={() => authApi.openAuthenticatedWindow(quiz.html_url, quiz.title)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border px-3 py-1.5 text-xs font-semibold hover:bg-canvas-surface-alt"
          >
            <ExternalLink size={13} /> Open in Canvas Window
          </button>
        </div>

        {quiz.description && (
          <div className="mt-4 border-t border-canvas-border pt-4">
            <CanvasHtmlRenderer html={quiz.description} />
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            {error}
          </div>
        )}
        {completedMsg && (
          <div className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
            {completedMsg}
          </div>
        )}

        {!activeSub && !quiz.locked_for_user && (
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-canvas-border pt-4">
            <input
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              placeholder="Access code (if required)"
              className="rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-xs outline-none"
            />
            <button
              disabled={startMutation.isPending}
              onClick={() => startMutation.mutate()}
              className="inline-flex items-center gap-2 rounded-lg bg-canvas-primary px-5 py-2 text-sm font-semibold text-white hover:bg-canvas-primary-hover disabled:opacity-60"
            >
              {startMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
              Take Quiz
            </button>
          </div>
        )}
      </div>

      {/* Active Quiz Questions */}
      {activeSub && (
        <div className="space-y-4">
          {questions.map((q, idx) => (
            <div
              key={q.id}
              className="rounded-xl border border-canvas-border bg-canvas-surface p-5"
            >
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-canvas-muted">
                <span>Question {idx + 1}</span>
                <span>{q.points_possible} pts</span>
              </div>
              <CanvasHtmlRenderer html={q.question_text} className="mb-3" />

              {(q.question_type === "multiple_choice_question" ||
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
                        onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: ans.id }))}
                      />
                      <span>{ans.text}</span>
                    </label>
                  ))}
                </div>
              )}

              {q.question_type === "multiple_answers_question" && (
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

              {(q.question_type === "short_answer_question" ||
                q.question_type === "numerical_question") && (
                <input
                  value={(answers[q.id] as string) ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Enter your answer..."
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                />
              )}

              {q.question_type === "essay_question" && (
                <textarea
                  value={(answers[q.id] as string) ?? ""}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  rows={5}
                  placeholder="Write your essay answer..."
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                />
              )}
            </div>
          ))}

          <div className="flex justify-end">
            <button
              disabled={submitMutation.isPending}
              onClick={() => submitMutation.mutate()}
              className="inline-flex items-center gap-2 rounded-lg bg-canvas-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-canvas-primary-hover disabled:opacity-60"
            >
              {submitMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              Submit Quiz
            </button>
          </div>
        </div>
      )}

      {/* Attempt History */}
      {pastSubs.length > 0 && !activeSub && (
        <div className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
          <h3 className="mb-3 text-sm font-bold">Attempt History</h3>
          <div className="divide-y divide-canvas-border text-xs">
            {pastSubs.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-2">
                <span>
                  Attempt {s.attempt} • {formatDateTime(s.finished_at ?? s.started_at)}
                </span>
                <span className="font-semibold">
                  {s.score !== null && s.score !== undefined
                    ? `${s.score} / ${quiz.points_possible ?? "—"}`
                    : s.workflow_state}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
