import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText, PanelLeftClose, PanelLeftOpen, Search, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import {
  getRememberedSelectedItem,
  rememberCourseSectionPath,
  rememberSelectedItem,
} from "@/lib/workspaceMemory";
import type { CanvasPage } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import {
  DetailPageSkeleton,
  EmptyState,
  ErrorBanner,
  ReaderSkeleton,
} from "@/components/common/StateViews";

/** Lists the course's pages. When the Pages tab is disabled, Canvas refuses the
 *  list (404) but still serves pages linked from Modules, so list those instead. */
async function loadPages(cid: number): Promise<CanvasPage[]> {
  try {
    return await canvasApi.getPages(cid);
  } catch (listError) {
    const modules = await canvasApi.getModules(cid).catch(() => {
      throw listError;
    });
    const pages: CanvasPage[] = [];
    const seen = new Set<string>();
    for (const m of modules) {
      // Canvas omits `items` for large modules; fetch those separately.
      const items =
        m.items ?? (m.items_count > 0 ? await canvasApi.getModuleItems(cid, m.id) : []);
      for (const item of items) {
        if (item.type !== "Page" || !item.page_url || seen.has(item.page_url)) continue;
        seen.add(item.page_url);
        pages.push({ url: item.page_url, title: item.title });
      }
    }
    if (pages.length === 0) throw listError;
    return pages;
  }
}

export const PagesView: React.FC = () => {
  const { courseId, pageSlug } = useParams<{ courseId: string; pageSlug?: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [listCollapsed, setListCollapsed] = useState(false);

  const pagesQ = useQuery({
    queryKey: ["pages", cid],
    queryFn: () => loadPages(cid),
  });

  const rememberedSlug = getRememberedSelectedItem("pages", cid);
  const rememberedExists =
    rememberedSlug !== null &&
    (pagesQ.data?.some((p) => p.url === rememberedSlug) ?? false);
  const activeSlug =
    pageSlug ?? (rememberedExists ? rememberedSlug : null) ?? pagesQ.data?.[0]?.url ?? null;

  useEffect(() => {
    if (!Number.isFinite(cid) || !activeSlug) return;
    rememberSelectedItem("pages", cid, activeSlug);
    rememberCourseSectionPath(`/courses/${cid}/pages/${encodeURIComponent(activeSlug)}`);
  }, [cid, activeSlug]);

  // If navigated to bare `/courses/:cid/pages` with a remembered page, sync URL silently.
  useEffect(() => {
    if (!pageSlug && rememberedExists && rememberedSlug) {
      navigate(`/courses/${cid}/pages/${encodeURIComponent(rememberedSlug)}`, {
        replace: true,
      });
    }
  }, [cid, navigate, pageSlug, rememberedExists, rememberedSlug]);

  const pageDetailQ = useQuery({
    queryKey: ["page", cid, activeSlug],
    queryFn: () => canvasApi.getPage(cid, activeSlug!),
    enabled: Boolean(activeSlug),
  });

  if (pagesQ.isLoading) return <ReaderSkeleton />;
  if (pagesQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={pagesQ.error} onRetry={() => pagesQ.refetch()} />
      </div>
    );
  }

  const rawPages = pagesQ.data ?? [];
  const q = search.trim().toLowerCase();
  const pages = q
    ? rawPages.filter((p) => p.title.toLowerCase().includes(q))
    : rawPages;
  const pageHasVideo = Boolean(
    pageDetailQ.data?.body &&
      /rvcmedia\.ust\.hk|<video\b|data-rvc-path/i.test(pageDetailQ.data.body)
  );

  if (rawPages.length === 0) {
    return (
      <EmptyState
        icon={<FileText size={28} />}
        title="No pages published"
        description="Course wiki pages will appear here."
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setListCollapsed((v) => !v)}
            aria-expanded={!listCollapsed}
            title={listCollapsed ? "Show pages list" : "Hide pages list for wider reading/video"}
            aria-label={listCollapsed ? "Show pages list" : "Hide pages list"}
            className="linear-icon-btn h-7 w-7"
          >
            {listCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
          </button>
          <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
            <Search size={12} className="text-canvas-muted" />
            <input
              aria-label="Search pages"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search pages…"
              className="w-44 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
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
        </div>
        <span className="tabular-nums">{pages.length} pages</span>
      </div>
      {pages.length === 0 ? (
        <EmptyState
          icon={<FileText size={28} />}
          title="No matching pages"
          description="Try a different search term or clear your filter."
          action={
            <button
              type="button"
              onClick={() => setSearch("")}
              className="linear-ghost-btn bordered"
            >
              Clear search
            </button>
          }
        />
      ) : (
      <div className={`reader-layout min-h-0 flex-1 ${listCollapsed ? "list-collapsed" : ""}`}>
      {!listCollapsed && (
      <div className="reader-list bg-[var(--bg-sidebar)]" data-scroll-key={`pages-list-${cid}`}>
        {pages.map((p) => {
          const active = activeSlug === p.url;
          return (
            <button
              key={p.url}
              type="button"
              aria-current={active ? "true" : undefined}
              onClick={() =>
                navigate(`/courses/${cid}/pages/${encodeURIComponent(p.url)}`)
              }
              className={`reader-option block w-full text-left ${active ? "active" : ""}`}
            >
              <div className="truncate text-[13px] font-medium text-canvas-text">
                {p.title}
              </div>
              {p.updated_at && (
                <div className="mt-0.5 text-[11.5px] text-canvas-muted tabular-nums">
                  Updated {formatDateShort(p.updated_at)}
                </div>
              )}
            </button>
          );
        })}
      </div>
      )}

      <div className="reader-pane" data-scroll-key={`pages-reader-${cid}`}>
        {pageDetailQ.isLoading ? (
          <DetailPageSkeleton />
        ) : pageDetailQ.isError ? (
          <ErrorBanner
            error={pageDetailQ.error}
            onRetry={() => pageDetailQ.refetch()}
          />
        ) : pageDetailQ.data ? (
          <div className={`min-w-0 wrap-anywhere ${pageHasVideo ? "max-w-none" : "max-w-3xl"}`}>
            <h2 className="text-[20px] font-semibold tracking-tight text-canvas-text">
              {pageDetailQ.data.title}
            </h2>
            <div className="mt-1 text-[12px] text-canvas-muted">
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
