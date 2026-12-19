import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, CalendarClock, CheckCircle2, ClipboardList, FolderOpen, Megaphone, MessageSquare, Plus, Sparkles } from "lucide-react";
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

  const coursesQ = useQuery({ queryKey: ["courses"], queryFn: () => canvasApi.getCourses("active") });
  const colorsQ = useQuery({ queryKey: ["colors"], queryFn: () => canvasApi.getColors() });
  const todoQ = useQuery({ queryKey: ["todo"], queryFn: () => canvasApi.getTodo() });
  const missingQ = useQuery({ queryKey: ["missing-submissions"], queryFn: () => canvasApi.getMissingSubmissions() });
  const upcomingQ = useQuery({ queryKey: ["upcoming-events"], queryFn: () => canvasApi.getUpcomingEvents() });
  const plannerRange = useMemo(() => {
    const start = new Date(); const end = new Date();
    start.setDate(start.getDate() - 2); end.setDate(end.getDate() + 14);
    return { start: start.toISOString(), end: end.toISOString() };
  }, []);
  const plannerQ = useQuery({ queryKey: ["planner", plannerRange.start.slice(0, 10)], queryFn: () => canvasApi.getPlannerItems(plannerRange.start, plannerRange.end), enabled: viewMode === "planner" });
  const overrideMutation = useMutation({ mutationFn: ({ type, id, done }: { type: string; id: number; done: boolean }) => canvasApi.setPlannerOverride(type, id, done), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["planner"] }) });
  const noteMutation = useMutation({ mutationFn: () => canvasApi.createPlannerNote(noteTitle, noteDetails, `${noteDate}T23:59:00Z`), onSuccess: () => { setNoteOpen(false); setNoteTitle(""); setNoteDetails(""); queryClient.invalidateQueries({ queryKey: ["planner"] }); } });

  const colors = colorsQ.data?.custom_colors ?? {};
  const courses = coursesQ.data ?? [];
  const todoItems = todoQ.data ?? [];
  const missingItems = missingQ.data ?? [];
  const upcomingItems = upcomingQ.data ?? [];
  if (coursesQ.isLoading) return <Spinner label="Loading your Canvas dashboard..." />;
  if (coursesQ.isError) return <div className="p-6"><ErrorBanner error={coursesQ.error} onRetry={() => coursesQ.refetch()} /></div>;

  return (
    <div className="mx-auto flex max-w-[1480px] flex-col gap-7 px-5 py-7 sm:px-7 lg:px-9 lg:py-8">
      <div className="flex flex-col gap-5 border-b border-canvas-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-canvas-muted"><Sparkles size={14} className="text-canvas-primary" />Academic workspace</div>
          <h1 className="text-3xl font-semibold tracking-[-0.03em]">Good to see you.</h1>
          <p className="mt-2 text-sm text-canvas-muted">{courses.length} active course{courses.length === 1 ? "" : "s"} in your current Canvas workspace.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-canvas-border bg-canvas-surface p-1 text-xs shadow-sm">
            <button onClick={() => setViewMode("cards")} className={`rounded-lg px-3.5 py-2 font-medium transition ${viewMode === "cards" ? "bg-canvas-primary text-white shadow-sm" : "text-canvas-muted hover:text-canvas-text"}`}>Overview</button>
            <button onClick={() => setViewMode("planner")} className={`rounded-lg px-3.5 py-2 font-medium transition ${viewMode === "planner" ? "bg-canvas-primary text-white shadow-sm" : "text-canvas-muted hover:text-canvas-text"}`}>Planner</button>
          </div>
          {viewMode === "planner" && <button onClick={() => setNoteOpen(true)} className="flex items-center gap-2 rounded-xl bg-canvas-primary px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-canvas-primary-hover"><Plus size={15} />New note</button>}
        </div>
      </div>

      {viewMode === "cards" ? <Overview courses={courses} colors={colors} todoQ={todoQ} todoItems={todoItems} missingItems={missingItems} upcomingQ={upcomingQ} upcomingItems={upcomingItems} navigate={navigate} /> : <Planner plannerQ={plannerQ} overrideMutation={overrideMutation} navigate={navigate} />}
      {noteOpen && <NoteModal noteTitle={noteTitle} setNoteTitle={setNoteTitle} noteDate={noteDate} setNoteDate={setNoteDate} noteDetails={noteDetails} setNoteDetails={setNoteDetails} close={() => setNoteOpen(false)} save={() => noteMutation.mutate()} disabled={!noteTitle.trim() || noteMutation.isPending} />}
    </div>
  );
};

