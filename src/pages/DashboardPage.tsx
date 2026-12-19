import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FolderOpen,
  Megaphone,
  MessageSquare,
  Plus,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { fallbackCourseColor, formatDateShort } from "@/lib/format";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<"cards" | "planner">("cards");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteDetails, setNoteDetails] = useState("");
  const [noteDate, setNoteDate] = useState(() => new Date().toISOString().slice(0, 10));

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

  const colorsQ = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const todoQ = useQuery({
    queryKey: ["todo"],
    queryFn: () => canvasApi.getTodo(),
  });

  const missingQ = useQuery({
    queryKey: ["missing-submissions"],
    queryFn: () => canvasApi.getMissingSubmissions(),
  });

  const upcomingQ = useQuery({
    queryKey: ["upcoming-events"],
    queryFn: () => canvasApi.getUpcomingEvents(),
  });

  const plannerRange = useMemo(() => {
    const start = new Date();
    start.setDate(start.getDate() - 2);
    const end = new Date();
    end.setDate(end.getDate() + 14);
    return {
      start: start.toISOString(),
      end: end.toISOString(),
    };
  }, []);

  const plannerQ = useQuery({
    queryKey: ["planner", plannerRange.start.slice(0, 10)],
    queryFn: () => canvasApi.getPlannerItems(plannerRange.start, plannerRange.end),
    enabled: viewMode === "planner",
  });

  const overrideMutation = useMutation({
    mutationFn: ({ type, id, done }: { type: string; id: number; done: boolean }) =>
      canvasApi.setPlannerOverride(type, id, done),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["planner"] }),
  });

  const noteMutation = useMutation({
    mutationFn: () =>
      canvasApi.createPlannerNote(noteTitle, noteDetails, `${noteDate}T23:59:00Z`),
    onSuccess: () => {
      setNoteOpen(false);
      setNoteTitle("");
      setNoteDetails("");
      queryClient.invalidateQueries({ queryKey: ["planner"] });
    },
  });

  const colors = colorsQ.data?.custom_colors ?? {};
  const courses = coursesQ.data ?? [];

  if (coursesQ.isLoading) return <Spinner label="Loading your Canvas dashboard..." />;
  if (coursesQ.isError) return <div className="p-6"><ErrorBanner error={coursesQ.error} onRetry={() => coursesQ.refetch()} /></div>;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6 p-6 lg:flex-row">
      {/* Main Column */}
      <div className="min-w-0 flex-1">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
            <p className="text-xs text-canvas-muted">
              {courses.length} active course{courses.length === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-canvas-border bg-canvas-surface p-0.5 text-xs">
              <button
                onClick={() => setViewMode("cards")}
                className={`rounded-md px-3 py-1.5 font-medium transition ${
                  viewMode === "cards"
                    ? "bg-canvas-primary text-white"
                    : "text-canvas-muted hover:text-canvas-text"
                }`}
              >
                Card View
              </button>
              <button
                onClick={() => setViewMode("planner")}
                className={`rounded-md px-3 py-1.5 font-medium transition ${
                  viewMode === "planner"
                    ? "bg-canvas-primary text-white"
                    : "text-canvas-muted hover:text-canvas-text"
                }`}
              >
                Planner View
              </button>
            </div>
            {viewMode === "planner" && (
              <button
                onClick={() => setNoteOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-canvas-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-canvas-primary-hover"
              >
                <Plus size={14} /> Note
              </button>
            )}
          </div>
        </div>

        {viewMode === "cards" ? (
          courses.length === 0 ? (
            <EmptyState
              title="No active courses"
              description="Courses you are enrolled in on Canvas will appear here."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {courses.map((course) => {
                const color =
                  colors[`course_${course.id}`] ?? fallbackCourseColor(course.id);
                const studentEnrollment = course.enrollments?.find(
                  (e) => e.type === "student" || e.computed_current_score !== undefined
                );
                const score =
                  studentEnrollment?.computed_current_score ??
                  studentEnrollment?.current_score;
                const grade =
                  studentEnrollment?.computed_current_grade ??
                  studentEnrollment?.current_grade;

                return (
                  <div
                    key={course.id}
                    className="group flex flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface shadow-xs transition hover:border-canvas-primary/40 hover:shadow-md"
                  >
                    <button
                      onClick={() => navigate(`/courses/${course.id}`)}
                      className="relative h-28 w-full overflow-hidden text-left"
                      style={{ backgroundColor: color }}
                    >
                      {course.image_download_url && (
                        <img
                          src={course.image_download_url}
                          alt=""
                          className="h-full w-full object-cover opacity-80 transition group-hover:scale-105"
                        />
                      )}
                      {(score !== null && score !== undefined) || grade ? (
                        <span className="absolute right-3 top-3 rounded-full bg-white/95 px-2.5 py-1 text-xs font-bold text-gray-900 shadow-sm">
                          {grade ? `${grade} ` : ""}
                          {score !== null && score !== undefined ? `${score.toFixed(1)}%` : ""}
                        </span>
                      ) : null}
                    </button>

                    <div className="flex flex-1 flex-col p-4">
                      <button
                        onClick={() => navigate(`/courses/${course.id}`)}
                        className="text-left"
                      >
                        <h3
                          className="line-clamp-2 text-sm font-bold leading-snug transition group-hover:underline"
                          style={{ color }}
                        >
                          {course.name}
                        </h3>
                        <p className="mt-0.5 truncate text-xs text-canvas-muted">
                          {course.course_code}
                          {course.term?.name ? ` • ${course.term.name}` : ""}
                        </p>
                      </button>

                      <div className="mt-4 flex items-center gap-1 border-t border-canvas-border pt-3 text-canvas-muted">
                        <button
                          title="Announcements"
                          onClick={() => navigate(`/courses/${course.id}/announcements`)}
                          className="rounded-md p-1.5 hover:bg-canvas-surface-alt hover:text-canvas-text"
                        >
                          <Megaphone size={16} />
                        </button>
                        <button
                          title="Assignments"
                          onClick={() => navigate(`/courses/${course.id}/assignments`)}
                          className="rounded-md p-1.5 hover:bg-canvas-surface-alt hover:text-canvas-text"
                        >
                          <ClipboardList size={16} />
                        </button>
                        <button
                          title="Discussions"
                          onClick={() => navigate(`/courses/${course.id}/discussions`)}
                          className="rounded-md p-1.5 hover:bg-canvas-surface-alt hover:text-canvas-text"
                        >
                          <MessageSquare size={16} />
                        </button>
                        <button
                          title="Files"
                          onClick={() => navigate(`/courses/${course.id}/files`)}
                          className="rounded-md p-1.5 hover:bg-canvas-surface-alt hover:text-canvas-text"
                        >
                          <FolderOpen size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-3">
            {plannerQ.isLoading && <Spinner label="Loading planner items..." />}
            {plannerQ.isError && <ErrorBanner error={plannerQ.error} />}
            {plannerQ.data && plannerQ.data.length === 0 && (
              <EmptyState
                title="Nothing planned"
                description="No assignments, quizzes, or notes in this 2-week window."
              />
            )}
            {plannerQ.data?.map((item) => {
              const title = item.plannable.title ?? item.plannable.name ?? "Item";
              const done =
                item.planner_override?.marked_complete ||
                (item.submissions && item.submissions.submitted) ||
                false;
              const date =
                item.plannable_date ?? item.plannable.due_at ?? item.plannable.todo_date;
              const canOpen =
                item.course_id &&
                (item.plannable_type === "assignment" || item.plannable_type === "quiz");

              return (
                <div
                  key={`${item.plannable_type}-${item.plannable_id}`}
                  className="flex items-start gap-3 rounded-xl border border-canvas-border bg-canvas-surface p-3.5"
                >
                  <button
                    onClick={() =>
                      overrideMutation.mutate({
                        type: item.plannable_type,
                        id: item.plannable_id,
                        done: !done,
                      })
                    }
                    className={`mt-0.5 transition ${
                      done ? "text-emerald-600" : "text-canvas-muted hover:text-canvas-primary"
                    }`}
                  >
                    <CheckCircle2 size={18} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button
                      onClick={() => {
                        if (canOpen) {
                          const target =
                            item.plannable_type === "quiz"
                              ? `/courses/${item.course_id}/quizzes/${item.plannable_id}`
                              : `/courses/${item.course_id}/assignments/${item.plannable_id}`;
                          navigate(target);
                        }
                      }}
                      className={`text-left text-sm font-semibold ${
                        done ? "text-canvas-muted line-through" : "text-canvas-text hover:underline"
                      }`}
                    >
                      {title}
                    </button>
                    <div className="mt-0.5 text-xs text-canvas-muted">
                      {item.context_name ?? item.plannable_type} • {formatDateShort(date)}
                      {item.plannable.points_possible
                        ? ` • ${item.plannable.points_possible} pts`
                        : ""}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right Sidebar */}
      <aside className="w-full shrink-0 space-y-5 lg:w-80">
        {/* To-Do */}
        <section className="rounded-xl border border-canvas-border bg-canvas-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
            <ClipboardList size={16} className="text-canvas-primary" />
            To Do
          </h2>
          {todoQ.isLoading ? (
            <Spinner />
          ) : (todoQ.data ?? []).length === 0 ? (
            <p className="text-xs text-canvas-muted">Nothing on your To-Do list.</p>
          ) : (
            <div className="space-y-2.5">
              {(todoQ.data ?? []).slice(0, 7).map((item, idx) => (
                <button
                  key={`${item.assignment?.id ?? idx}`}
                  onClick={() => {
                    if (item.assignment && item.course_id) {
                      navigate(`/courses/${item.course_id}/assignments/${item.assignment.id}`);
                    }
                  }}
                  className="block w-full rounded-lg p-2 text-left transition hover:bg-canvas-surface-alt"
                >
                  <div className="line-clamp-1 text-xs font-semibold text-canvas-text">
                    {item.assignment?.name ?? item.type}
                  </div>
                  <div className="mt-0.5 text-[11px] text-canvas-muted">
                    {item.context_name} • {formatDateShort(item.assignment?.due_at)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Missing Submissions */}
        {(missingQ.data ?? []).length > 0 && (
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-amber-800 dark:text-amber-300">
              <AlertTriangle size={16} />
              Missing ({missingQ.data!.length})
            </h2>
            <div className="space-y-2">
              {missingQ.data!.slice(0, 5).map((a) => (
                <button
                  key={a.id}
                  onClick={() => navigate(`/courses/${a.course_id}/assignments/${a.id}`)}
                  className="block w-full rounded-lg p-1.5 text-left text-xs hover:bg-amber-100/70 dark:hover:bg-amber-900/30"
                >
                  <div className="font-semibold text-amber-900 dark:text-amber-200">{a.name}</div>
                  <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                    Due {formatDateShort(a.due_at)}
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Coming Up */}
        <section className="rounded-xl border border-canvas-border bg-canvas-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
            <CalendarClock size={16} className="text-blue-600 dark:text-blue-400" />
            Coming Up
          </h2>
          {upcomingQ.isLoading ? (
            <Spinner />
          ) : (upcomingQ.data ?? []).length === 0 ? (
            <p className="text-xs text-canvas-muted">Nothing coming up in the next week.</p>
          ) : (
            <div className="space-y-2.5">
              {(upcomingQ.data ?? []).slice(0, 6).map((ev) => (
                <button
                  key={String(ev.id)}
                  onClick={() => {
                    if (ev.assignment) {
                      navigate(`/courses/${ev.assignment.course_id}/assignments/${ev.assignment.id}`);
                    } else {
                      navigate("/calendar");
                    }
                  }}
                  className="block w-full rounded-lg p-2 text-left transition hover:bg-canvas-surface-alt"
                >
                  <div className="line-clamp-1 text-xs font-semibold text-canvas-text">
                    {ev.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-canvas-muted">
                    {ev.context_name ?? "Event"} • {formatDateShort(ev.start_at)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </aside>

      {/* Add Planner Note Modal */}
      {noteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setNoteOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold">New Planner Note</h3>
            <div className="mt-4 space-y-3">
              <input
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note title"
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <input
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <textarea
                value={noteDetails}
                onChange={(e) => setNoteDetails(e.target.value)}
                placeholder="Details (optional)"
                rows={3}
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setNoteOpen(false)}
                className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                disabled={!noteTitle.trim() || noteMutation.isPending}
                onClick={() => noteMutation.mutate()}
                className="rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                Save Note
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
