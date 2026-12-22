import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addDays,
  format,
  isSameDay,
  isToday,
  isTomorrow,
  isValid,
  parseISO,
  startOfDay,
  startOfWeek,
} from "date-fns";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  FolderOpen,
  Globe,
  LayoutGrid,
  Layers,
  List,
  PanelLeft,
  PanelRightOpen,
  Pin,
  PinOff,
  GraduationCap,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { canvasApi, NOTIFICATIONS_LIMIT, NOTIFICATIONS_QUERY_KEY, notifApi } from "@/lib/canvasApi";
import { formatPrivateCourseName } from "@/lib/privacy";
import { AppDialog } from "@/components/common/AppDialog";
import { PrivateValue } from "@/components/common/PrivateValue";
import { MarginGroup, MarginSheet } from "@/components/common/MarginSheet";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import {
  fallbackCourseColor,
  formatRelativeCompact,
  getFileDisplayMeta,
} from "@/lib/format";
import {
  clearRecentHistory,
  loadPinnedCourseIds,
  loadRecentHistory,
  restoreRecentHistory,
  savePinnedCourseIds,
  type RecentHistoryItem,
} from "@/lib/localData";
import { FileExtBadge, FileTypeIcon } from "@/components/common/FileTypeIcon";
import {
  CourseGlyph,
  courseShortCode,
} from "@/components/common/LinearGlyphs";
import { stripLeadingCourseCode } from "@/components/layout/CourseSidebar";
import { useShell } from "@/components/layout/ShellContext";
import {
  AgendaSkeleton,
  CourseGridSkeleton,
  EmptyState,
  ErrorBanner,
} from "@/components/common/StateViews";
import { useAppStore } from "@/store/useAppStore";
import type { CanvasAssignment, CanvasCourse, PlannerItem } from "@/types/canvas";

const CARD_FOOTER_LINKS = [
  ["modules", "Modules", Layers],
  ["files", "Files", FolderOpen],
] as const;

function isComplete(item: PlannerItem) {
  return Boolean(
    item.planner_override?.marked_complete ||
      (item.submissions &&
        (item.submissions.submitted || item.submissions.excused))
  );
}

function dateOf(item: PlannerItem) {
  return (
    item.plannable_date || item.plannable.due_at || item.plannable.todo_date
  );
}

function safeParse(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = parseISO(iso);
  return isValid(d) ? d : null;
}

function plannerItemRoute(item: PlannerItem): string | undefined {
  if (!item.course_id) return undefined;
  if (item.plannable_type === "quiz") {
    return `/courses/${item.course_id}/quizzes/${item.plannable_id}`;
  }
  if (item.plannable_type === "assignment") {
    return `/courses/${item.course_id}/assignments/${item.plannable_id}`;
  }
  if (item.plannable_type === "discussion_topic") {
    return `/courses/${item.course_id}/discussions/${item.plannable_id}`;
  }
  return undefined;
}

/** "3h left" for work due later today; nothing once the time has passed. */
function timeLeftToday(d: Date): string | undefined {
  const mins = Math.floor((d.getTime() - Date.now()) / 60_000);
  if (!isToday(d) || mins <= 0) return undefined;
  return mins < 60 ? `${mins}m left` : `${Math.floor(mins / 60)}h left`;
}

function dayLabel(d: Date): string {
  if (isToday(d)) return "Today";
  if (isTomorrow(d)) return "Tomorrow";
  return format(d, "EEE");
}

function AgendaRow({
  title,
  context,
  color,
  to,
  time,
  note,
  tone,
}: {
  title: string;
  context?: string;
  color: string;
  to?: string;
  time?: string;
  note?: string;
  tone?: "urgent" | "soon";
}) {
  const inner = (
    <>
      <span className="agenda-row-title">{title}</span>
      <span className="agenda-row-time">{time}</span>
      <span className="agenda-row-meta">
        <span className="agenda-row-swatch" style={{ background: color }} aria-hidden="true" />
        <span className="truncate">{context}</span>
      </span>
      <span className="agenda-row-note" data-tone={tone}>
        {note}
      </span>
    </>
  );
  return to ? (
    <Link to={to} className="agenda-row">
      {inner}
    </Link>
  ) : (
    <div className="agenda-row">{inner}</div>
  );
}

interface NextUpInfo {
  title: string;
  dueAt?: string | null;
  missing?: boolean;
  to: string;
}