function Overview({ courses, colors, todoQ, todoItems, missingItems, upcomingQ, upcomingItems, navigate }: { courses: any[]; colors: Record<string, string>; todoQ: any; todoItems: any[]; missingItems: any[]; upcomingQ: any; upcomingItems: any[]; navigate: Navigate }) {
  return (
    <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_320px]">
      <section className="min-w-0">
        <div className="mb-4 flex items-center justify-between"><div><h2 className="text-base font-semibold">Your courses</h2><p className="mt-1 text-xs text-canvas-muted">Pick up where you left off.</p></div><span className="rounded-full bg-canvas-surface-alt px-2.5 py-1 text-[11px] font-medium text-canvas-muted">{courses.length} enrolled</span></div>
        {courses.length === 0 ? <EmptyState title="No active courses" description="Courses you are enrolled in on Canvas will appear here." /> : <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">{courses.map((course) => <CourseCard key={course.id} course={course} color={colors[`course_${course.id}`] ?? fallbackCourseColor(course.id)} navigate={navigate} />)}</div>}
      </section>
      <aside className="space-y-4">
        <DashboardSection icon={<ClipboardList size={16} />} title="To do" count={todoItems.length}>{todoQ.isLoading ? <Spinner /> : todoItems.length === 0 ? <p className="text-xs text-canvas-muted">Nothing on your to-do list.</p> : <div className="space-y-1">{todoItems.slice(0, 7).map((item, idx) => <button key={`${item.assignment?.id ?? idx}`} onClick={() => item.assignment && item.course_id && navigate(`/courses/${item.course_id}/assignments/${item.assignment.id}`)} className="interactive-row block w-full rounded-xl px-2.5 py-2.5 text-left hover:bg-canvas-surface-alt"><div className="line-clamp-1 text-xs font-semibold">{item.assignment?.name ?? item.type}</div><div className="mt-1 text-[11px] text-canvas-muted">{item.context_name} · {formatDateShort(item.assignment?.due_at)}</div></button>)}</div>}</DashboardSection>
        {missingItems.length > 0 && <DashboardSection icon={<AlertTriangle size={16} />} title="Missing" count={missingItems.length} tone="warning"><div className="space-y-1">{missingItems.slice(0, 5).map((a) => <button key={a.id} onClick={() => navigate(`/courses/${a.course_id}/assignments/${a.id}`)} className="interactive-row block w-full rounded-xl px-2.5 py-2.5 text-left hover:bg-amber-100/70 dark:hover:bg-amber-900/25"><div className="line-clamp-1 text-xs font-semibold">{a.name}</div><div className="mt-1 text-[11px] opacity-75">Due {formatDateShort(a.due_at)}</div></button>)}</div></DashboardSection>}
        <DashboardSection icon={<CalendarClock size={16} />} title="Coming up">{upcomingQ.isLoading ? <Spinner /> : upcomingItems.length === 0 ? <p className="text-xs text-canvas-muted">Nothing coming up in the next week.</p> : <div className="space-y-1">{upcomingItems.slice(0, 6).map((ev) => <button key={String(ev.id)} onClick={() => ev.assignment ? navigate(`/courses/${ev.assignment.course_id}/assignments/${ev.assignment.id}`) : navigate("/calendar")} className="interactive-row block w-full rounded-xl px-2.5 py-2.5 text-left hover:bg-canvas-surface-alt"><div className="line-clamp-1 text-xs font-semibold">{ev.title}</div><div className="mt-1 text-[11px] text-canvas-muted">{ev.context_name ?? "Event"} · {formatDateShort(ev.start_at)}</div></button>)}</div>}</DashboardSection>
      </aside>
    </div>
  );
}

