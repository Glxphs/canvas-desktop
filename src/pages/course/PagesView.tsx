import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const PagesView: React.FC = () => {
  const { courseId, pageSlug } = useParams<{ courseId: string; pageSlug?: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();

  const pagesQ = useQuery({
    queryKey: ["pages", cid],
    queryFn: () => canvasApi.getPages(cid),
  });

  const activeSlug = pageSlug ?? pagesQ.data?.[0]?.url ?? null;

  const pageDetailQ = useQuery({
    queryKey: ["page", cid, activeSlug],
    queryFn: () => canvasApi.getPage(cid, activeSlug!),
    enabled: Boolean(activeSlug),
  });

  if (pagesQ.isLoading) return <Spinner label="Loading pages..." />;
  if (pagesQ.isError) return <div className="p-6"><ErrorBanner error={pagesQ.error} /></div>;

  const pages = pagesQ.data ?? [];

  return (
    <div className="mx-auto max-w-6xl p-6">
      <h2 className="mb-4 text-xl font-bold">Pages</h2>
      {pages.length === 0 ? (
        <EmptyState
          icon={<FileText size={32} />}
          title="No pages published"
          description="Course wiki pages will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
          <div className="space-y-1.5 lg:col-span-1">
            {pages.map((p) => (
              <button
                key={p.url}
                onClick={() => navigate(`/courses/${cid}/pages/${encodeURIComponent(p.url)}`)}
                className={`block w-full rounded-lg border px-3 py-2 text-left text-xs transition ${
                  activeSlug === p.url
                    ? "border-canvas-primary bg-canvas-primary/10 font-semibold text-canvas-primary"
                    : "border-canvas-border bg-canvas-surface hover:bg-canvas-surface-alt"
                }`}
              >
                <div className="truncate">{p.title}</div>
                <div className="text-[10px] text-canvas-muted">
                  Updated {formatDateShort(p.updated_at)}
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-3">
            {pageDetailQ.isLoading ? (
              <Spinner />
            ) : pageDetailQ.data ? (
              <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
                <h3 className="text-xl font-bold">{pageDetailQ.data.title}</h3>
                <div className="mt-1 text-xs text-canvas-muted">
                  Last updated {formatDateShort(pageDetailQ.data.updated_at)}
                </div>
                <div className="mt-4 border-t border-canvas-border pt-4">
                  <CanvasHtmlRenderer html={pageDetailQ.data.body} />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
