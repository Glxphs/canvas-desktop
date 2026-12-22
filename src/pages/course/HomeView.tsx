import React from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format, isToday, isTomorrow } from "date-fns";
import { canvasApi } from "@/lib/canvasApi";
import { isGradeHidden } from "@/lib/privacy";
import { submissionClosedReason } from "@/lib/submissionStatus";
import { rememberSelectedItem } from "@/lib/workspaceMemory";
import { useAppStore } from "@/store/useAppStore";
import type { CanvasAssignment, CanvasCourse } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { PrivateValue } from "@/components/common/PrivateValue";
import { DetailPageSkeleton } from "@/components/common/StateViews";
import { isCompletedAssignment } from "@/pages/AllAssignmentsPage";
import { ModulesView } from "./ModulesView";
import { SyllabusView } from "./SyllabusView";
import { AssignmentsView } from "./AssignmentsView";

function dueLabel(dueMs: number): string {
  const d = new Date(dueMs);
  if (isToday(d)) return `Today, ${format(d, "h:mm a")}`;
  if (isTomorrow(d)) return `Tomorrow, ${format(d, "h:mm a")}`;
  return format(d, "EEE, MMM d");
}

/** Splits open, dated work into overdue (newest first) and upcoming (soonest first). */
function openWork(assignments: CanvasAssignment[]) {
  const now = Date.now();
  const dated = assignments
    .filter((a) => a.due_at && !isCompletedAssignment(a))
    .map((a) => ({ a, dueMs: Date.parse(a.due_at!) }));
  return {
    overdue: dated
      .filter((x) => x.dueMs <= now && !submissionClosedReason(x.a, now))
      .sort((x, y) => y.dueMs - x.dueMs),
    upcoming: dated.filter((x) => x.dueMs > now).sort((x, y) => x.dueMs - y.dueMs),
  };
}

/** What is due, what is new, and where the grade stands, beside the course's own home page. */
const CourseGlance: React.FC<{ course: CanvasCourse }> = ({ course }) => {
  const privacy = useAppStore((s) => s.privacy);
  const assignmentsQ = useQuery({
    queryKey: ["assignments", course.id],
    queryFn: () => canvasApi.getAssignments(course.id),
  });
  const announcementsQ = useQuery({
    queryKey: ["announcements", course.id],
    queryFn: () => canvasApi.getAnnouncements(course.id),
    retry: false,
  });

  const assignments = assignmentsQ.data ?? [];
  const { overdue, upcoming } = openWork(assignments);
  const work = [
    ...overdue.slice(0, 2).map((x) => ({ ...x, late: true })),
    ...upcoming.slice(0, 4).map((x) => ({ ...x, late: false })),
  ];
  const announcements = announcementsQ.data ?? [];
  const enrollment =
    course.enrollments?.find((e) => e.type === "student" || e.type === "StudentEnrollment") ??
    course.enrollments?.find((e) => e.computed_current_score != null);
  const score = enrollment?.computed_current_score;
  const letter = enrollment?.computed_current_grade;

  return (
    <aside className="course-home-rail" aria-label="Course at a glance">
      <section>
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <h2>Due next</h2>
          <Link
            to={`/courses/${course.id}/assignments`}
            className="text-[12.5px] font-medium text-[var(--accent-text)] hover:underline"
          >
            All assignments
          </Link>
        </div>
        {assignmentsQ.isLoading ? (
          <div className="skeleton mt-2 h-9 rounded-md" />
        ) : assignmentsQ.isError ? (
          <p className="py-1.5 text-[13px] text-canvas-muted">
            Couldn't load assignments.{" "}
            <button
              type="button"
              onClick={() => assignmentsQ.refetch()}
              className="font-medium text-[var(--accent-text)] hover:underline"
            >
              Try again
            </button>
          </p>
        ) : work.length === 0 ? (
          <p className="py-1.5 text-[13px] text-canvas-muted">Nothing due right now.</p>
        ) : (
          work.map(({ a, dueMs, late }, idx) => (
            <Link
              key={a.id}
              to={`/courses/${course.id}/assignments/${a.id}`}
              className={`-mx-2 block rounded-md px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)] ${
                idx > 1 ? "rail-extra" : ""
              }`}
            >
              <span className="block truncate text-[13.5px] font-medium text-canvas-text">
                {a.name}
              </span>
              <span
                className={`text-[12.5px] tabular-nums ${
                  late ? "font-medium text-[var(--status-urgent-text)]" : "text-canvas-secondary"
                }`}
              >
                {late ? `Missing, was due ${format(dueMs, "MMM d")}` : dueLabel(dueMs)}
              </span>
            </Link>
          ))
        )}
      </section>

      {announcements.length > 0 && (
        <section>
          <h2 className="mb-1">Announcements</h2>
          {announcements.slice(0, 3).map((ann, idx) => (
            <Link
              key={ann.id}
              to={`/courses/${course.id}/announcements`}
              onClick={() => rememberSelectedItem("announcements", course.id, String(ann.id))}
              className={`-mx-2 block rounded-md px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)] ${
                idx > 0 ? "rail-extra" : ""
              }`}
            >
              <span
                className={`line-clamp-2 text-[13.5px] leading-snug text-canvas-text ${
                  ann.read_state === "unread" ? "font-semibold" : "font-medium"
                }`}
              >
                {ann.title}
              </span>
              <span className="text-[12.5px] text-canvas-secondary tabular-nums">
                {ann.read_state === "unread" && (
                  <span className="font-medium text-[var(--accent-text)]">Unread, </span>
                )}
                {ann.posted_at ? format(new Date(ann.posted_at), "MMM d") : ""}
              </span>
            </Link>
          ))}
        </section>
      )}

      {score != null && (
        <section className="rail-extra">
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <h2>Current grade</h2>
            <Link
              to={`/courses/${course.id}/grades`}
              className="text-[12.5px] font-medium text-[var(--accent-text)] hover:underline"
            >
              Details
            </Link>
          </div>
          <PrivateValue
            hidden={isGradeHidden(privacy)}
            placeholder="Hidden"
            allowReveal
            revealLabel="Reveal current grade"
            className="text-[15px] font-semibold text-canvas-text tabular-nums"
          >
            {[letter, `${score.toFixed(1)}%`].filter(Boolean).join(", ")}
          </PrivateValue>
        </section>
      )}
    </aside>
  );
};

export const HomeView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { course } = useOutletContext<{ course: CanvasCourse }>();

  const frontPageQ = useQuery({
    queryKey: ["front-page", cid],
    queryFn: () => canvasApi.getFrontPage(cid),
    enabled: course.default_view === "wiki",
    retry: false,
  });

  let content: React.ReactNode = <ModulesView />;
  if (course.default_view === "syllabus") content = <SyllabusView />;
  else if (course.default_view === "assignments") content = <AssignmentsView />;
  else if (course.default_view === "wiki" && frontPageQ.isLoading) content = <DetailPageSkeleton />;
  else if (course.default_view === "wiki" && frontPageQ.data?.body) {
    content = (
      <div className="max-w-4xl px-7 py-6">
        <h2 className="mb-4 text-[20px] font-semibold tracking-tight text-canvas-text">
          {frontPageQ.data.title}
        </h2>
        <CanvasHtmlRenderer html={frontPageQ.data.body} />
      </div>
    );
  }

  return (
    <div className="course-home">
      <div className="course-home-main">{content}</div>
      <CourseGlance course={course} />
    </div>
  );
};