function CourseCard({ course, color, navigate }: { course: any; color: string; navigate: Navigate }) {
  const enrollment = course.enrollments?.find((e: any) => e.type === "student" || e.computed_current_score !== undefined);
  const score = enrollment?.computed_current_score ?? enrollment?.current_score;
  const grade = enrollment?.computed_current_grade ?? enrollment?.current_grade;
  return <article className="group flex min-h-[248px] flex-col overflow-hidden rounded-2xl border border-canvas-border bg-canvas-surface shadow-[0_1px_2px_rgb(15_23_42/0.04)] transition hover:-translate-y-0.5 hover:border-canvas-primary/35 hover:shadow-[0_16px_30px_rgb(15_23_42/0.08)]">
    <button onClick={() => navigate(`/courses/${course.id}`)} className="relative h-32 w-full overflow-hidden text-left" style={{ backgroundColor: color }}>
      {course.image_download_url && <img src={course.image_download_url} alt="" className="h-full w-full object-cover opacity-85 transition duration-500 group-hover:scale-105" />}
      <div className="absolute inset-0 bg-black/10" />
      <div className="absolute bottom-3 left-4 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/85">{course.course_code || "Canvas course"}</div>
      {(score !== null && score !== undefined) || grade ? <span className="absolute right-3 top-3 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-bold text-slate-900 shadow-sm">{grade ? `${grade} ` : ""}{score !== null && score !== undefined ? `${score.toFixed(1)}%` : ""}</span> : null}
    </button>
    <div className="flex flex-1 flex-col p-4"><button onClick={() => navigate(`/courses/${course.id}`)} className="text-left"><h3 className="line-clamp-2 text-[15px] font-semibold leading-snug transition group-hover:text-canvas-primary">{course.name}</h3><p className="mt-1 truncate text-xs text-canvas-muted">{course.term?.name ?? "Active course"}</p></button>
      <div className="mt-auto flex items-center gap-1 border-t border-canvas-border pt-3 text-canvas-muted"><ToolButton label="Announcements" icon={<Megaphone size={15} />} onClick={() => navigate(`/courses/${course.id}/announcements`)} /><ToolButton label="Assignments" icon={<ClipboardList size={15} />} onClick={() => navigate(`/courses/${course.id}/assignments`)} /><ToolButton label="Discussions" icon={<MessageSquare size={15} />} onClick={() => navigate(`/courses/${course.id}/discussions`)} /><ToolButton label="Files" icon={<FolderOpen size={15} />} onClick={() => navigate(`/courses/${course.id}/files`)} /><ToolButton label="Open course" icon={<ArrowUpRight size={15} />} onClick={() => navigate(`/courses/${course.id}`)} className="ml-auto text-canvas-primary" /></div>
    </div>
  </article>;
}

function ToolButton({ label, icon, onClick, className = "" }: { label: string; icon: React.ReactNode; onClick: () => void; className?: string }) { return <button title={label} aria-label={label} onClick={onClick} className={`rounded-lg p-2 transition hover:bg-canvas-surface-alt hover:text-canvas-text ${className}`}>{icon}</button>; }

