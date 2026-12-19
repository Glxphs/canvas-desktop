import React from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import type { CanvasCourse } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { Spinner } from "@/components/common/StateViews";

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
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
        <h2 className="mb-4 text-xl font-bold">Course Syllabus</h2>
        {course.syllabus_body ? (
          <CanvasHtmlRenderer html={course.syllabus_body} />
        ) : (
          <p className="text-sm italic text-canvas-muted">No syllabus content has been posted.</p>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
        <div className="border-b border-canvas-border bg-canvas-surface-alt px-5 py-3 text-sm font-bold">
          Course Summary
        </div>
        {assignmentsQ.isLoading ? (
          <Spinner />
        ) : (
          <div className="divide-y divide-canvas-border">
            {sorted.map((a) => (
              <button
                key={a.id}
                onClick={() => navigate(`/courses/${cid}/assignments/${a.id}`)}
                className="flex w-full items-center justify-between px-5 py-3 text-left text-sm hover:bg-canvas-surface-alt"
              >
                <span className="truncate font-medium text-blue-600 dark:text-blue-400">
                  {a.name}
                </span>
                <span className="ml-4 shrink-0 text-xs text-canvas-muted">
                  Due {formatDateShort(a.due_at)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
