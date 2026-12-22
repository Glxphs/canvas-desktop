import React from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import type { CanvasCourse } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { ErrorBanner, ListSkeleton } from "@/components/common/StateViews";

export const SyllabusView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course: CanvasCourse }>();

  const assignmentsQ = useQuery({
    queryKey: ["assignments", cid],
    queryFn: () => canvasApi.getAssignments(cid),
  });

  const sorted = (assignmentsQ.data ?? [])
    .slice()
    .sort((a, b) => (a.due_at ?? "9999").localeCompare(b.due_at ?? "9999"));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-6 py-6">
        <h2 className="mb-3 text-[20px] font-semibold tracking-tight text-canvas-text">Course syllabus</h2>
        {course.syllabus_body ? (
          <CanvasHtmlRenderer html={course.syllabus_body} />
        ) : (
          <p className="text-[13px] italic text-canvas-muted">
            No syllabus content has been posted.
          </p>
        )}
      </div>

      <div className="border-t border-canvas-border">
        <div className="linear-group-head">
          <span>Course summary</span>
          <span className="gh-count">{sorted.length}</span>
        </div>
        {assignmentsQ.isLoading ? (
          <ListSkeleton rows={5} />
        ) : assignmentsQ.isError ? (
          <div className="p-4">
            <ErrorBanner error={assignmentsQ.error} onRetry={() => assignmentsQ.refetch()} />
          </div>
        ) : sorted.length === 0 ? (
          <p className="px-4 py-6 text-[13px] text-canvas-muted">
            No dated assignments posted yet.
          </p>
        ) : (
          sorted.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => navigate(`/courses/${cid}/assignments/${a.id}`)}
              className="linear-row"
            >
              <span className="r-title text-[var(--accent-text)]">{a.name}</span>
              <span className="ml-auto flex shrink-0 items-center gap-4">
                <span className="r-date min-w-[100px] text-right">
                  {formatDateShort(a.due_at)}
                </span>
                <span className="w-[62px] text-right text-[12px] text-canvas-secondary tabular-nums">
                  {a.points_possible != null ? `${a.points_possible} pts` : "—"}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};
