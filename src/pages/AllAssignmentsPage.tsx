import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { format, isToday, isTomorrow } from "date-fns";
import { AlertCircle, Clock, RefreshCw, Search, WifiOff, X } from "lucide-react";
import { submissionClosedReason } from "@/lib/submissionStatus";
import { authApi, canvasApi } from "@/lib/canvasApi";
import {
  fallbackCourseColor,
  formatRelativeCompact,
  formatRemainingCountdown,
} from "@/lib/format";
import { formatPrivateCourseName } from "@/lib/privacy";
import { evaluateQueryCoverage } from "@/lib/queryCoverage";
import { useAppStore } from "@/store/useAppStore";
import {
  CourseGlyph,
  courseShortCode,
} from "@/components/common/LinearGlyphs";
import { PageHeader } from "@/components/layout/PageHeader";
import { MarginGroup, MarginSheet } from "@/components/common/MarginSheet";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import {
  EmptyState,
  ErrorBanner,
  ListSkeleton,
} from "@/components/common/StateViews";
import type { CanvasAssignment, CanvasCourse } from "@/types/canvas";

interface DeadlineRow {
  assignment: CanvasAssignment;
  course: CanvasCourse;
  color: string;
  dueMs: number;
  remainingMs: number;
  countdown: string;
}

type DeadlinesMode = "upcoming" | "missing";

export function isCompletedAssignment(a: CanvasAssignment): boolean {
  const sub = a.submission;
  if (!sub) return false;
  if (sub.excused) return true;
  if (sub.workflow_state === "graded" || sub.workflow_state === "submitted") {
    return true;
  }
  if (sub.submitted_at) return true;
  if (sub.score !== null && sub.score !== undefined) return true;
  return false;
}

export function getDeadlineUrgencyClass(hoursLeft: number): string {
  if (hoursLeft < 24) {
    return "border-[var(--status-urgent-border,rgba(180,35,24,0.34))] bg-[var(--status-urgent-bg,rgba(180,35,24,0.08))] text-[var(--status-urgent-text,#b42318)]";
  }
  if (hoursLeft < 72) {
    return "border-[var(--status-progress-border,rgba(146,84,0,0.36))] bg-[var(--status-progress-bg,rgba(146,84,0,0.09))] text-[var(--status-progress-text,#925400)]";
  }
  return "border-canvas-border bg-[var(--bg-surface)] text-canvas-text";
}

function horizonBucket(hoursLeft: number): "24h" | "3d" | "7d" | "later" {
  if (hoursLeft < 24) return "24h";
  if (hoursLeft < 72) return "3d";
  if (hoursLeft < 24 * 7) return "7d";
  return "later";
}

const HORIZON_META: Record<
  "24h" | "3d" | "7d" | "later",
  { label: string; dotColor?: string }
> = {
  "24h": { label: "Due within 24 hours", dotColor: "var(--status-urgent)" },
  "3d": { label: "Next 3 days", dotColor: "var(--status-progress)" },
  "7d": { label: "This week" },
  later: { label: "Later" },
};