function Planner({ plannerQ, overrideMutation, navigate }: { plannerQ: any; overrideMutation: any; navigate: Navigate }) {
  return <section className="max-w-4xl"><div className="mb-4 rounded-2xl border border-canvas-border bg-canvas-surface px-5 py-4"><p className="text-sm font-semibold">Next two weeks</p><p className="mt-1 text-xs text-canvas-muted">Track assignments, quizzes, and personal notes in one place.</p></div><div className="space-y-2.5">{plannerQ.isLoading && <Spinner label="Loading planner items..." />}{plannerQ.isError && <ErrorBanner error={plannerQ.error} />}{plannerQ.data && plannerQ.data.length === 0 && <EmptyState title="Nothing planned" description="No assignments, quizzes, or notes in this 2-week window." />}{plannerQ.data?.map((item: any) => { const title = item.plannable.title ?? item.plannable.name ?? "Item"; const done = item.planner_override?.marked_complete || (item.submissions && item.submissions.submitted) || false; const date = item.plannable_date ?? item.plannable.due_at ?? item.plannable.todo_date; const canOpen = item.course_id && (item.plannable_type === "assignment" || item.plannable_type === "quiz"); return <div key={`${item.plannable_type}-${item.plannable_id}`} className="flex items-start gap-3 rounded-2xl border border-canvas-border bg-canvas-surface p-4"><button onClick={() => overrideMutation.mutate({ type: item.plannable_type, id: item.plannable_id, done: !done })} aria-label={done ? "Mark incomplete" : "Mark complete"} className={`mt-0.5 transition ${done ? "text-emerald-600" : "text-canvas-muted hover:text-canvas-primary"}`}><CheckCircle2 size={19} /></button><div className="min-w-0 flex-1"><button onClick={() => { if (canOpen) navigate(item.plannable_type === "quiz" ? `/courses/${item.course_id}/quizzes/${item.plannable_id}` : `/courses/${item.course_id}/assignments/${item.plannable_id}`); }} className={`text-left text-sm font-semibold ${done ? "text-canvas-muted line-through" : "hover:text-canvas-primary"}`}>{title}</button><div className="mt-1 text-xs text-canvas-muted">{item.context_name ?? item.plannable_type} · {formatDateShort(date)}{item.plannable.points_possible ? ` · ${item.plannable.points_possible} pts` : ""}</div></div></div>; })}</div></section>;
}

function NoteModal({ noteTitle, setNoteTitle, noteDate, setNoteDate, noteDetails, setNoteDetails, close, save, disabled }: { noteTitle: string; setNoteTitle: (value: string) => void; noteDate: string; setNoteDate: (value: string) => void; noteDetails: string; setNoteDetails: (value: string) => void; close: () => void; save: () => void; disabled: boolean }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm" onClick={close}><div className="surface-elevated w-full max-w-md rounded-2xl border border-canvas-border bg-canvas-surface p-6" onClick={(e) => e.stopPropagation()}><h3 className="text-lg font-semibold tracking-tight">New planner note</h3><p className="mt-1 text-xs text-canvas-muted">Add a reminder to your Canvas planning view.</p><div className="mt-5 space-y-3"><input value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="Note title" className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm outline-none transition focus:border-canvas-primary" /><input type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm outline-none transition focus:border-canvas-primary" /><textarea value={noteDetails} onChange={(e) => setNoteDetails(e.target.value)} placeholder="Details (optional)" rows={3} className="w-full resize-none rounded-xl border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm outline-none transition focus:border-canvas-primary" /></div><div className="mt-5 flex justify-end gap-2"><button onClick={close} className="rounded-xl border border-canvas-border px-3.5 py-2 text-xs font-medium transition hover:bg-canvas-surface-alt">Cancel</button><button disabled={disabled} onClick={save} className="rounded-xl bg-canvas-primary px-4 py-2 text-xs font-semibold text-white transition hover:bg-canvas-primary-hover disabled:opacity-60">Save note</button></div></div></div>;
}

function DashboardSection({ icon, title, count, tone = "default", children }: { icon: React.ReactNode; title: string; count?: number; tone?: "default" | "warning"; children: React.ReactNode }) {
  const warning = tone === "warning";
  return <section className={`rounded-2xl border p-4 ${warning ? "border-amber-300/80 bg-amber-50 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/25 dark:text-amber-100" : "border-canvas-border bg-canvas-surface"}`}><div className="mb-3 flex items-center justify-between"><h2 className="flex items-center gap-2 text-sm font-semibold"><span className={warning ? "text-amber-600 dark:text-amber-300" : "text-canvas-primary"}>{icon}</span>{title}</h2>{count !== undefined && <span className="text-[11px] font-medium opacity-60">{count}</span>}</div>{children}</section>;
}

type Navigate = ReturnType<typeof useNavigate>;
