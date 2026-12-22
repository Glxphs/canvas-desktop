import React, { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ClipboardList, Search, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { submissionClosedReason } from "@/lib/submissionStatus";
import { formatDateShort } from "@/lib/format";
import { LabelPill, StatusRing } from "@/components/common/LinearGlyphs";
import { PrivateValue } from "@/components/common/PrivateValue";
import { useAppStore } from "@/store/useAppStore";
import { EmptyState, ErrorBanner, ListSkeleton } from "@/components/common/StateViews";

export const AssignmentsView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const privacy = useAppStore((s) => s.privacy);
  const blurGrades = privacy.enabled && privacy.blurGrades;
  const [groupBy, setGroupBy] = useState<"type" | "date">("type");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "missing" | "upcoming" | "submitted" | "graded"
  >("all");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const groupsQ = useQuery({
    queryKey: ["assignment-groups", cid],
    queryFn: () => canvasApi.getAssignmentGroups(cid),
  });

  const assignmentsQ = useQuery({
    queryKey: ["assignments", cid],
    queryFn: () => canvasApi.getAssignments(cid),
  });

  const statusCounts = useMemo(() => {
    const all = assignmentsQ.data ?? [];
    const now = Date.now();
    let missing = 0;
    let upcoming = 0;
    let submitted = 0;
    let graded = 0;
    for (const a of all) {
      const sub = a.submission;
      const isGraded =
        sub?.workflow_state === "graded" ||
        (sub?.score !== null && sub?.score !== undefined);
      const isSubmitted = sub?.workflow_state === "submitted" || isGraded;
      if (sub?.missing) missing++;
      if (isGraded) graded++;
      if (isSubmitted) submitted++;
      if (!isSubmitted && a.due_at && new Date(a.due_at).getTime() >= now) upcoming++;
    }
    return { all: all.length, missing, upcoming, submitted, graded };
  }, [assignmentsQ.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    return (assignmentsQ.data ?? []).filter((a) => {
      if (q && !a.name.toLowerCase().includes(q)) return false;
      const sub = a.submission;
      const graded =
        sub?.workflow_state === "graded" ||
        (sub?.score !== null && sub?.score !== undefined);
      const submitted = sub?.workflow_state === "submitted" || graded;
      if (statusFilter === "missing") return Boolean(sub?.missing);
      if (statusFilter === "graded") return graded;
      if (statusFilter === "submitted") return submitted;
      if (statusFilter === "upcoming") {
        return !submitted && Boolean(a.due_at && new Date(a.due_at).getTime() >= now);
      }
      return true;
    });
  }, [assignmentsQ.data, search, statusFilter]);

  if (assignmentsQ.isLoading || groupsQ.isLoading) {
    return <ListSkeleton rows={8} />;
  }
  if (assignmentsQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner
          error={assignmentsQ.error}
          onRetry={() => assignmentsQ.refetch()}
        />
      </div>
    );
  }

  const groups = groupsQ.data ?? [];

  const sections =
    groupBy === "type"
      ? groups.map((g) => ({
          id: String(g.id),
          title: g.name,
          badge: g.group_weight > 0 ? `${g.group_weight}% weight` : undefined,
          items: filtered.filter((a) => a.assignment_group_id === g.id),
        }))
      : [
          {
            id: "upcoming",
            title: "Upcoming",
            badge: undefined,
            items: filtered
              .filter((a) => a.due_at && new Date(a.due_at) >= new Date())
              .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? "")),
          },
          {
            id: "past",
            title: "Past",
            badge: undefined,
            items: filtered
              .filter((a) => a.due_at && new Date(a.due_at) < new Date())
              .sort((a, b) => (b.due_at ?? "").localeCompare(a.due_at ?? "")),
          },
          {
            id: "undated",
            title: "Undated",
            badge: undefined,
            items: filtered.filter((a) => !a.due_at),
          },
        ];

  const visibleSections = sections.filter((s) => s.items.length > 0);
  const allCollapsed =
    visibleSections.length > 0 && visibleSections.every((s) => collapsed.has(s.id));

  const toggleSection = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
            <Search size={13} className="shrink-0 text-canvas-muted" />
            <input
              aria-label="Filter assignments"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter assignments…"
              className="w-28 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-32"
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
          <div className="linear-seg assignments-status-tabs" role="group" aria-label="Status filter">
            {(
              [
                ["all", "All", statusCounts.all],
                ["missing", "Missing", statusCounts.missing],
                ["upcoming", "Upcoming", statusCounts.upcoming],
                ["submitted", "Submitted", statusCounts.submitted],
                ["graded", "Graded", statusCounts.graded],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                aria-pressed={statusFilter === id}
                onClick={() => setStatusFilter(id)}
                className={`linear-seg-tab ${
                  statusFilter === id ? "active" : ""
                }`}
              >
                <span>{label}</span>
                <span
                  className={`text-[11px] tabular-nums ${
                    id === "missing" && count > 0
                      ? "font-semibold text-[var(--status-urgent-text)]"
                      : "text-canvas-secondary"
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as "all" | "missing" | "upcoming" | "submitted" | "graded"
              )
            }
            className="linear-input assignments-status-select py-1 text-[12.5px]"
          >
            <option value="all">All ({statusCounts.all})</option>
            <option value="missing">Missing ({statusCounts.missing})</option>
            <option value="upcoming">Upcoming ({statusCounts.upcoming})</option>
            <option value="submitted">Submitted ({statusCounts.submitted})</option>
            <option value="graded">Graded ({statusCounts.graded})</option>
          </select>
          <span className="tabular-nums">
            {filtered.length} {filtered.length === 1 ? "assignment" : "assignments"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {visibleSections.length > 1 && (
            <button
              type="button"
              onClick={() => {
                if (allCollapsed) setCollapsed(new Set());
                else setCollapsed(new Set(visibleSections.map((s) => s.id)));
              }}
              className="linear-ghost-btn px-2.5 text-[12.5px]"
            >
              {allCollapsed ? "Expand" : "Collapse"}
            </button>
          )}
          <div className="linear-seg shrink-0" role="group" aria-label="Group assignments">
            <button
              type="button"
              aria-pressed={groupBy === "type"}
              onClick={() => setGroupBy("type")}
              className={`linear-seg-tab h-[22px] text-[12px] ${
                groupBy === "type" ? "active" : ""
              }`}
            >
              By type
            </button>
            <button
              type="button"
              aria-pressed={groupBy === "date"}
              onClick={() => setGroupBy("date")}
              className={`linear-seg-tab h-[22px] text-[12px] ${
                groupBy === "date" ? "active" : ""
              }`}
            >
              By date
            </button>
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {filtered.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={28} />}
            title="No assignments found"
            description={
              search || statusFilter !== "all"
                ? "Try a different search query or clear your filter."
                : "No assignments are published yet."
            }
            action={
              search || statusFilter !== "all" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                  }}
                  className="linear-ghost-btn bordered"
                >
                  Clear filters
                </button>
              ) : undefined
            }
          />
        ) : (
          sections
            .filter((s) => s.items.length > 0)
            .map((sec) => {
              const isCollapsed = collapsed.has(sec.id);
              return (
                <section key={sec.id}>
                  <button
                    type="button"
                    onClick={() => toggleSection(sec.id)}
                    aria-expanded={!isCollapsed}
                    className="linear-group-head"
                  >
                    {isCollapsed ? (
                      <ChevronRight size={13} className="shrink-0 text-canvas-muted" />
                    ) : (
                      <ChevronDown size={13} className="shrink-0 text-canvas-muted" />
                    )}
                    <span className="font-medium text-canvas-text">{sec.title}</span>
                    <span className="gh-count">{sec.items.length}</span>
                    {sec.badge && (
                      <span className="ml-auto text-[12px] font-normal text-canvas-muted tabular-nums">
                        {sec.badge}
                      </span>
                    )}
                  </button>

                  {!isCollapsed &&
                    sec.items.map((a) => {
                      const sub = a.submission;
                      const graded =
                        sub?.workflow_state === "graded" ||
                        (sub?.score !== null && sub?.score !== undefined);
                      const submitted = sub?.workflow_state === "submitted" || graded;
                      const status = sub?.missing
                        ? "missing"
                        : graded || submitted
                          ? "done"
                          : "todo";

                      const opensLater = Boolean(a.unlock_at) && Date.parse(a.unlock_at!) > Date.now();
                      const closed =
                        status === "todo" && submissionClosedReason(a)
                          ? opensLater
                            ? "Not open yet"
                            : "Closed"
                          : null;

                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() =>
                            navigate(`/courses/${cid}/assignments/${a.id}`)
                          }
                          className="linear-row"
                        >
                          <StatusRing status={status} size={15} />
                          <span className="r-title">{a.name}</span>
                          <div className="r-right">
                            <div className="r-pills">
                              {sub?.missing && (
                                <LabelPill
                                  color="var(--status-urgent)"
                                  label="Missing"
                                />
                              )}
                              {closed && (
                                <LabelPill color="var(--text-3)" label={closed} />
                              )}
                              {sub?.late && (
                                <LabelPill
                                  color="var(--label-amber)"
                                  label="Late"
                                />
                              )}
                              {!sub?.missing && graded && (
                                <LabelPill
                                  color="var(--status-done)"
                                  label="Graded"
                                />
                              )}
                              {!sub?.missing && !graded && submitted && (
                                <LabelPill
                                  color="var(--label-blue)"
                                  label="Submitted"
                                />
                              )}
                            </div>
                            <span className="r-date w-[112px] shrink-0">
                              {formatDateShort(a.due_at)}
                            </span>
                            <span className="w-[74px] shrink-0 text-right text-[12px] font-medium text-canvas-secondary tabular-nums">
                              {graded && sub?.score != null ? (
                                <PrivateValue
                                  hidden={blurGrades}
                                  placeholder="Hidden"
                                  allowReveal
                                  revealLabel={`Reveal score for ${a.name}`}
                                >
                                  {`${sub.score} / ${a.points_possible ?? "—"}`}
                                </PrivateValue>
                              ) : a.points_possible != null ? (
                                `${a.points_possible} pts`
                              ) : (
                                "—"
                              )}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                </section>
              );
            })
        )}
      </div>
    </div>
  );
};