export const AllAssignmentsPage: React.FC<{ embedded?: boolean }> = ({
  embedded = false,
}) => {
  const navigate = useNavigate();
  const isOffline = useAppStore((s) => s.isOffline);
  const privacy = useAppStore((s) => s.privacy);
  const [viewMode, setViewMode] = useState<DeadlinesMode>("upcoming");
  const [search, setSearch] = useState("");
  const [courseFilter, setCourseFilter] = useState<number | "all">("all");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Keep remaining countdowns fresh every minute
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

  const colorsQ = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const courses = coursesQ.data ?? [];
  const orderedCourseIds = useMemo(() => courses.map((c) => c.id), [courses]);
  const customColors = colorsQ.data?.custom_colors ?? {};

  const assignmentQueries = useQueries({
    queries: courses.map((course) => ({
      queryKey: ["assignments", course.id],
      queryFn: () => canvasApi.getAssignments(course.id),
      staleTime: 60_000,
    })),
  });

  const scopedPairs = useMemo(() => {
    return courses
      .map((course, idx) => ({ course, query: assignmentQueries[idx] }))
      .filter((pair) => courseFilter === "all" || pair.course.id === courseFilter);
  }, [assignmentQueries, courseFilter, courses]);

  const { upcomingRows, missingRows } = useMemo(() => {
    const upcoming: DeadlineRow[] = [];
    const missing: DeadlineRow[] = [];
    courses.forEach((course, idx) => {
      const data = assignmentQueries[idx]?.data ?? [];
      const color =
        customColors[`course_${course.id}`] ?? fallbackCourseColor(course.id);
      for (const a of data) {
        if (isCompletedAssignment(a)) continue;
        const dueMs = a.due_at ? Date.parse(a.due_at) : NaN;
        const hasValidDue = Number.isFinite(dueMs);

        if (a.submission?.missing || (hasValidDue && dueMs <= nowMs && !a.locked_for_user)) {
          const overdueLabel =
            hasValidDue && dueMs <= nowMs
              ? `${formatRelativeCompact(a.due_at)}`
              : "Missing";
          missing.push({
            assignment: a,
            course,
            color,
            dueMs: hasValidDue ? dueMs : 0,
            remainingMs: hasValidDue ? dueMs - nowMs : -1,
            countdown: overdueLabel || "Missing",
          });
          continue;
        }

        if (!hasValidDue || dueMs <= nowMs) continue;
        const countdown = formatRemainingCountdown(a.due_at, nowMs);
        if (!countdown) continue;

        upcoming.push({
          assignment: a,
          course,
          color,
          dueMs,
          remainingMs: dueMs - nowMs,
          countdown,
        });
      }
    });

    // Upcoming: minimum remaining time on top
    upcoming.sort((a, b) => a.remainingMs - b.remainingMs);
    // Missing: most recently missed on top
    missing.sort((a, b) => b.dueMs - a.dueMs);
    return { upcomingRows: upcoming, missingRows: missing };
  }, [assignmentQueries, courses, customColors, nowMs]);

  const hasActiveFilter = Boolean(search.trim()) || courseFilter !== "all";
  const sourceRows = viewMode === "upcoming" ? upcomingRows : missingRows;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sourceRows.filter((row) => {
      if (courseFilter !== "all" && row.course.id !== courseFilter) return false;
      if (q) {
        const hay = `${row.assignment.name} ${row.course.name} ${
          row.course.course_code ?? ""
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [courseFilter, search, sourceRows]);

  const upcomingGroups = useMemo(() => {
    if (viewMode !== "upcoming") return [];
    const buckets: Record<"24h" | "3d" | "7d" | "later", DeadlineRow[]> = {
      "24h": [],
      "3d": [],
      "7d": [],
      later: [],
    };
    for (const row of filtered) {
      buckets[horizonBucket(row.remainingMs / (1000 * 60 * 60))].push(row);
    }
    return (["24h", "3d", "7d", "later"] as const)
      .map((key) => ({ key, ...HORIZON_META[key], rows: buckets[key] }))
      .filter((g) => g.rows.length > 0);
  }, [filtered, viewMode]);

  const coverage = evaluateQueryCoverage(
    scopedPairs.map(({ course, query }) => ({
      isLoading: query.isLoading,
      isFetching: query.isFetching,
      isError: query.isError,
      data: query.data,
      dataUpdatedAt: query.dataUpdatedAt,
      id: course.id,
      label: formatPrivateCourseName(
        privacy,
        course.course_code || course.name,
        course.id,
        orderedCourseIds
      ),
    })),
    {
      rowCount: filtered.length,
      hasActiveFilter,
      isOffline,
      rootLoading: coursesQ.isLoading,
      rootError: coursesQ.isError,
    }
  );

  const retryFailed = () => {
    if (coursesQ.isError) {
      coursesQ.refetch();
      return;
    }
    for (const pair of scopedPairs) {
      if (pair.query.isError || isOffline) {
        pair.query.refetch();
      }
    }
  };

  const renderDeadlineRow = ({
    assignment: a,
    course,
    color,
    remainingMs,
    countdown,
  }: DeadlineRow) => {
    const isMissingMode = viewMode === "missing";
    const hoursLeft = remainingMs / (1000 * 60 * 60);
    const urgencyCls = isMissingMode
      ? getDeadlineUrgencyClass(0)
      : getDeadlineUrgencyClass(hoursLeft);
    const courseLabel = formatPrivateCourseName(
      privacy,
      courseShortCode(course.course_code, course.name),
      course.id,
      orderedCourseIds
    );

    return (
      <button
        key={`${course.id}-${a.id}`}
        type="button"
        onClick={(e) => {
          const route = `/courses/${course.id}/assignments/${a.id}`;
          if (e.ctrlKey || e.metaKey) {
            authApi.openAppWindow(route, a.name).catch(() => {});
          } else {
            navigate(route);
          }
        }}
        title="Click to open · Ctrl+Click for new window"
        className="linear-row min-h-[50px] py-2"
      >
        <CourseGlyph
          code={privacy.enabled && privacy.blurCourses ? "C" : course.course_code}
          name={courseLabel}
          color={color}
          size={20}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium text-canvas-text">
            {a.name}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] text-canvas-secondary tabular-nums">
            <span className="truncate">{courseLabel}</span>
            {a.due_at && <span>{format(new Date(a.due_at), "h:mm a")}</span>}
            {a.points_possible != null && <span>{a.points_possible} {a.points_possible === 1 ? "pt" : "pts"}</span>}
          </div>
        </div>
        <div className="r-right">
          {isMissingMode && submissionClosedReason(a) && (
            <span className="text-[12.5px] text-canvas-secondary">No longer accepts work</span>
          )}
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12.5px] font-semibold tabular-nums ${urgencyCls}`}
          >
            {isMissingMode ? <AlertCircle size={12} /> : <Clock size={12} />}
            <span>{countdown}</span>
          </span>
        </div>
      </button>
    );
  };

  /** Rows arrive sorted by date, so each day is one consecutive run. */
  const renderDatedRows = (rows: DeadlineRow[]) => {
    const days: Array<{ key: string; date: Date | null; rows: DeadlineRow[] }> = [];
    for (const row of rows) {
      const date = row.dueMs > 0 ? new Date(row.dueMs) : null;
      const key = date ? format(date, "yyyy-MM-dd") : "none";
      const last = days[days.length - 1];
      if (last?.key === key) last.rows.push(row);
      else days.push({ key, date, rows: [row] });
    }
    return (
      <MarginSheet>
        {days.map((day) => (
          <MarginGroup
            key={day.key}
            label={
              !day.date
                ? "No date"
                : isToday(day.date)
                  ? "Today"
                  : isTomorrow(day.date)
                    ? "Tomorrow"
                    : format(day.date, "EEE")
            }
            note={day.date ? format(day.date, "MMM d") : undefined}
            tone={day.date && isToday(day.date) ? "today" : undefined}
          >
            {day.rows.map(renderDeadlineRow)}
          </MarginGroup>
        ))}
      </MarginSheet>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {!embedded && <PageHeader title="Deadlines" />}

      <div className="linear-fstrip justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            ariaLabel="Deadline view"
            value={viewMode}
            onChange={setViewMode}
            items={[
              {
                id: "upcoming",
                label: "Upcoming",
                badge: upcomingRows.length,
              },
              {
                id: "missing",
                label: "Missing",
                badge: missingRows.length,
                badgeClassName:
                  missingRows.length > 0
                    ? "font-semibold text-[var(--status-urgent-text)]"
                    : "text-canvas-secondary",
              },
            ]}
          />
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
            <Search size={13} className="text-canvas-muted" />
            <input
              aria-label="Search deadlines"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                viewMode === "upcoming"
                  ? "Search upcoming deadlines…"
                  : "Search missing assignments…"
              }
              className="w-40 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-52"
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
          <select
            aria-label="Filter by course"
            value={courseFilter === "all" ? "all" : String(courseFilter)}
            onChange={(e) =>
              setCourseFilter(
                e.target.value === "all" ? "all" : Number(e.target.value)
              )
            }
            className="linear-input max-w-[220px] py-1 text-[12.5px]"
          >
            <option value="all">All courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {formatPrivateCourseName(
                  privacy,
                  c.course_code ? `${c.course_code} — ${c.name}` : c.name,
                  c.id,
                  orderedCourseIds
                )}
              </option>
            ))}
          </select>
        </div>
        <span className="shrink-0 tabular-nums">
          {filtered.length}{" "}
          {viewMode === "upcoming"
            ? `upcoming ${filtered.length === 1 ? "deadline" : "deadlines"}`
            : `missing ${filtered.length === 1 ? "assignment" : "assignments"}`}
        </span>
      </div>

      {/* Truthful Coverage Status Banner */}
      {coverage.kind === "partial_loading" && (
        <div
          role="status"
          className="border-b border-canvas-border bg-[var(--bg-pill)] px-4 py-1.5 text-[12px] text-canvas-secondary tabular-nums"
        >
          Checking {coverage.resolved} of {coverage.total} courses…
        </div>
      )}
      {coverage.kind === "partial_error" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-progress-border,rgba(146,84,0,0.36))] bg-[var(--status-progress-bg,rgba(146,84,0,0.09))] px-4 py-2 text-[12px] text-[var(--status-progress-text,#925400)]"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle size={13} className="shrink-0" />
            <span>
              {coverage.resolved} of {coverage.total} courses checked.{" "}
              {coverage.failed} unavailable
              {coverage.failedItems.length > 0
                ? ` (${coverage.failedItems.map((f) => f.label).join(", ")})`
                : ""}
              .
            </span>
          </span>
          <button
            type="button"
            onClick={retryFailed}
            className="inline-flex items-center gap-1 rounded border border-current/35 px-2 py-0.5 text-[11.5px] font-medium hover:opacity-85"
          >
            <RefreshCw size={11} />
            <span>Retry failed</span>
          </button>
        </div>
      )}
      {coverage.kind === "stale_cached" && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--bg-pill)] px-4 py-2 text-[12px] text-canvas-secondary"
        >
          <span className="flex items-center gap-1.5">
            <WifiOff size={13} className="shrink-0 text-[var(--status-progress-text,#925400)]" />
            <span>
              Showing cached deadlines
              {coverage.oldestUpdatedAt
                ? ` (updated ${formatRelativeCompact(new Date(coverage.oldestUpdatedAt).toISOString())})`
                : ""}
              .
            </span>
          </span>
          <button
            type="button"
            onClick={retryFailed}
            className="linear-ghost-btn bordered h-[22px] px-2 text-[11px]"
          >
            Retry
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {coverage.kind === "pending" ? (
          <div className="space-y-2">
            {coverage.total > 0 && (
              <p className="px-4 pt-3 text-[12px] text-canvas-muted tabular-nums">
                Checking {coverage.resolved} of {coverage.total} courses…
              </p>
            )}
            <ListSkeleton rows={8} />
          </div>
        ) : coverage.kind === "error" ? (
          <div className="p-6">
            <ErrorBanner
              error={
                coursesQ.isError
                  ? coursesQ.error
                  : "Unable to load deadlines for the selected courses."
              }
              onRetry={retryFailed}
            />
          </div>
        ) : filtered.length === 0 && coverage.kind === "filtered_empty" ? (
          <EmptyState
            icon={<Clock size={26} />}
            title="No matches for these filters"
            description={
              viewMode === "upcoming"
                ? "No upcoming assignments match your current search or course selection."
                : "No missing assignments match your current search or course selection."
            }
            action={
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setCourseFilter("all");
                }}
                className="linear-ghost-btn bordered"
              >
                Clear filters
              </button>
            }
          />
        ) : filtered.length === 0 && coverage.canShowAllClear ? (
          <EmptyState
            icon={viewMode === "missing" ? <AlertCircle size={26} /> : <Clock size={26} />}
            title={
              viewMode === "upcoming"
                ? "No upcoming deadlines"
                : "No missing assignments"
            }
            description={
              viewMode === "upcoming"
                ? "You have no open upcoming assignments right now."
                : "All past-due assignments across your active courses are submitted or excused."
            }
          />
        ) : filtered.length === 0 && coverage.pending > 0 ? (
          <ListSkeleton rows={8} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Deadlines could not be fully checked"
            description="Retry the unavailable courses to confirm whether anything is due."
            action={
              <button
                type="button"
                onClick={retryFailed}
                className="linear-ghost-btn bordered"
              >
                Retry failed courses
              </button>
            }
          />
        ) : viewMode === "upcoming" ? (
          upcomingGroups.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <div className="linear-group-head gap-2">
                {group.dotColor && (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: group.dotColor }}
                  />
                )}
                <span className="font-medium text-canvas-text">{group.label}</span>
                <span className="gh-count">{group.rows.length}</span>
              </div>
              {renderDatedRows(group.rows)}
            </section>
          ))
        ) : (
          renderDatedRows(filtered)
        )}
      </div>
    </div>
  );
};
