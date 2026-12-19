import React, { useMemo, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Calculator, RotateCcw } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { calculateCourseGrades, type WhatIfGradeMap } from "@/lib/whatIfGrades";
import type { CanvasCourse } from "@/types/canvas";
import { ErrorBanner, Spinner } from "@/components/common/StateViews";

export const GradesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course: CanvasCourse }>();
  const [whatIfScores, setWhatIfScores] = useState<WhatIfGradeMap>({});

  const groupsQ = useQuery({
    queryKey: ["assignment-groups", cid],
    queryFn: () => canvasApi.getAssignmentGroups(cid),
  });

  const assignmentsQ = useQuery({
    queryKey: ["assignments", cid],
    queryFn: () => canvasApi.getAssignments(cid),
  });

  const weighted = Boolean(
    course.apply_assignment_group_weights ||
      (groupsQ.data ?? []).some((g) => (g.group_weight ?? 0) > 0)
  );

  const summary = useMemo(
    () =>
      calculateCourseGrades(
        groupsQ.data ?? [],
        assignmentsQ.data ?? [],
        weighted,
        whatIfScores
      ),
    [groupsQ.data, assignmentsQ.data, weighted, whatIfScores]
  );

  const droppedSet = useMemo(() => {
    const s = new Set<number>();
    for (const g of summary.groups) {
      for (const id of g.droppedIds) s.add(id);
    }
    return s;
  }, [summary]);

  if (assignmentsQ.isLoading || groupsQ.isLoading) {
    return <Spinner label="Loading grades..." />;
  }
  if (assignmentsQ.isError) return <div className="p-6"><ErrorBanner error={assignmentsQ.error} /></div>;

  const updateWhatIf = (assignmentId: number, raw: string) => {
    if (raw.trim() === "") {
      setWhatIfScores((prev) => {
        const next = { ...prev };
        delete next[assignmentId];
        return next;
      });
      return;
    }
    const num = Number(raw);
    if (!Number.isNaN(num) && num >= 0) {
      setWhatIfScores((prev) => ({ ...prev, [assignmentId]: num }));
    }
  };

  const assignments = (assignmentsQ.data ?? []).slice().sort((a, b) =>
    (a.due_at ?? "9999").localeCompare(b.due_at ?? "9999")
  );
  const groupNameMap = new Map((groupsQ.data ?? []).map((g) => [g.id, g.name]));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-6 lg:flex-row">
      {/* Grade Table */}
      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">Grades</h2>
            <p className="flex items-center gap-1.5 text-xs text-canvas-muted">
              <Calculator size={13} />
              Click any score cell to test <strong>What-If</strong> scores live.
            </p>
          </div>
          {summary.isWhatIf && (
            <button
              onClick={() => setWhatIfScores({})}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <RotateCcw size={13} /> Revert to Actual Scores
            </button>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-canvas-border bg-canvas-surface-alt text-xs uppercase text-canvas-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Assignment</th>
                  <th className="px-4 py-3 font-semibold">Due</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Score (What-If)</th>
                  <th className="px-4 py-3 text-right font-semibold">Out Of</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-canvas-border">
                {assignments.map((a) => {
                  const sub = a.submission;
                  const hasOverride = a.id in whatIfScores;
                  const displayScore = hasOverride ? whatIfScores[a.id] : sub?.score;
                  const isDropped = droppedSet.has(a.id);

                  return (
                    <tr
                      key={a.id}
                      className={`transition hover:bg-canvas-surface-alt/60 ${
                        isDropped ? "opacity-55 line-through" : ""
                      }`}
                    >
                      <td className="px-4 py-3">
                        <button
                          onClick={() => navigate(`/courses/${cid}/assignments/${a.id}`)}
                          className="text-left font-semibold text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {a.name}
                        </button>
                        <div className="text-[11px] text-canvas-muted">
                          {groupNameMap.get(a.assignment_group_id) ?? "Assignments"}
                          {a.omit_from_final_grade ? " • Not counted" : ""}
                          {isDropped ? " • Dropped" : ""}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-canvas-muted">
                        {formatDateShort(a.due_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        {sub?.excused ? (
                          <span className="rounded bg-slate-200 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            Excused
                          </span>
                        ) : sub?.missing ? (
                          <span className="rounded bg-red-100 px-2 py-0.5 font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                            Missing
                          </span>
                        ) : sub?.late ? (
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Late
                          </span>
                        ) : sub?.workflow_state === "graded" ? (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Graded
                          </span>
                        ) : sub?.workflow_state === "submitted" ? (
                          <span className="rounded bg-blue-100 px-2 py-0.5 font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                            Submitted
                          </span>
                        ) : (
                          <span className="text-canvas-muted">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={displayScore ?? ""}
                          placeholder="—"
                          onChange={(e) => updateWhatIf(a.id, e.target.value)}
                          className={`w-20 rounded-md border px-2 py-1 text-right text-xs font-semibold outline-none transition focus:border-canvas-primary ${
                            hasOverride
                              ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                              : "border-canvas-border bg-canvas-bg text-canvas-text"
                          }`}
                        />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-canvas-muted">
                        {a.points_possible ?? "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Right Summary Sidebar */}
      <aside className="w-full shrink-0 space-y-4 lg:w-72">
        <div
          className={`rounded-xl border p-5 ${
            summary.isWhatIf
              ? "border-amber-400 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/30"
              : "border-canvas-border bg-canvas-surface"
          }`}
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-canvas-muted">
            {summary.isWhatIf ? "What-If Total Grade" : "Total Grade"}
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight">
              {summary.percentage !== null ? `${summary.percentage.toFixed(2)}%` : "—"}
            </span>
            <span className="text-lg font-semibold text-canvas-primary">
              {summary.letterGrade}
            </span>
          </div>
          <div className="mt-1 text-xs text-canvas-muted">
            {summary.weighted ? "Weighted by assignment group" : "Total points"} •{" "}
            {summary.totalEarned.toFixed(1)} / {summary.totalPossible.toFixed(1)} pts
          </div>
        </div>

        <div className="rounded-xl border border-canvas-border bg-canvas-surface p-4">
          <h3 className="mb-3 text-sm font-bold">Assignment Groups</h3>
          <div className="space-y-3">
            {summary.groups.map((g) => (
              <div key={g.groupId} className="text-xs">
                <div className="flex items-center justify-between font-semibold">
                  <span className="truncate">{g.name}</span>
                  <span>{g.percentage !== null ? `${g.percentage.toFixed(1)}%` : "—"}</span>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[11px] text-canvas-muted">
                  <span>{summary.weighted ? `Weight: ${g.weight}%` : "Unweighted"}</span>
                  <span>
                    {g.earned.toFixed(1)} / {g.possible.toFixed(1)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};
