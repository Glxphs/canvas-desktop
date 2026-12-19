import React, { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardList, Search } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const AssignmentsView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const [groupBy, setGroupBy] = useState<"type" | "date">("type");
  const [search, setSearch] = useState("");

  const groupsQ = useQuery({
    queryKey: ["assignment-groups", cid],
    queryFn: () => canvasApi.getAssignmentGroups(cid),
  });

  const assignmentsQ = useQuery({
    queryKey: ["assignments", cid],
    queryFn: () => canvasApi.getAssignments(cid),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = assignmentsQ.data ?? [];
    if (!q) return list;
    return list.filter((a) => a.name.toLowerCase().includes(q));
  }, [assignmentsQ.data, search]);

  if (assignmentsQ.isLoading || groupsQ.isLoading) {
    return <Spinner label="Loading assignments..." />;
  }
  if (assignmentsQ.isError) return <div className="p-6"><ErrorBanner error={assignmentsQ.error} /></div>;

  const groups = groupsQ.data ?? [];

  const sections =
    groupBy === "type"
      ? groups.map((g) => ({
          id: String(g.id),
          title: g.name,
          badge: g.group_weight > 0 ? `${g.group_weight}% of total` : undefined,
          items: filtered.filter((a) => a.assignment_group_id === g.id),
        }))
      : [
          {
            id: "upcoming",
            title: "Upcoming Assignments",
            badge: undefined,
            items: filtered
              .filter((a) => a.due_at && new Date(a.due_at) >= new Date())
              .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? "")),
          },
          {
            id: "past",
            title: "Past Assignments",
            badge: undefined,
            items: filtered
              .filter((a) => a.due_at && new Date(a.due_at) < new Date())
              .sort((a, b) => (b.due_at ?? "").localeCompare(a.due_at ?? "")),
          },
          {
            id: "undated",
            title: "Undated Assignments",
            badge: undefined,
            items: filtered.filter((a) => !a.due_at),
          },
        ];

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Assignments</h2>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 rounded-lg border border-canvas-border bg-canvas-surface px-2.5 py-1.5">
            <Search size={14} className="text-canvas-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search assignments..."
              className="w-44 bg-transparent text-xs outline-none"
            />
          </div>
          <div className="flex rounded-lg border border-canvas-border bg-canvas-surface p-0.5 text-xs">
            <button
              onClick={() => setGroupBy("type")}
              className={`rounded-md px-2.5 py-1 font-medium ${
                groupBy === "type" ? "bg-canvas-primary text-white" : "text-canvas-muted"
              }`}
            >
              By Type
            </button>
            <button
              onClick={() => setGroupBy("date")}
              className={`rounded-md px-2.5 py-1 font-medium ${
                groupBy === "date" ? "bg-canvas-primary text-white" : "text-canvas-muted"
              }`}
            >
              By Date
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={32} />}
          title="No assignments found"
          description={search ? "Try a different search query." : "No assignments are published yet."}
        />
      ) : (
        sections
          .filter((s) => s.items.length > 0)
          .map((sec) => (
            <div
              key={sec.id}
              className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface"
            >
              <div className="flex items-center justify-between bg-canvas-surface-alt px-4 py-2.5">
                <h3 className="text-sm font-bold">{sec.title}</h3>
                {sec.badge && (
                  <span className="text-xs font-medium text-canvas-muted">{sec.badge}</span>
                )}
              </div>
              <div className="divide-y divide-canvas-border">
                {sec.items.map((a) => {
                  const sub = a.submission;
                  const graded = sub?.workflow_state === "graded" || sub?.score !== null && sub?.score !== undefined;
                  const submitted = sub?.workflow_state === "submitted" || graded;
                  return (
                    <button
                      key={a.id}
                      onClick={() => navigate(`/courses/${cid}/assignments/${a.id}`)}
                      className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-canvas-surface-alt"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <ClipboardList size={16} className="shrink-0 text-blue-600 dark:text-blue-400" />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-canvas-text">
                            {a.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-canvas-muted">
                            <span>Due {formatDateShort(a.due_at)}</span>
                            {sub?.missing && (
                              <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-300">
                                Missing
                              </span>
                            )}
                            {sub?.late && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                                Late
                              </span>
                            )}
                            {submitted && !sub?.missing && (
                              <span className="inline-flex items-center gap-1 text-emerald-600">
                                <CheckCircle2 size={12} /> Submitted
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right text-xs font-semibold">
                        {graded && sub?.score !== null && sub?.score !== undefined ? (
                          <span>
                            {sub.score} / {a.points_possible ?? "—"}
                          </span>
                        ) : (
                          <span className="text-canvas-muted">
                            {a.points_possible !== null && a.points_possible !== undefined
                              ? `${a.points_possible} pts`
                              : "—"}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
      )}
    </div>
  );
};
