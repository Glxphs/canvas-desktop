import React from "react";
import { useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { canvasApi } from "@/lib/canvasApi";
import type { CanvasCourse } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { Spinner } from "@/components/common/StateViews";
import { ModulesView } from "./ModulesView";
import { SyllabusView } from "./SyllabusView";
import { AssignmentsView } from "./AssignmentsView";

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

  if (course.default_view === "modules") return <ModulesView />;
  if (course.default_view === "syllabus") return <SyllabusView />;
  if (course.default_view === "assignments") return <AssignmentsView />;

  if (course.default_view === "wiki") {
    if (frontPageQ.isLoading) return <Spinner label="Loading home page..." />;
    if (frontPageQ.data?.body) {
      return (
        <div className="mx-auto max-w-4xl p-6">
          <h2 className="mb-4 text-xl font-bold">{frontPageQ.data.title}</h2>
          <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
            <CanvasHtmlRenderer html={frontPageQ.data.body} />
          </div>
        </div>
      );
    }
  }

  // Fallback to Modules view when no front page is set
  return <ModulesView />;
};
