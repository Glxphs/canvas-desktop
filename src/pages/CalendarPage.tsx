import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { fallbackCourseColor, formatDateShort } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import { ErrorBanner, Spinner } from "@/components/common/StateViews";

export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useAppStore((s) => s.activeAccount?.user_id);

  const [currentMonth, setCurrentMonth] = useState(() => new Date());
  const [view, setView] = useState<"month" | "agenda">("month");
  const [hiddenContexts, setHiddenContexts] = useState<Set<string>>(new Set());
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [startTime, setStartTime] = useState("10:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });
  const colorsQ = useQuery({
    queryKey: ["colors"],
    queryFn: () => canvasApi.getColors(),
  });

  const rangeStart = startOfWeek(startOfMonth(currentMonth));
  const rangeEnd = endOfWeek(endOfMonth(currentMonth));

  const contextCodes = useMemo(() => {
    const codes = (coursesQ.data ?? []).map((c) => `course_${c.id}`);
    if (userId) codes.unshift(`user_${userId}`);
    return codes;
  }, [coursesQ.data, userId]);

  const eventsQ = useQuery({
    queryKey: ["calendar", format(rangeStart, "yyyy-MM-dd"), contextCodes.join(",")],
    queryFn: async () => {
      if (contextCodes.length === 0) return [];
      const [events, assignments] = await Promise.all([
        canvasApi.getCalendarEvents(
          contextCodes,
          rangeStart.toISOString(),
          rangeEnd.toISOString(),
          "event"
        ),
        canvasApi.getCalendarEvents(
          contextCodes,
          rangeStart.toISOString(),
          rangeEnd.toISOString(),
          "assignment"
        ),
      ]);
      return [...events, ...assignments].sort((a, b) =>
        (a.start_at ?? "").localeCompare(b.start_at ?? "")
      );
    },
    enabled: contextCodes.length > 0,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      canvasApi.createCalendarEvent({
        context_code: `user_${userId}`,
        title,
        start_at: new Date(`${date}T${startTime}:00`).toISOString(),
        location_name: location || undefined,
        description: description || undefined,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setTitle("");
      setLocation("");
      setDescription("");
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number | string) => canvasApi.deleteCalendarEvent(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["calendar"] }),
  });

  const customColors = colorsQ.data?.custom_colors ?? {};
  const getColor = (ctx?: string) => {
    if (!ctx) return "#6b7280";
    if (customColors[ctx]) return customColors[ctx];
    const id = parseInt(ctx.replace(/\D+/g, ""), 10);
    return Number.isFinite(id) ? fallbackCourseColor(id) : "#6b7280";
  };

  const visibleEvents = (eventsQ.data ?? []).filter(
    (e) => !e.context_code || !hiddenContexts.has(e.context_code)
  );

  const days = eachDayOfInterval({ start: rangeStart, end: rangeEnd });

  const toggleContext = (code: string) => {
    setHiddenContexts((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  return (
    <div className="flex h-full flex-col gap-5 p-6 lg:flex-row">
      {/* Main Calendar */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">
              {format(currentMonth, "MMMM yyyy")}
            </h1>
            <button
              onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
              className="rounded-lg border border-canvas-border p-1.5 hover:bg-canvas-surface-alt"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => setCurrentMonth(new Date())}
              className="rounded-lg border border-canvas-border px-2.5 py-1 text-xs font-medium hover:bg-canvas-surface-alt"
            >
              Today
            </button>
            <button
              onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
              className="rounded-lg border border-canvas-border p-1.5 hover:bg-canvas-surface-alt"
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-canvas-border bg-canvas-surface p-0.5 text-xs">
              <button
                onClick={() => setView("month")}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  view === "month" ? "bg-canvas-primary text-white" : "text-canvas-muted"
                }`}
              >
                Month
              </button>
              <button
                onClick={() => setView("agenda")}
                className={`rounded-md px-3 py-1.5 font-medium ${
                  view === "agenda" ? "bg-canvas-primary text-white" : "text-canvas-muted"
                }`}
              >
                Agenda
              </button>
            </div>
            <button
              onClick={() => setCreateOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-canvas-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-canvas-primary-hover"
            >
              <Plus size={14} /> Event
            </button>
          </div>
        </div>

        {eventsQ.isLoading && <Spinner label="Loading calendar events..." />}
        {eventsQ.isError && <ErrorBanner error={eventsQ.error} />}

        {view === "month" ? (
          <div className="flex-1 overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
            <div className="grid grid-cols-7 border-b border-canvas-border bg-canvas-surface-alt text-center text-xs font-semibold text-canvas-muted">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d} className="py-2">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-canvas-border">
              {days.map((day) => {
                const dayEvents = visibleEvents.filter(
                  (e) => e.start_at && isSameDay(parseISO(e.start_at), day)
                );
                const today = isSameDay(day, new Date());
                const inMonth = isSameMonth(day, currentMonth);
                return (
                  <div
                    key={day.toISOString()}
                    className={`min-h-[108px] p-1.5 ${
                      inMonth ? "" : "bg-canvas-surface-alt/50 text-canvas-muted"
                    }`}
                  >
                    <div className="mb-1 flex justify-end">
                      <span
                        className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                          today ? "bg-canvas-primary text-white" : ""
                        }`}
                      >
                        {format(day, "d")}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {dayEvents.slice(0, 3).map((ev) => (
                        <button
                          key={String(ev.id)}
                          onClick={() => {
                            if (ev.assignment) {
                              navigate(
                                `/courses/${ev.assignment.course_id}/assignments/${ev.assignment.id}`
                              );
                            }
                          }}
                          className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] font-medium text-white"
                          style={{ backgroundColor: getColor(ev.context_code) }}
                          title={`${ev.title} (${formatDateShort(ev.start_at)})`}
                        >
                          {ev.title}
                        </button>
                      ))}
                      {dayEvents.length > 3 && (
                        <div className="px-1 text-[10px] text-canvas-muted">
                          +{dayEvents.length - 3} more
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleEvents.length === 0 ? (
              <p className="rounded-xl border border-canvas-border bg-canvas-surface p-8 text-center text-sm text-canvas-muted">
                No events or assignments in this month.
              </p>
            ) : (
              visibleEvents.map((ev) => (
                <div
                  key={String(ev.id)}
                  className="flex items-center justify-between gap-3 rounded-xl border border-canvas-border bg-canvas-surface p-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: getColor(ev.context_code) }}
                    />
                    <div className="min-w-0">
                      <button
                        onClick={() => {
                          if (ev.assignment) {
                            navigate(
                              `/courses/${ev.assignment.course_id}/assignments/${ev.assignment.id}`
                            );
                          }
                        }}
                        className="truncate text-left text-sm font-semibold hover:underline"
                      >
                        {ev.title}
                      </button>
                      <div className="text-xs text-canvas-muted">
                        {formatDateShort(ev.start_at)} • {ev.context_name ?? ev.context_code}
                        {ev.location_name ? ` • ${ev.location_name}` : ""}
                      </div>
                    </div>
                  </div>
                  {ev.context_code === `user_${userId}` && (
                    <button
                      onClick={() => deleteMutation.mutate(ev.id)}
                      className="rounded p-1.5 text-canvas-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                      title="Delete event"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Course Filter Sidebar */}
      <aside className="w-full shrink-0 lg:w-64">
        <div className="rounded-xl border border-canvas-border bg-canvas-surface p-4">
          <h2 className="mb-3 text-sm font-bold">Calendars</h2>
          <div className="space-y-2">
            {userId && (
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={!hiddenContexts.has(`user_${userId}`)}
                  onChange={() => toggleContext(`user_${userId}`)}
                />
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: getColor(`user_${userId}`) }}
                />
                <span className="truncate font-medium">Personal Calendar</span>
              </label>
            )}
            {(coursesQ.data ?? []).map((c) => {
              const code = `course_${c.id}`;
              return (
                <label key={c.id} className="flex cursor-pointer items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={!hiddenContexts.has(code)}
                    onChange={() => toggleContext(code)}
                  />
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: getColor(code) }}
                  />
                  <span className="truncate">{c.course_code ?? c.name}</span>
                </label>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Create Event Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold">New Personal Event</h3>
            <div className="mt-4 space-y-3">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Event title"
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                />
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                />
              </div>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Location (optional)"
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description (optional)"
                rows={3}
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                disabled={!title.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate()}
                className="rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                Create Event
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