function CourseCard({
  course,
  color,
  nextUp,
  pinned,
  onTogglePin,
  blurGrades,
  blurCourses,
  orderedCourseIds,
}: {
  course: CanvasCourse;
  color: string;
  nextUp?: NextUpInfo;
  pinned?: boolean;
  onTogglePin: (courseId: number) => void;
  blurGrades: boolean;
  blurCourses: boolean;
  orderedCourseIds: number[];
}) {
  const enrollment =
    course.enrollments?.find(
      (e) => e.type === "student" || e.type === "StudentEnrollment"
    ) ?? course.enrollments?.find((e) => e.computed_current_score != null);
  const score = enrollment?.computed_current_score ?? enrollment?.current_score;
  const grade = enrollment?.computed_current_grade ?? enrollment?.current_grade;
  const gradeText = [grade, score != null ? `${score.toFixed(1)}%` : null]
    .filter(Boolean)
    .join(", ");
  const route = `/courses/${course.id}`;
  const displayName = blurCourses
    ? formatPrivateCourseName(
        { enabled: true, hideName: false, blurGrades, blurCourses: true },
        course.name,
        course.id,
        orderedCourseIds
      )
    : course.name;
  const displayCode = blurCourses
    ? displayName
    : courseShortCode(course.course_code, course.name) || course.term?.name || "Course";
  const displayTitle = blurCourses
    ? displayName
    : stripLeadingCourseCode(course.course_code, course.name) || course.name;

  return (
    <article className="canvas-course-card group">
      <div className="canvas-course-card-body">
        <div className="flex items-center justify-between gap-2">
          <Link to={route} className="flex min-w-0 flex-1 items-center gap-2.5" title={displayName}>
            <CourseGlyph
              code={blurCourses ? "C" : course.course_code}
              name={displayName}
              color={color}
              size={24}
            />
            <span className="truncate text-[13px] font-semibold text-canvas-secondary tabular-nums">
              {displayCode}
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onTogglePin(course.id)}
              title={pinned ? "Unpin course" : "Pin course to top"}
              aria-label={pinned ? `Unpin ${displayName}` : `Pin ${displayName}`}
              aria-pressed={Boolean(pinned)}
              className={`linear-icon-btn -mr-1 h-7 w-7 shrink-0 ${
                pinned
                  ? "text-[var(--accent-text)]"
                  : "opacity-65 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
              }`}
            >
              {pinned ? <PinOff size={13} /> : <Pin size={13} />}
            </button>
          </div>
        </div>
        <Link to={route} className="block" title={displayName}>
          <h3 className="line-clamp-2 text-[15px] leading-snug font-semibold tracking-[-0.012em] text-canvas-text transition-colors hover:text-[var(--accent-text)]">
            {displayTitle}
          </h3>
        </Link>
        <div className="flex min-h-6 items-center justify-between gap-2">
          <span className="truncate text-[12.5px] text-canvas-secondary">
            {!blurCourses && course.course_code ? course.term?.name : ""}
          </span>
          {gradeText && (
            <PrivateValue
              hidden={blurGrades}
              placeholder="Hidden"
              allowReveal
              revealLabel={`Reveal grade for ${displayName}`}
              className="rounded-md bg-[var(--accent-tint)] px-2 py-0.5 text-[12.5px] font-semibold text-[var(--accent-text)] tabular-nums"
            >
              {gradeText}
            </PrivateValue>
          )}
        </div>
      </div>

      {nextUp ? (
        <Link
          to={nextUp.to}
          className="canvas-course-card-next"
          data-urgent={nextUp.missing || undefined}
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              background: nextUp.missing
                ? "var(--status-urgent)"
                : "var(--status-progress)",
            }}
          />
          <span className="min-w-0 flex-1 truncate font-medium">{nextUp.title}</span>
          {nextUp.dueAt && (
            <span className="shrink-0 text-[11.5px] font-semibold tabular-nums opacity-85">
              {safeParse(nextUp.dueAt) ? format(safeParse(nextUp.dueAt)!, "MMM d") : ""}
            </span>
          )}
        </Link>
      ) : (
        <div className="canvas-course-card-next text-canvas-muted">
          <span className="truncate">No immediate deadlines</span>
        </div>
      )}

      <div className="canvas-course-card-foot">
        {CARD_FOOTER_LINKS.map(([slug, label, Icon]) => (
          <Link
            key={slug}
            aria-label={`${displayName} ${label}`}
            to={`${route}/${slug}`}
            className="inline-flex h-[30px] items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-canvas-secondary transition-colors hover:bg-[var(--bg-hover)] hover:text-canvas-text"
          >
            <Icon size={13} />
            <span>{label}</span>
          </Link>
        ))}
        <Link
          to={`${route}/grades`}
          aria-label={`${displayName} Grades`}
          className="ml-auto inline-flex h-[30px] items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-canvas-secondary transition-colors hover:bg-[var(--bg-hover)] hover:text-canvas-text"
        >
          <GraduationCap size={13} />
          <span>Grades</span>
        </Link>
      </div>
    </article>
  );
}

