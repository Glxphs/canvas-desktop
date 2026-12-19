import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Clock, HelpCircle, Lock } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const QuizzesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();

  const quizzesQ = useQuery({
    queryKey: ["quizzes", cid],
    queryFn: () => canvasApi.getQuizzes(cid),
  });

  if (quizzesQ.isLoading) return <Spinner label="Loading quizzes..." />;
  if (quizzesQ.isError) return <div className="p-6"><ErrorBanner error={quizzesQ.error} /></div>;

  const list = quizzesQ.data ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <h2 className="text-xl font-bold">Quizzes</h2>
      {list.length === 0 ? (
        <EmptyState
          icon={<HelpCircle size={32} />}
          title="No quizzes found"
          description="Published quizzes will appear here. New Quizzes can also be launched from Assignments."
        />
      ) : (
        <div className="divide-y divide-canvas-border overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
          {list.map((q) => (
            <button
              key={q.id}
              onClick={() => navigate(`/courses/${cid}/quizzes/${q.id}`)}
              className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition hover:bg-canvas-surface-alt"
            >
              <div className="flex min-w-0 items-center gap-3">
                {q.locked_for_user ? (
                  <Lock size={16} className="shrink-0 text-canvas-muted" />
                ) : (
                  <HelpCircle size={16} className="shrink-0 text-purple-600 dark:text-purple-400" />
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{q.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-canvas-muted">
                    <span>Due {formatDateShort(q.due_at)}</span>
                    <span>{q.question_count} questions</span>
                    {q.time_limit ? (
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} /> {q.time_limit} min
                      </span>
                    ) : null}
                    <span>
                      Attempts: {q.allowed_attempts === -1 ? "Unlimited" : q.allowed_attempts}
                    </span>
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-xs font-semibold text-canvas-muted">
                {q.points_possible !== null && q.points_possible !== undefined
                  ? `${q.points_possible} pts`
                  : "—"}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
