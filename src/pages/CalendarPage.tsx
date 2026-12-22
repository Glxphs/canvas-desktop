import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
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
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  MapPin,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { fallbackCourseColor, formatDateShort, formatDateTime } from "@/lib/format";
import { generateIcsCalendar } from "@/lib/localData";
import { formatPrivateCourseName } from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import type { CanvasCalendarEvent } from "@/types/canvas";
import { AppDialog, ConfirmDialog } from "@/components/common/AppDialog";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  CalendarGridSkeleton,
  EmptyState,
  ErrorBanner,
  InlineFeedback,
  ListSkeleton,
} from "@/components/common/StateViews";

type CalendarViewMode = "month" | "agenda";

export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const userId = useAppStore((s) => s.activeAccount?.user_id);
  const privacy = useAppStore((s) => s.privacy);

  const [currentMonth, setCurrentMonth] = useState(() => new Date());
  const view: CalendarViewMode =
    searchParams.get("view") === "agenda" ? "agenda" : "month";
  const setView = (next: CalendarViewMode) => {
    setSearchParams(next === "month" ? {} : { view: next });
  };
  const [hiddenContexts, setHiddenContexts] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterSearch, setFilterSearch] = useState("");

  // Event detail & day overflow dialogs
  const [selectedEvent, setSelectedEvent] = useState<CanvasCalendarEvent | null>(null);
  const [dayOverflow, setDayOverflow] = useState<{
    date: Date;
    events: CanvasCalendarEvent[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CanvasCalendarEvent | null>(null);

  // Create Event modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [startTime, setStartTime] = useState("10:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<{
    status: "idle" | "success" | "error";
    message: string | null;
  }>({ status: "idle", message: null });

  // Reset filters and open dialogs on account change
  useEffect(() => {
    setHiddenContexts(new Set());
    setSelectedEvent(null);
    setDayOverflow(null);
    setDeleteTarget(null);
    setFiltersOpen(false);
    setCreateOpen(false);
  }, [accountId]);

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

  const rangeStart = startOfWeek(startOfMonth(currentMonth));
  const rangeEnd = endOfWeek(endOfMonth(currentMonth));

  const contextCodes = useMemo(() => {
    const codes = courses.map((c) => `course_${c.id}`);
    if (userId) codes.unshift(`user_${userId}`);
    return codes;
  }, [courses, userId]);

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
    retry: false,
    mutationFn: () =>
      canvasApi.createCalendarEvent({
        context_code: `user_${userId}`,
        title: title.trim(),
        start_at: new Date(`${date}T${startTime}:00`).toISOString(),
        location_name: location || undefined,
        description: description || undefined,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setTitle("");
      setLocation("");
      setDescription("");
      setCreateError(null);
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : String(err));
    },
  });

  const deleteMutation = useMutation({
    retry: false,
    mutationFn: (id: number | string) => canvasApi.deleteCalendarEvent(id),
    onSuccess: () => {
      setDeleteTarget(null);
      setSelectedEvent(null);
      setDeleteError(null);
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
    },
    onError: (err) => {
      setDeleteError(err instanceof Error ? err.message : String(err));
    },
  });

  const customColors = colorsQ.data?.custom_colors ?? {};
  const getColor = (ctx?: string) => {
    if (!ctx) return "#6b7280";
    if (customColors[ctx]) return customColors[ctx];
    const id = parseInt(ctx.replace(/\D+/g, ""), 10);
    return Number.isFinite(id) ? fallbackCourseColor(id) : "#6b7280";
  };

  const contextLabel = (ev: CanvasCalendarEvent) =>
    calendarEntries.find((e) => e.code === ev.context_code)?.label ?? ev.context_name ?? "Canvas";

  const allEvents = eventsQ.data ?? [];
  const visibleEvents = allEvents.filter(
    (e) => !e.context_code || !hiddenContexts.has(e.context_code)
  );

  const visibleCalendarsCount = contextCodes.filter(
    (code) => !hiddenContexts.has(code)
  ).length;

  const days = eachDayOfInterval({ start: rangeStart, end: rangeEnd });

  const toggleContext = (code: string) => {
    setHiddenContexts((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const selectAllCalendars = () => setHiddenContexts(new Set());
  const selectNoCalendars = () => setHiddenContexts(new Set(contextCodes));

  const calendarEntries = useMemo(() => {
    const entries: Array<{ code: string; label: string; isPersonal?: boolean }> = [];
    if (userId) {
      entries.push({ code: `user_${userId}`, label: "Personal", isPersonal: true });
    }
    for (const c of courses) {
      entries.push({
        code: `course_${c.id}`,
        label: formatPrivateCourseName(
          privacy,
          c.course_code ?? c.name,
          c.id,
          orderedCourseIds
        ),
      });
    }
    return entries;
  }, [courses, orderedCourseIds, privacy, userId]);

  const filteredCalendarEntries = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();
    if (!q) return calendarEntries;
    return calendarEntries.filter((e) => e.label.toLowerCase().includes(q));
  }, [calendarEntries, filterSearch]);

  const handleEventClick = (ev: CanvasCalendarEvent) => {
    if (ev.assignment) {
      navigate(
        `/courses/${ev.assignment.course_id}/assignments/${ev.assignment.id}`
      );
      return;
    }
    setSelectedEvent(ev);
  };

  const handleExportIcs = async () => {
    if (visibleEvents.length === 0) return;
    setExportState({ status: "idle", message: null });
    const ics = generateIcsCalendar(
      visibleEvents,
      `Canvas ${format(currentMonth, "MMMM yyyy")}`
    );
    const defaultName = `canvas-${format(currentMonth, "yyyy-MM")}.ics`;
    try {
      const dest = await saveFileDialog({
        defaultPath: defaultName,
        filters: [{ name: "iCalendar", extensions: ["ics"] }],
      });
      if (!dest) {
        setExportState({ status: "idle", message: "Export cancelled." });
        return;
      }
      await canvasApi.writeTextFile(dest, ics);
      setExportState({
        status: "success",
        message: `Exported ${visibleEvents.length} ${visibleEvents.length === 1 ? "event" : "events"}.`,
      });
      window.setTimeout(
        () => setExportState({ status: "idle", message: null }),
        3500
      );
    } catch (err) {
      setExportState({
        status: "error",
        message: `Export failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const renderFilterControls = (includeSearch: boolean) => (
    <div className="space-y-3">
      {includeSearch && (
        <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
          <Search size={12} className="shrink-0 text-canvas-muted" />
          <input
            data-dialog-initial-focus
            value={filterSearch}
            onChange={(e) => setFilterSearch(e.target.value)}
            placeholder="Filter calendars…"
            aria-label="Filter calendars"
            className="w-full bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
          />
          {filterSearch && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setFilterSearch("")}
              className="shrink-0 text-canvas-muted hover:text-canvas-text"
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <button
          type="button"
          onClick={selectAllCalendars}
          className="linear-ghost-btn bordered h-[22px] px-2 text-[11px]"
        >
          All
        </button>
        <button
          type="button"
          onClick={selectNoCalendars}
          className="linear-ghost-btn bordered h-[22px] px-2 text-[11px]"
        >
          None
        </button>
        {hiddenContexts.size > 0 && (
          <button
            type="button"
            onClick={selectAllCalendars}
            className="text-[11px] font-medium text-[var(--accent-text)] hover:underline"
          >
            Reset
          </button>
        )}
        <span className="ml-auto text-[11px] text-canvas-muted tabular-nums">
          {visibleCalendarsCount}/{contextCodes.length}
        </span>
      </div>
      <div className="space-y-1">
        {filteredCalendarEntries.length === 0 ? (
          <p className="py-2 text-center text-[12px] text-canvas-muted">
            No matching calendars
          </p>
        ) : (
          filteredCalendarEntries.map((entry) => (
            <label
              key={entry.code}
              className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12.5px] text-canvas-text hover:bg-[var(--bg-hover)]"
            >
              <input
                type="checkbox"
                checked={!hiddenContexts.has(entry.code)}
                onChange={() => toggleContext(entry.code)}
                className="accent-[var(--accent)]"
              />
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: getColor(entry.code) }}
              />
              <span className={`truncate ${entry.isPersonal ? "font-medium" : "text-canvas-secondary"}`}>
                {entry.label}
              </span>
            </label>
          ))
        )}
      </div>
    </div>
  );

  const filteredToZero = allEvents.length > 0 && visibleEvents.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={format(currentMonth, "MMMM yyyy")}
        tabs={
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setCurrentMonth(subMonths(currentMonth, 1))}
              className="linear-icon-btn"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => setCurrentMonth(new Date())}
              className="linear-ghost-btn bordered px-3 text-[12.5px]"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setCurrentMonth(addMonths(currentMonth, 1))}
              className="linear-icon-btn"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setFiltersOpen(true)}
              className="calendar-filter-trigger linear-ghost-btn bordered"
              aria-label={`Calendars filter (${visibleCalendarsCount} visible)`}
            >
              <Filter size={13} />
              <span className="tabular-nums">Calendars ({visibleCalendarsCount})</span>
            </button>
            <SegmentedTabs
              ariaLabel="Calendar view"
              value={view}
              onChange={setView}
              items={[
                { id: "month", label: "Month" },
                { id: "agenda", label: "Agenda" },
              ]}
            />
            <button
              type="button"
              disabled={visibleEvents.length === 0}
              onClick={handleExportIcs}
              title="Export visible events as .ics calendar file"
              aria-label="Export visible events as .ics calendar file"
              className="calendar-export linear-ghost-btn bordered"
            >
              <Download size={13} />
              <span className="btn-label">Export .ics</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setCreateOpen(true);
              }}
              className="linear-primary-btn"
            >
              <Plus size={14} />
              <span>Event</span>
            </button>
          </>
        }
      />

      {exportState.message && (
        <div className="border-b border-canvas-border px-4 py-1.5">
          <InlineFeedback
            status={exportState.status === "error" ? "error" : exportState.status === "success" ? "success" : "idle"}
            message={exportState.message}
            onDismiss={() => setExportState({ status: "idle", message: null })}
          />
          {exportState.status === "idle" && (
            <span className="text-[12px] text-canvas-muted">{exportState.message}</span>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-row">
        {/* Main Calendar / Agenda */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto overscroll-contain">
          {eventsQ.isError && (
            <div className="p-4">
              <ErrorBanner error={eventsQ.error} onRetry={() => eventsQ.refetch()} />
            </div>
          )}

          {eventsQ.isLoading ? (
            view === "month" ? (
              <CalendarGridSkeleton />
            ) : (
              <ListSkeleton rows={8} />
            )
          ) : filteredToZero ? (
            <EmptyState
              title="All events are hidden by your calendar filters"
              description={`This month has ${allEvents.length} ${allEvents.length === 1 ? "event" : "events"}, but none in the calendars you’ve selected.`}
              action={
                <button
                  type="button"
                  onClick={selectAllCalendars}
                  className="linear-ghost-btn bordered"
                >
                  Show all calendars
                </button>
              }
            />
          ) : view === "month" ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="grid grid-cols-7 border-b border-canvas-border bg-[var(--bg-group-head)] text-center text-[12.5px] font-semibold text-canvas-muted">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div
                    key={d}
                    className="min-w-0 truncate border-r border-canvas-border py-1.5 last:border-r-0"
                  >
                    <span className="hidden sm:inline">{d}</span>
                    <span className="sm:hidden">{d.slice(0, 2)}</span>
                  </div>
                ))}
              </div>
              <div className="grid flex-1 grid-cols-7">
                {days.map((day, idx) => {
                  const dayEvents = visibleEvents.filter(
                    (e) => e.start_at && isSameDay(parseISO(e.start_at), day)
                  );
                  const today = isSameDay(day, new Date());
                  const inMonth = isSameMonth(day, currentMonth);
                  const isLastCol = idx % 7 === 6;

                  return (
                    <div
                      key={day.toISOString()}
                      className={`min-h-[82px] min-w-0 border-b border-canvas-border p-1 sm:min-h-[96px] sm:p-1.5 ${
                        isLastCol ? "" : "border-r"
                      } ${
                        inMonth
                          ? "bg-[var(--bg-main)]"
                          : "bg-[var(--bg-pill)] text-canvas-muted"
                      }`}
                    >
                      <div className="mb-1 flex justify-end">
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium tabular-nums sm:h-6 sm:w-6 sm:text-[12px] ${
                            today
                              ? "bg-[var(--accent)] font-semibold text-white"
                              : inMonth
                                ? "text-canvas-secondary"
                                : "text-canvas-muted"
                          }`}
                        >
                          {format(day, "d")}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {dayEvents.slice(0, 3).map((ev) => (
                          <button
                            key={String(ev.id)}
                            type="button"
                            onClick={() => handleEventClick(ev)}
                            className="calendar-chip"
                            style={{ "--chip": getColor(ev.context_code) } as React.CSSProperties}
                            title={`${ev.title} (${formatDateShort(ev.start_at)})`}
                          >
                            <span className="calendar-chip-dot" aria-hidden="true" />
                            <span className="line-clamp-2">{ev.title}</span>
                          </button>
                        ))}
                        {dayEvents.length > 3 && (
                          <button
                            type="button"
                            aria-label={`Show all ${dayEvents.length} events on ${format(day, "MMMM d")}`}
                            onClick={() => setDayOverflow({ date: day, events: dayEvents })}
                            className="w-full rounded px-1 py-0.5 text-left text-[12px] font-medium text-[var(--accent-text)] tabular-nums hover:bg-[var(--bg-hover)] hover:underline"
                          >
                            +{dayEvents.length - 3} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : visibleEvents.length === 0 ? (
            <EmptyState
              title="No events this month"
              description="There are no assignments or calendar events scheduled for this month."
            />
          ) : (
            <div>
              <div className="linear-fstrip">
                <span className="tabular-nums">
                  {visibleEvents.length} {visibleEvents.length === 1 ? "event" : "events"}
                </span>
                <span>·</span>
                <span>{format(currentMonth, "MMMM yyyy")}</span>
              </div>
              {visibleEvents.map((ev) => (
                <div key={String(ev.id)} className="linear-row min-h-[44px] py-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: getColor(ev.context_code) }}
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => handleEventClick(ev)}
                      className="truncate text-left text-[13.5px] font-medium text-canvas-text hover:underline"
                    >
                      {ev.title}
                    </button>
                    <div className="text-[12px] text-canvas-muted">
                      {contextLabel(ev)}
                      {ev.location_name ? ` · ${ev.location_name}` : ""}
                    </div>
                  </div>
                  <span className="r-date min-w-[100px]">
                    {formatDateShort(ev.start_at)}
                  </span>
                  {ev.context_code === `user_${userId}` && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(ev);
                      }}
                      className="linear-icon-btn hover:text-[var(--status-urgent-text,var(--status-urgent))]"
                      title="Delete event"
                      aria-label={`Delete ${ev.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Wide-mode bounded Course Filter Rail */}
        <aside className="calendar-rail" aria-label="Calendar filters">
          <h2 className="mb-2.5 text-[12.5px] font-semibold text-canvas-muted">
            Calendars
          </h2>
          {renderFilterControls(courses.length > 6)}
        </aside>
      </div>

      {/* Compact-mode Calendars Filter Dialog */}
      <AppDialog
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={`Calendars (${visibleCalendarsCount})`}
        description="Choose which course and personal calendars are shown."
        size="sm"
        footer={
          <button
            type="button"
            onClick={() => setFiltersOpen(false)}
            className="linear-primary-btn"
          >
            Done
          </button>
        }
      >
        {renderFilterControls(true)}
      </AppDialog>

      {/* Day Overflow Events Dialog (+N more) */}
      <AppDialog
        open={dayOverflow !== null}
        onClose={() => setDayOverflow(null)}
        title={dayOverflow ? format(dayOverflow.date, "EEEE, MMMM d") : "Events"}
        description={
          dayOverflow ? `${dayOverflow.events.length} visible events` : undefined
        }
        size="md"
      >
        {dayOverflow && (
          <div className="divide-y divide-canvas-border">
            {dayOverflow.events.map((ev) => (
              <button
                key={String(ev.id)}
                type="button"
                onClick={() => {
                  setDayOverflow(null);
                  handleEventClick(ev);
                }}
                className="flex w-full items-start gap-2.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
              >
                <span
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: getColor(ev.context_code) }}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-canvas-text">
                    {ev.title}
                  </div>
                  <div className="mt-0.5 text-[12px] text-canvas-muted">
                    {contextLabel(ev)}
                    {ev.start_at ? ` · ${formatDateShort(ev.start_at)}` : ""}
                    {ev.location_name ? ` · ${ev.location_name}` : ""}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </AppDialog>

      {/* Ordinary Event Details Dialog */}
      <AppDialog
        open={selectedEvent !== null}
        onClose={() => setSelectedEvent(null)}
        title={selectedEvent?.title ?? "Event"}
        description={selectedEvent ? contextLabel(selectedEvent) : undefined}
        size="md"
        footer={
          <>
            {selectedEvent?.context_code === `user_${userId}` && (
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteTarget(selectedEvent);
                }}
                className="linear-ghost-btn bordered mr-auto text-[var(--status-urgent-text,var(--status-urgent))]"
              >
                <Trash2 size={13} />
                <span>Delete event</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedEvent(null)}
              className="linear-primary-btn"
            >
              Close
            </button>
          </>
        }
      >
        {selectedEvent && (
          <div className="space-y-3 text-[13px]">
            <div className="space-y-1 text-canvas-secondary">
              <div>
                <strong>When:</strong> {formatDateTime(selectedEvent.start_at)}
                {selectedEvent.end_at &&
                selectedEvent.start_at &&
                selectedEvent.end_at !== selectedEvent.start_at
                  ? ` – ${
                      isSameDay(new Date(selectedEvent.start_at), new Date(selectedEvent.end_at))
                        ? format(new Date(selectedEvent.end_at), "h:mm a")
                        : formatDateTime(selectedEvent.end_at)
                    }`
                  : ""}
              </div>
              {selectedEvent.location_name && (
                <div className="flex items-center gap-1.5">
                  <MapPin size={13} className="text-canvas-muted" />
                  <span>{selectedEvent.location_name}</span>
                </div>
              )}
            </div>
            {selectedEvent.description && (
              <div className="border-t border-canvas-border pt-3">
                <CanvasHtmlRenderer html={selectedEvent.description} />
              </div>
            )}
          </div>
        )}
      </AppDialog>

      {/* Create Event Dialog */}
      <AppDialog
        open={createOpen}
        onClose={() => {
          if (!createMutation.isPending) setCreateOpen(false);
        }}
        title="New personal event"
        size="md"
        preventBackdropClose={Boolean(title.trim() || description.trim() || location.trim())}
        footer={
          <>
            <button
              type="button"
              disabled={createMutation.isPending}
              onClick={() => setCreateOpen(false)}
              className="linear-ghost-btn bordered"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!title.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
              className="linear-primary-btn"
            >
              {createMutation.isPending ? "Creating…" : "Create event"}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {createError && (
            <InlineFeedback
              status="error"
              message={createError}
              onDismiss={() => setCreateError(null)}
            />
          )}
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">Title</span>
            <input
              data-dialog-initial-focus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event title"
              className="linear-input w-full"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-canvas-secondary">Date</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="linear-input w-full"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-canvas-secondary">Start time</span>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="linear-input w-full"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">Location (optional)</span>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location"
              className="linear-input w-full"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">Description (optional)</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Description"
              rows={3}
              className="linear-input w-full"
            />
          </label>
        </div>
      </AppDialog>

      {/* Confirm Delete Event */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
        title="Delete personal event?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.title}" from your Canvas calendar? This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        pending={deleteMutation.isPending}
        error={deleteError}
      />
    </div>
  );
};