export function DashboardPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { primarySidebarCollapsed, togglePrimarySidebar } = useShell();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const openWebPage = useAppStore((s) => s.openWebPage);
  const [recentVer, setRecentVer] = useState(0);
  const [clearedHistory, setClearedHistory] = useState<RecentHistoryItem[] | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [pinnedIds, setPinnedIds] = useState<number[]>(() =>
    loadPinnedCourseIds(accountId)
  );
  const [courseFilter, setCourseFilter] = useState("");
  const [courseViewMode, setCourseViewMode] = useState<"cards" | "list">(() => {
    try {
      return window.localStorage.getItem("canvas-desktop-dashboard-view") === "list"
        ? "list"
        : "cards";
    } catch {
      return "cards";
    }
  });
  const agendaRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setPinnedIds(loadPinnedCourseIds(accountId));
  }, [accountId]);

  useEffect(() => {
    const onPinsChanged = () => setPinnedIds(loadPinnedCourseIds(accountId));
    window.addEventListener("canvas-desktop:pins-changed", onPinsChanged);
    return () =>
      window.removeEventListener("canvas-desktop:pins-changed", onPinsChanged);
  }, [accountId]);

  const togglePinCourse = (cid: number) => {
    setPinnedIds((prev) => {
      const next = prev.includes(cid)
        ? prev.filter((id) => id !== cid)
        : [cid, ...prev];
      savePinnedCourseIds(accountId, next);
      window.dispatchEvent(new Event("canvas-desktop:pins-changed"));
      return next;
    });
  };

  const setCourseView = (mode: "cards" | "list") => {
    setCourseViewMode(mode);
    try {
      window.localStorage.setItem("canvas-desktop-dashboard-view", mode);
    } catch {
      // ignore storage errors
    }
  };

  const jumpToSummaryTab = (tab: "due" | "missing" | "grades") => {
    setSelectedDay(null);
    setSummaryTab(tab);
    window.setTimeout(() => {
      agendaRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };

  useEffect(() => {
    const onChanged = () => setRecentVer((v) => v + 1);
    window.addEventListener("canvas-desktop:recent-history-changed", onChanged);
    return () =>
      window.removeEventListener(
        "canvas-desktop:recent-history-changed",
        onChanged
      );
  }, []);

  const recentItems = useMemo<RecentHistoryItem[]>(() => {
    void recentVer;
    return loadRecentHistory(accountId).slice(0, 12);
  }, [accountId, recentVer]);
  const privacy = useAppStore((s) => s.privacy);
  const blurGrades = privacy.enabled && privacy.blurGrades;
  const blurCourses = privacy.enabled && privacy.blurCourses;

  const [today, setToday] = useState(() => startOfDay(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      if (!isSameDay(today, now)) setToday(startOfDay(now));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [today]);

  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [summaryTab, setSummaryTab] = useState<"due" | "missing" | "grades">("due");
  const [showOlderMissing, setShowOlderMissing] = useState(false);

  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteDetails, setNoteDetails] = useState("");
  const [noteDate, setNoteDate] = useState(() => format(today, "yyyy-MM-dd"));
  const dayButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const weekStart = useMemo(
    () => addDays(startOfWeek(today, { weekStartsOn: 0 }), weekOffset * 7),
    [today, weekOffset]
  );
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);
  const weekRangeLabel = `${format(weekStart, "MMM d")} – ${
    weekStart.getMonth() === weekEnd.getMonth()
      ? format(weekEnd, "d")
      : format(weekEnd, "MMM d")
  }`;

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
  const plannerQ = useQuery({
    queryKey: ["planner", weekStart.toISOString()],
    queryFn: () =>
      canvasApi.getPlannerItems(
        addDays(weekStart, -1).toISOString(),
        addDays(weekStart, 8).toISOString()
      ),
  });
  const notifsQ = useQuery({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: () => notifApi.list(NOTIFICATIONS_LIMIT),
  });

  const courses = coursesQ.data ?? [];
  const sortedCourses = useMemo(() => {
    const pinSet = new Set(pinnedIds);
    return courses.slice().sort((a, b) => {
      const ap = pinSet.has(a.id) ? 0 : 1;
      const bp = pinSet.has(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (ap === 0) return pinnedIds.indexOf(a.id) - pinnedIds.indexOf(b.id);
      return 0;
    });
  }, [courses, pinnedIds]);
  const orderedCourseIds = useMemo(() => sortedCourses.map((c) => c.id), [sortedCourses]);
  const visibleCourses = useMemo(() => {
    const q = courseFilter.trim().toLowerCase();
    if (!q) return sortedCourses;
    return sortedCourses.filter((c) => {
      const label = blurCourses
        ? formatPrivateCourseName(privacy, c.name, c.id, orderedCourseIds)
        : `${c.course_code ?? ""} ${c.name} ${c.term?.name ?? ""}`;
      return label.toLowerCase().includes(q);
    });
  }, [blurCourses, courseFilter, orderedCourseIds, privacy, sortedCourses]);
  const activeCourseKey = orderedCourseIds.join(",");

  // Defer per-course recent grade calls until the Grades tab is requested; cap concurrency at 3
  const weeklyGradesQ = useQuery({
    queryKey: ["weekly-grades", accountId ?? "", activeCourseKey, weekStart.toISOString()],
    enabled: courses.length > 0 && summaryTab === "grades",
    staleTime: 60_000,
    queryFn: async () => {
      const items: Array<{ course: CanvasCourse; submission: Awaited<ReturnType<typeof canvasApi.getRecentGradedSubmissions>>[number] }> = [];
      const failedCourseIds: number[] = [];
      const queue = [...courses];
      const concurrency = Math.min(3, queue.length);

      const worker = async () => {
        while (queue.length > 0) {
          const course = queue.shift();
          if (!course) break;
          try {
            const subs = await canvasApi.getRecentGradedSubmissions(
              course.id,
              weekStart.toISOString()
            );
            for (const submission of subs) {
              items.push({ course, submission });
            }
          } catch {
            failedCourseIds.push(course.id);
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return { items, failedCourseIds };
    },
  });

  const noteMutation = useMutation({
    retry: false,
    mutationFn: () =>
      canvasApi.createPlannerNote(
        noteTitle.trim(),
        noteDetails.trim(),
        new Date(`${noteDate}T23:59:00`).toISOString()
      ),
    onSuccess: () => {
      setNoteOpen(false);
      setNoteTitle("");
      setNoteDetails("");
      queryClient.invalidateQueries({ queryKey: ["planner"] });
    },
  });

  const customColors = colorsQ.data?.custom_colors ?? {};
  const todos = todoQ.data ?? [];
  const missing = missingQ.data ?? [];
  const events = upcomingQ.data ?? [];
  const plannerItems = plannerQ.data ?? [];

  const colorOf = (cid?: number) =>
    cid ? customColors[`course_${cid}`] ?? fallbackCourseColor(cid) : "var(--text-3)";

  const courseMap = useMemo(
    () => new Map(courses.map((c) => [c.id, c])),
    [courses]
  );

  // Split missing assignments into Recent (last 14 days) vs Older
  const { recentMissing, olderMissing } = useMemo(() => {
    const cutoff = addDays(today, -14);
    const recent: CanvasAssignment[] = [];
    const older: CanvasAssignment[] = [];
    const sorted = (missing as CanvasAssignment[])
      .slice()
      .sort((a, b) => (b.due_at ?? "").localeCompare(a.due_at ?? ""));
    for (const a of sorted) {
      const d = safeParse(a.due_at);
      if (!d || d >= cutoff) recent.push(a);
      else older.push(a);
    }
    return { recentMissing: recent, olderMissing: older };
  }, [missing, today]);

  const displayedMissing =
    showOlderMissing || recentMissing.length === 0
      ? [...recentMissing, ...olderMissing]
      : recentMissing;

  // 7-day strip data (Sunday to Saturday)
  const weekDays = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const actionable = plannerItems.filter((i) =>
      ["assignment", "quiz", "discussion_topic", "planner_note"].includes(
        i.plannable_type
      )
    );
    return days.map((day) => {
      const dayItems = actionable.filter((i) => {
        const d = safeParse(dateOf(i));
        return d ? isSameDay(d, day) : false;
      });
      const openCount = dayItems.filter((i) => !isComplete(i)).length;
      const doneCount = dayItems.filter(isComplete).length;
      const missingCount = dayItems.filter(
        (i) => !isComplete(i) && i.submissions && i.submissions.missing
      ).length;
      return {
        key: format(day, "yyyy-MM-dd"),
        date: day,
        isToday: isSameDay(day, today),
        total: dayItems.length,
        openCount,
        doneCount,
        missingCount,
        items: dayItems,
      };
    });
  }, [plannerItems, today, weekStart]);

  // Compute "Next up" line per course
  const nextUpByCourse = useMemo(() => {
    const map = new Map<number, NextUpInfo>();
    for (const a of recentMissing) {
      if (!map.has(a.course_id)) {
        map.set(a.course_id, {
          title: a.name,
          dueAt: a.due_at,
          missing: true,
          to: `/courses/${a.course_id}/assignments/${a.id}`,
        });
      }
    }
    const sorted = plannerItems
      .filter((i) => {
        if (!i.course_id || isComplete(i) || i.plannable_type === "announcement") return false;
        const due = safeParse(dateOf(i));
        return !due || due >= today || Boolean(i.submissions && i.submissions.missing);
      })
      .slice()
      .sort((a, b) => (dateOf(a) ?? "9999").localeCompare(dateOf(b) ?? "9999"));
    for (const i of sorted) {
      const cid = i.course_id!;
      if (map.has(cid)) continue;
      const to = plannerItemRoute(i) ?? `/courses/${cid}`;
      map.set(cid, {
        title: i.plannable.title ?? i.plannable.name ?? "Upcoming item",
        dueAt: dateOf(i),
        missing: Boolean(i.submissions && i.submissions.missing),
        to,
      });
    }
    for (const t of todos) {
      const cid = t.course_id ?? t.assignment?.course_id;
      if (!cid || map.has(cid) || !t.assignment) continue;
      map.set(cid, {
        title: t.assignment.name,
        dueAt: t.assignment.due_at,
        to: `/courses/${cid}/assignments/${t.assignment.id}`,
      });
    }
    return map;
  }, [recentMissing, plannerItems, todos, today]);

  // Weekly due items (strictly due within Sunday–Saturday of displayed week)
  const weeklyDueItems = useMemo(() => {
    const weekEndExclusive = addDays(weekStart, 7);
    const seen = new Set<string>();
    const out: Array<{
      key: string;
      title: string;
      context?: string;
      courseId?: number;
      dueAt?: string | null;
      to?: string;
    }> = [];

    for (const day of weekDays) {
      for (const item of day.items) {
        if (isComplete(item)) continue;
        const key = `${item.plannable_type}-${item.plannable_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          key,
          title: item.plannable.title ?? item.plannable.name ?? "Item",
          context:
            item.context_name ??
            (item.course_id ? courseMap.get(item.course_id)?.course_code : undefined),
          courseId: item.course_id ?? undefined,
          dueAt: dateOf(item),
          to: plannerItemRoute(item),
        });
      }
    }

    for (const t of todos) {
      const dueDate = safeParse(t.assignment?.due_at);
      if (!dueDate || dueDate < weekStart || dueDate >= weekEndExclusive) continue;
      const aid = t.assignment?.id;
      const cid = t.course_id ?? t.assignment?.course_id;
      const key = aid ? `assignment-${aid}` : `todo-${t.type}-${cid ?? 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        title: t.assignment?.name ?? t.type,
        context: t.context_name,
        courseId: cid ?? undefined,
        dueAt: t.assignment?.due_at,
        to: aid && cid ? `/courses/${cid}/assignments/${aid}` : undefined,
      });
    }

    for (const e of events) {
      const d = safeParse(e.start_at);
      if (!d || d < weekStart || d >= weekEndExclusive) continue;
      const key = e.assignment ? `assignment-${e.assignment.id}` : `ev-${e.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parsedCtxCourseId = e.context_code?.match(/^course_(\d+)$/)?.[1];
      out.push({
        key,
        title: e.title,
        context: e.context_name,
        courseId:
          e.assignment?.course_id ??
          (parsedCtxCourseId ? Number(parsedCtxCourseId) : undefined),
        dueAt: e.start_at,
        to: e.assignment
          ? `/courses/${e.assignment.course_id}/assignments/${e.assignment.id}`
          : "/calendar",
      });
    }

    out.sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
    return out;
  }, [courseMap, events, todos, weekDays, weekStart]);

  // Grades updated during the displayed week
  const newGradesItems = useMemo(() => {
    const weekEndExclusive = addDays(weekStart, 7);
    const out: Array<{
      key: string;
      title: string;
      subtitle: string;
      courseColor?: string;
      scorePrimary?: string;
      scoreSecondary?: string;
      time?: string;
      timestamp: number;
      to: string;
      unread?: boolean;
    }> = [];
    const seenAssignments = new Set<string>();

    for (const { course, submission } of weeklyGradesQ.data?.items ?? []) {
      const gradedIso = submission.posted_at || submission.graded_at;
      const gradedDate = safeParse(gradedIso);
      if (!gradedDate) continue;
      if (gradedDate < weekStart || gradedDate >= weekEndExclusive) continue;
      if (
        submission.score == null &&
        !submission.grade &&
        submission.workflow_state !== "graded"
      ) {
        continue;
      }

      const dedupeKey = `${course.id}:${submission.assignment_id}`;
      if (seenAssignments.has(dedupeKey)) continue;
      seenAssignments.add(dedupeKey);

      const assignmentName =
        submission.assignment?.name || `Assignment #${submission.assignment_id}`;
      const ptsPossible = submission.assignment?.points_possible;
      let scorePrimary: string | undefined;
      let scoreSecondary: string | undefined;
      if (submission.score != null && ptsPossible != null && ptsPossible > 0) {
        scorePrimary = String(Number(submission.score.toFixed(2)));
        scoreSecondary = String(Number(ptsPossible.toFixed(2)));
      } else if (submission.score != null) {
        scorePrimary = String(Number(submission.score.toFixed(2)));
        scoreSecondary = "pts";
      } else if (submission.grade) {
        scorePrimary = submission.grade;
      }

      const rawCourseLabel = courseShortCode(course.course_code, course.name);
      const courseLabel = blurCourses
        ? formatPrivateCourseName(privacy, rawCourseLabel, course.id, orderedCourseIds)
        : rawCourseLabel;

      out.push({
        key: `sub-${course.id}-${submission.assignment_id}`,
        title: assignmentName,
        subtitle: courseLabel,
        courseColor: colorOf(course.id),
        scorePrimary,
        scoreSecondary,
        time: isToday(gradedDate) ? "Today" : format(gradedDate, "MMM d"),
        timestamp: gradedDate.getTime(),
        to: `/courses/${course.id}/assignments/${submission.assignment_id}`,
      });
    }

    for (const n of notifsQ.data ?? []) {
      if (n.category !== "grades") continue;
      const created = safeParse(n.created_at);
      if (created && (created < weekStart || created >= weekEndExclusive)) continue;
      const linkMatch = n.deep_link?.match(/\/courses\/(\d+)\/assignments\/(\d+)/);
      if (linkMatch && seenAssignments.has(`${linkMatch[1]}:${linkMatch[2]}`)) {
        continue;
      }
      out.push({
        key: `notif-${n.id}`,
        title: n.title,
        subtitle: n.body,
        courseColor: n.course_id ? colorOf(n.course_id) : undefined,
        time: formatRelativeCompact(n.created_at),
        timestamp: created?.getTime() ?? 0,
        to:
          n.deep_link ||
          (n.course_id ? `/courses/${n.course_id}/grades` : "/notifications"),
        unread: !n.read,
      });
    }

    out.sort((a, b) => b.timestamp - a.timestamp);
    return out;
  }, [blurCourses, customColors, notifsQ.data, orderedCourseIds, privacy, weekStart, weeklyGradesQ.data]);

  const selectedDayObj = selectedDay
    ? weekDays.find((d) => d.key === selectedDay) ?? null
    : null;

  const openNoteModal = (dateIso?: string) => {
    noteMutation.reset();
    setNoteDate(dateIso || selectedDay || format(today, "yyyy-MM-dd"));
    setNoteOpen(true);
  };

  const shiftWeek = (delta: number) => {
    setSelectedDay(null);
    setWeekOffset((prev) => prev + delta);
  };

  const clearSelectedDay = () => {
    const prevKey = selectedDay;
    setSelectedDay(null);
    if (prevKey) {
      window.setTimeout(() => dayButtonRefs.current.get(prevKey)?.focus(), 0);
    }
  };

  const courseLabelOf = (cid?: number, fallback?: string) => {
    if (!cid) return blurCourses && fallback ? "Course" : fallback ?? "Planner";
    const course = courseMap.get(cid);
    const label = course
      ? courseShortCode(course.course_code, course.name)
      : fallback ?? "Course";
    return blurCourses
      ? formatPrivateCourseName(privacy, label, cid, orderedCourseIds)
      : label;
  };

  // Missing work leads the current week; the same item is not repeated under its day.
  const leadingMissing = weekOffset === 0 ? recentMissing : [];
  const leadingMissingKeys = new Set(leadingMissing.map((a) => `${a.course_id}|${a.name}`));
  const openItems = weeklyDueItems.filter(
    (i) => !leadingMissingKeys.has(`${i.courseId}|${i.title}`)
  );
  const openDays = weekDays
    .map((day) => ({
      ...day,
      due: openItems.filter((i) => {
        const d = safeParse(i.dueAt);
        return d ? isSameDay(d, day.date) : false;
      }),
    }))
    .filter((day) => day.due.length > 0);

  const renderMissingRow = (a: CanvasAssignment) => {
    const due = safeParse(a.due_at);
    return (
      <AgendaRow
        key={`missing-${a.id}`}
        title={a.name}
        context={courseLabelOf(a.course_id)}
        color={colorOf(a.course_id)}
        to={`/courses/${a.course_id}/assignments/${a.id}`}
        note={due ? `was due ${format(due, "MMM d")}` : "Missing"}
        tone="urgent"
      />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="route-scroll">
        <div className="study-desk-body">
          <header className="study-desk-hero">
            <div className="flex min-w-0 items-start gap-2.5">
              <button
                type="button"
                className="linear-icon-btn linear-expand-btn mt-0.5"
                onClick={togglePrimarySidebar}
                aria-label="Open sidebar"
                title={primarySidebarCollapsed ? "Open navigation sidebar (Ctrl B)" : "Open sidebar"}
              >
                <PanelLeft size={16} />
              </button>
              <div className="min-w-0">
                <h1 className="study-desk-title">{format(today, "EEEE, MMMM d")}</h1>
                <div className="study-desk-subtitle">
                  {coursesQ.data && (
                    <span className="tabular-nums">
                      {courses.length} active {courses.length === 1 ? "course" : "courses"}
                    </span>
                  )}
                  {(todoQ.data || plannerQ.data) && (
                    <button
                      type="button"
                      onClick={() => jumpToSummaryTab("due")}
                      className="tabular-nums hover:text-[var(--accent-text)] hover:underline"
                    >
                      {openItems.length} due {weekOffset === 0 ? "this week" : weekRangeLabel}
                    </button>
                  )}
                  {recentMissing.length > 0 && (
                    <button
                      type="button"
                      onClick={() => jumpToSummaryTab("missing")}
                      className="font-semibold text-[var(--status-urgent-text)] tabular-nums hover:underline"
                    >
                      {recentMissing.length} missing
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openNoteModal()}
                className="linear-ghost-btn bordered"
              >
                <Plus size={14} />
                <span>New note</span>
              </button>
            </div>
          </header>

          <div className="sr-only" aria-live="polite">
            {selectedDayObj
              ? `${format(selectedDayObj.date, "EEEE, MMMM d")}: ${selectedDayObj.total} item${selectedDayObj.total === 1 ? "" : "s"}`
              : ""}
          </div>
          <section className="week-row" aria-label="Week">
            <button
              type="button"
              aria-label="Previous week"
              onClick={() => shiftWeek(-1)}
              className="linear-icon-btn"
            >
              <ChevronLeft size={16} />
            </button>
            <div className="week-strip" role="group" aria-label="Week (Sunday to Saturday)">
              {weekDays.map((day) => {
                const active = selectedDay === day.key;
                return (
                  <button
                    key={day.key}
                    ref={(el) => {
                      if (el) dayButtonRefs.current.set(day.key, el);
                      else dayButtonRefs.current.delete(day.key);
                    }}
                    type="button"
                    data-today={day.isToday}
                    data-selected={active}
                    aria-pressed={active}
                    aria-label={`${format(day.date, "EEEE, MMMM d")}, ${day.total} item${day.total === 1 ? "" : "s"}`}
                    onClick={() => {
                      setSelectedDay((prev) => (prev === day.key ? null : day.key));
                    }}
                    className="week-cell"
                  >
                    <span className="week-day-name">{format(day.date, "EEE")}</span>
                    <span className="week-day-num">{format(day.date, "d")}</span>
                    <span className="week-dots">
                      {day.items.slice(0, 4).map((i) => (
                        <span
                          key={`${i.plannable_type}-${i.plannable_id}`}
                          className="week-dot"
                          data-done={isComplete(i) || undefined}
                          style={{ color: colorOf(i.course_id ?? undefined) }}
                        />
                      ))}
                      {day.total > 4 && (
                        <span className="text-[11.5px] text-canvas-secondary tabular-nums">
                          +{day.total - 4}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              aria-label="Next week"
              onClick={() => shiftWeek(1)}
              className="linear-icon-btn"
            >
              <ChevronRight size={16} />
            </button>
          </section>

          <div className="overview-grid">
          <section
            ref={agendaRef}
            className={`overview-agenda ${
              selectedDayObj ? "dashboard-day-compact" : "dashboard-urgent-compact"
            }`}
            aria-label={
              selectedDayObj
                ? `Agenda for ${format(selectedDayObj.date, "EEEE, MMMM d")}`
                : "Weekly summary"
            }
          >
            {selectedDayObj ? (
              <>
                <div className="agenda-heading">
                  <h2>{format(selectedDayObj.date, "EEEE, MMMM d")}</h2>
                  <button
                    type="button"
                    onClick={clearSelectedDay}
                    aria-label="Clear selected day"
                    className="linear-ghost-btn bordered ml-auto"
                  >
                    <X size={13} />
                    <span>Whole week</span>
                  </button>
                </div>
                {selectedDayObj.total === 0 ? (
                  <p className="agenda-empty">Nothing due on this day.</p>
                ) : (
                  <MarginSheet>
                    <MarginGroup
                      label={dayLabel(selectedDayObj.date)}
                      note={format(selectedDayObj.date, "MMM d")}
                      tone={selectedDayObj.isToday ? "today" : undefined}
                    >
                      {selectedDayObj.items.map((item) => {
                        const due = safeParse(dateOf(item));
                        const done = isComplete(item);
                        const late = !done && Boolean(item.submissions && item.submissions.missing);
                        return (
                          <AgendaRow
                            key={`${item.plannable_type}-${item.plannable_id}`}
                            title={item.plannable.title ?? item.plannable.name ?? "Item"}
                            context={courseLabelOf(item.course_id ?? undefined, item.context_name)}
                            color={colorOf(item.course_id ?? undefined)}
                            to={plannerItemRoute(item)}
                            time={due ? format(due, "h:mm a") : undefined}
                            note={
                              done ? "Done" : late ? "Missing" : due ? timeLeftToday(due) : undefined
                            }
                            tone={done ? undefined : late ? "urgent" : "soon"}
                          />
                        );
                      })}
                    </MarginGroup>
                  </MarginSheet>
                )}
              </>
            ) : (
              <>
                <div className="agenda-heading">
                  <h2>{weekOffset === 0 ? "This week" : weekRangeLabel}</h2>
                  {weekOffset !== 0 && (
                    <button
                      type="button"
                      onClick={() => setWeekOffset(0)}
                      className="linear-ghost-btn bordered"
                    >
                      Back to this week
                    </button>
                  )}
                  <Link
                    to="/deadlines"
                    className="ml-auto text-[13px] font-medium text-[var(--accent-text)] hover:underline"
                  >
                    All deadlines
                  </Link>
                </div>
                <div className="px-4 pb-3">
                  <SegmentedTabs
                    ariaLabel="Weekly summary filter"
                    value={summaryTab}
                    onChange={setSummaryTab}
                    items={[
                      {
                        id: "due",
                        label: "Due",
                        badge: todoQ.data || plannerQ.data ? openItems.length : undefined,
                      },
                      {
                        id: "missing",
                        label: "Missing",
                        badge: missingQ.data
                          ? recentMissing.length || missing.length
                          : undefined,
                        badgeClassName:
                          recentMissing.length > 0
                            ? "font-semibold text-[var(--status-urgent-text,var(--status-urgent))]"
                            : "text-canvas-secondary",
                      },
                      {
                        id: "grades",
                        label: "Grades",
                        badge: weeklyGradesQ.data ? newGradesItems.length : undefined,
                      },
                    ]}
                  />
                </div>

                {summaryTab === "due" ? (
                  <>
                    {(todoQ.isError || plannerQ.isError) && (
                      <div className="p-3">
                        <ErrorBanner
                          error="Some schedule sources could not be loaded."
                          onRetry={() => {
                            if (todoQ.isError) todoQ.refetch();
                            if (plannerQ.isError) plannerQ.refetch();
                          }}
                        />
                      </div>
                    )}
                    {todoQ.isLoading && plannerQ.isLoading ? (
                      <AgendaSkeleton rows={5} />
                    ) : openDays.length === 0 && leadingMissing.length === 0 ? (
                      !todoQ.isError &&
                      !plannerQ.isError && (
                        <p className="agenda-empty">
                          Nothing due {weekOffset === 0 ? "this week" : "that week"}.
                        </p>
                      )
                    ) : (
                      <MarginSheet>
                        {leadingMissing.length > 0 && (
                          <MarginGroup label="Missing" tone="urgent">
                            {leadingMissing.slice(0, 3).map(renderMissingRow)}
                            {leadingMissing.length > 3 && (
                              <button
                                type="button"
                                onClick={() => setSummaryTab("missing")}
                                className="agenda-more"
                              >
                                Show all {leadingMissing.length} missing
                              </button>
                            )}
                          </MarginGroup>
                        )}
                        {openDays.map((day) => (
                          <MarginGroup
                            key={day.key}
                            label={dayLabel(day.date)}
                            note={format(day.date, "MMM d")}
                            tone={day.isToday ? "today" : undefined}
                          >
                            {day.due.map((item) => {
                              const due = safeParse(item.dueAt)!;
                              return (
                                <AgendaRow
                                  key={item.key}
                                  title={item.title}
                                  context={courseLabelOf(item.courseId, item.context)}
                                  color={colorOf(item.courseId)}
                                  to={item.to}
                                  time={format(due, "h:mm a")}
                                  note={timeLeftToday(due)}
                                  tone="soon"
                                />
                              );
                            })}
                          </MarginGroup>
                        ))}
                      </MarginSheet>
                    )}
                  </>
                ) : summaryTab === "missing" ? (
                  missingQ.isLoading ? (
                    <AgendaSkeleton rows={4} />
                  ) : missingQ.isError ? (
                    <div className="p-3">
                      <ErrorBanner error={missingQ.error} onRetry={() => missingQ.refetch()} />
                    </div>
                  ) : displayedMissing.length === 0 ? (
                    <p className="agenda-empty">No missing assignments.</p>
                  ) : (
                    <>
                      {displayedMissing.map(renderMissingRow)}
                      {recentMissing.length > 0 && olderMissing.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowOlderMissing((v) => !v)}
                          className="agenda-more"
                        >
                          {showOlderMissing
                            ? "Hide older missing assignments"
                            : `Show ${olderMissing.length} older missing`}
                        </button>
                      )}
                    </>
                  )
                ) : weeklyGradesQ.isLoading && notifsQ.isLoading ? (
                  <AgendaSkeleton rows={4} />
                ) : (
                  <>
                    {(weeklyGradesQ.data?.failedCourseIds.length ?? 0) > 0 && (
                      <div className="p-3">
                        <ErrorBanner
                          error={`Couldn’t check ${weeklyGradesQ.data!.failedCourseIds.length} ${weeklyGradesQ.data!.failedCourseIds.length === 1 ? "course" : "courses"} for recent grades.`}
                          onRetry={() => weeklyGradesQ.refetch()}
                        />
                      </div>
                    )}
                    {newGradesItems.length === 0 && (weeklyGradesQ.data?.failedCourseIds.length ?? 0) === 0 ? (
                      <p className="agenda-empty">
                        No grades updated {weekOffset === 0 ? "this week" : "that week"}.
                      </p>
                    ) : (
                      newGradesItems.map((g) => (
                        <Link key={g.key} to={g.to} className="agenda-row block">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium leading-snug text-canvas-text">
                                {g.title}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-canvas-muted">
                                {g.courseColor && (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ background: g.courseColor }}
                                  />
                                )}
                                <span className="truncate">{g.subtitle}</span>
                                {g.time && (
                                  <>
                                    <span className="opacity-50">·</span>
                                    <span className="shrink-0 tabular-nums">
                                      {g.time}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                            {g.scorePrimary && (
                              <PrivateValue
                                hidden={blurGrades}
                                placeholder="Hidden"
                                className="shrink-0 text-right tabular-nums"
                              >
                                <span className="text-[14px] font-semibold tracking-tight text-canvas-text">
                                  {g.scorePrimary}
                                </span>
                                {g.scoreSecondary && (
                                  <span className="ml-0.5 text-[12px] font-normal text-canvas-muted">
                                    {g.scoreSecondary === "pts"
                                      ? " pts"
                                      : `/${g.scoreSecondary}`}
                                  </span>
                                )}
                              </PrivateValue>
                            )}
                          </div>
                        </Link>
                      ))
                    )}
                  </>
                )}
              </>
            )}
          </section>
            <section className="overview-courses">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[16px] font-bold tracking-tight text-canvas-text">
                  Courses{" "}
                  <span className="ml-1 text-[13px] font-medium text-canvas-muted tabular-nums">
                    {courseFilter.trim()
                      ? `${visibleCourses.length} / ${courses.length}`
                      : courses.length || ""}
                  </span>
                </h2>
                {courses.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {courses.length > 6 && (
                      <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
                        <Search size={12} className="shrink-0 text-canvas-muted" />
                        <input
                          aria-label="Filter courses"
                          value={courseFilter}
                          onChange={(e) => setCourseFilter(e.target.value)}
                          placeholder="Filter courses…"
                          className="w-28 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-36"
                        />
                        {courseFilter && (
                          <button
                            type="button"
                            aria-label="Clear course filter"
                            onClick={() => setCourseFilter("")}
                            className="text-canvas-muted hover:text-canvas-text"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    )}
                    <div className="linear-seg" role="group" aria-label="Course layout">
                      <button
                        type="button"
                        aria-pressed={courseViewMode === "cards"}
                        aria-label="Cards view"
                        onClick={() => setCourseView("cards")}
                        className={`linear-seg-tab ${
                          courseViewMode === "cards" ? "active" : ""
                        }`}
                      >
                        <LayoutGrid size={13} />
                        <span>Cards</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={courseViewMode === "list"}
                        aria-label="List view"
                        onClick={() => setCourseView("list")}
                        className={`linear-seg-tab ${
                          courseViewMode === "list" ? "active" : ""
                        }`}
                      >
                        <List size={13} />
                        <span>List</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

            {coursesQ.isLoading ? (
              <CourseGridSkeleton count={6} />
            ) : coursesQ.isError ? (
              <ErrorBanner
                error={coursesQ.error}
                onRetry={() => coursesQ.refetch()}
              />
            ) : courses.length === 0 ? (
              <EmptyState
                title="No active courses"
                description="Your active Canvas courses will appear here."
              />
            ) : visibleCourses.length === 0 ? (
              <EmptyState
                title="No matching courses"
                description="No active courses match your filter."
                action={
                  <button
                    type="button"
                    onClick={() => setCourseFilter("")}
                    className="linear-ghost-btn bordered"
                  >
                    Clear filter
                  </button>
                }
              />
            ) : courseViewMode === "list" ? (
              <div className="divide-y divide-canvas-border overflow-hidden rounded-lg border border-canvas-border bg-canvas-surface">
                {visibleCourses.map((c) => {
                  const color = colorOf(c.id);
                  const nextUp = nextUpByCourse.get(c.id);
                  const isPinned = pinnedIds.includes(c.id);
                  const enrollment =
                    c.enrollments?.find(
                      (e) => e.type === "student" || e.type === "StudentEnrollment"
                    ) ?? c.enrollments?.find((e) => e.computed_current_score != null);
                  const score = enrollment?.computed_current_score ?? enrollment?.current_score;
                  const grade = enrollment?.computed_current_grade ?? enrollment?.current_grade;
                  const gradeText = [grade, score != null ? `${score.toFixed(1)}%` : null]
                    .filter(Boolean)
                    .join(", ");
                  const displayName = blurCourses
                    ? formatPrivateCourseName(
                        { enabled: true, hideName: false, blurGrades, blurCourses: true },
                        c.name,
                        c.id,
                        orderedCourseIds
                      )
                    : c.name;
                  const displayCode = blurCourses
                    ? displayName
                    : c.course_code || c.term?.name || "Course";
                  const displayTitle = blurCourses
                    ? displayName
                    : stripLeadingCourseCode(c.course_code, c.name) || c.name;
                  return (
                    <div
                      key={c.id}
                      className="linear-row min-h-[46px] gap-2.5 border-b-0 py-1.5"
                    >
                      <Link
                        to={`/courses/${c.id}`}
                        className="flex min-w-0 flex-1 items-center gap-2.5"
                      >
                        <CourseGlyph
                          code={blurCourses ? "C" : c.course_code}
                          name={displayName}
                          color={color}
                          size={22}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-canvas-text">
                              {displayTitle}
                            </span>
                            {isPinned && (
                              <Pin
                                size={11}
                                aria-label="Pinned course"
                                className="shrink-0 text-[var(--accent-text)]"
                              />
                            )}
                          </div>
                          {!blurCourses && (
                            <div className="truncate text-[11.5px] text-canvas-muted">
                              {displayCode}
                              {c.term?.name ? ` · ${c.term.name}` : ""}
                            </div>
                          )}
                        </div>
                      </Link>
                      {nextUp && (
                        <Link
                          to={nextUp.to}
                          className="hidden max-w-[200px] shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-[11.5px] text-canvas-secondary hover:bg-[var(--bg-hover)] hover:text-canvas-text sm:inline-flex"
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{
                              background: nextUp.missing
                                ? "var(--status-urgent)"
                                : "var(--status-progress)",
                            }}
                          />
                          <span className="truncate">{nextUp.title}</span>
                        </Link>
                      )}
                      {gradeText && (
                        <PrivateValue
                          hidden={blurGrades}
                          placeholder="Hidden"
                          allowReveal
                          revealLabel={`Reveal grade for ${displayName}`}
                          className="shrink-0 rounded bg-[var(--bg-badge)] px-1.5 py-0.5 text-[11.5px] font-medium text-canvas-text tabular-nums"
                        >
                          {gradeText}
                        </PrivateValue>
                      )}
                      <button
                        type="button"
                        onClick={() => togglePinCourse(c.id)}
                        title={isPinned ? "Unpin course" : "Pin course to top"}
                        aria-label={isPinned ? `Unpin ${displayName}` : `Pin ${displayName}`}
                        aria-pressed={isPinned}
                        className={`linear-icon-btn h-7 w-7 shrink-0 ${
                          isPinned ? "text-[var(--accent-text)]" : ""
                        }`}
                      >
                        {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="overview-card-grid">
                {visibleCourses.map((c) => (
                  <CourseCard
                    key={c.id}
                    course={c}
                    color={colorOf(c.id)}
                    nextUp={nextUpByCourse.get(c.id)}
                    pinned={pinnedIds.includes(c.id)}
                    onTogglePin={togglePinCourse}
                    blurGrades={blurGrades}
                    blurCourses={blurCourses}
                    orderedCourseIds={orderedCourseIds}
                  />
                ))}
              </div>
            )}

            {clearedHistory && clearedHistory.length > 0 && recentItems.length === 0 && (
              <div
                role="status"
                className="mt-6 flex items-center justify-between gap-2 rounded-md border border-canvas-border bg-canvas-surface px-3.5 py-2 text-[12px] text-canvas-secondary"
              >
                <span>Cleared {clearedHistory.length} recent history items.</span>
                <button
                  type="button"
                  onClick={() => {
                    if (undoTimerRef.current !== null) {
                      window.clearTimeout(undoTimerRef.current);
                      undoTimerRef.current = null;
                    }
                    restoreRecentHistory(accountId, clearedHistory);
                    setClearedHistory(null);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline"
                >
                  <RotateCcw size={12} />
                  <span>Undo</span>
                </button>
              </div>
            )}

            {recentItems.length > 0 && (
              <div className="mt-6">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-canvas-text">
                    <Clock size={14} className="text-canvas-muted" />
                    <span>History</span>
                    <span className="ml-0.5 text-[12px] font-normal text-canvas-muted tabular-nums">
                      {recentItems.length}
                    </span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      const snapshot = recentItems.slice();
                      clearRecentHistory(accountId);
                      setClearedHistory(snapshot);
                      if (undoTimerRef.current !== null) {
                        window.clearTimeout(undoTimerRef.current);
                      }
                      undoTimerRef.current = window.setTimeout(() => {
                        setClearedHistory(null);
                        undoTimerRef.current = null;
                      }, 8000);
                    }}
                    className="text-[12px] text-canvas-muted transition-colors hover:text-canvas-text"
                  >
                    Clear
                  </button>
                </div>
                <div className="divide-y divide-canvas-border overflow-hidden rounded-md border border-canvas-border bg-canvas-surface">
                  {recentItems.map((item) => {
                    const fileMeta =
                      item.kind === "file" && item.file
                        ? getFileDisplayMeta(item.file)
                        : null;
                    const displayTitle = fileMeta ? fileMeta.primaryName : item.title;
                    const displaySubtitle =
                      fileMeta && item.file?.is_external
                        ? fileMeta.secondaryLabel
                          ? `${fileMeta.secondaryLabel} · Course Website File`
                          : "Course Website File"
                        : item.subtitle;
                    const icon =
                      item.kind === "file" ? (
                        <FileTypeIcon
                          file={
                            item.file
                              ? {
                                  display_name: item.file.display_name,
                                  filename: item.file.filename,
                                  url: item.file.url,
                                  content_type: item.file.content_type,
                                }
                              : { title: item.title }
                          }
                          size={14}
                        />
                      ) : item.kind === "webpage" ? (
                        <PanelRightOpen size={13} className="shrink-0 text-[var(--accent-text)]" />
                      ) : item.kind === "website-section" ? (
                        <Globe size={13} className="shrink-0 text-[var(--accent-text)]" />
                      ) : (
                        <ClipboardList size={13} className="shrink-0 text-[var(--accent-text)]" />
                      );
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={
                          displaySubtitle
                            ? `${displayTitle} — ${displaySubtitle}`
                            : displayTitle
                        }
                        onClick={() => {
                          if (item.kind === "file" && item.file) {
                            setPreviewFile({
                              ...item.file,
                              "content-type": item.file.content_type,
                            });
                          } else if (item.kind === "webpage" && item.webPage) {
                            openWebPage(item.webPage);
                          } else if (item.route) {
                            navigate(item.route);
                          }
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      >
                        {icon}
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-canvas-text">
                          {displayTitle}
                        </span>
                        {item.kind === "file" && (
                          <FileExtBadge
                            file={
                              item.file
                                ? {
                                    display_name: item.file.display_name,
                                    filename: item.file.filename,
                                    url: item.file.url,
                                    content_type: item.file.content_type,
                                  }
                                : { title: item.title }
                            }
                            className="hidden sm:inline-flex"
                          />
                        )}
                        <span className="hidden max-w-[220px] shrink-0 truncate text-[11.5px] text-canvas-muted sm:inline">
                          {displaySubtitle}
                        </span>
                        <span className="shrink-0 text-[11px] text-canvas-muted tabular-nums">
                          {formatRelativeCompact(new Date(item.visitedAt).toISOString())}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

        </div>
        </div>
      </div>

      <AppDialog
        open={noteOpen}
        onClose={() => {
          if (!noteMutation.isPending) setNoteOpen(false);
        }}
        title="New planner note"
        size="sm"
        preventBackdropClose={Boolean(noteTitle.trim() || noteDetails.trim())}
        footer={
          <>
            <button
              type="button"
              disabled={noteMutation.isPending}
              onClick={() => setNoteOpen(false)}
              className="linear-ghost-btn bordered"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="dashboard-new-note-form"
              disabled={noteMutation.isPending || !noteTitle.trim()}
              className="linear-primary-btn"
            >
              {noteMutation.isPending ? "Saving…" : "Add note"}
            </button>
          </>
        }
      >
        <form
          id="dashboard-new-note-form"
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (noteTitle.trim() && !noteMutation.isPending) noteMutation.mutate();
          }}
        >
          <div>
            <label
              htmlFor="note-title"
              className="mb-1 block text-[12px] font-medium text-canvas-secondary"
            >
              Title
            </label>
            <input
              id="note-title"
              data-dialog-initial-focus
              required
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="e.g. Review chapter 4 lecture notes"
              className="linear-input w-full"
            />
          </div>
          <div>
            <label
              htmlFor="note-date"
              className="mb-1 block text-[12px] font-medium text-canvas-secondary"
            >
              Date
            </label>
            <input
              id="note-date"
              type="date"
              required
              value={noteDate}
              onChange={(e) => setNoteDate(e.target.value)}
              className="linear-input w-full"
            />
          </div>
          <div>
            <label
              htmlFor="note-details"
              className="mb-1 block text-[12px] font-medium text-canvas-secondary"
            >
              Details (optional)
            </label>
            <textarea
              id="note-details"
              rows={3}
              value={noteDetails}
              onChange={(e) => setNoteDetails(e.target.value)}
              placeholder="Add notes or study checklist…"
              className="linear-input w-full"
            />
          </div>
          {noteMutation.isError && <ErrorBanner error={noteMutation.error} />}
        </form>
      </AppDialog>
    </div>
  );
}
