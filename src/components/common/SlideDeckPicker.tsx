import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMatch } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { isPdfFile } from "@/lib/localData";
import { websiteFileToCanvasFile } from "@/lib/courseWebsiteParser";
import { useCourseWebsite } from "@/hooks/useCourseWebsite";
import { useAppStore } from "@/store/useAppStore";
import type { CanvasFile } from "@/types/canvas";

interface SlideCandidate {
  key: string;
  file: CanvasFile;
  label: string;
  group: string;
  source: "website" | "canvas";
  priority: number;
}

const SLIDE_SECTION_RE = /lecture|slide|note|chapter|week|topic|handout/i;

function isWebsitePdf(ext: string, fileName: string, mimeType: string): boolean {
  return (
    ext.toLowerCase() === "pdf" ||
    fileName.toLowerCase().endsWith(".pdf") ||
    mimeType.toLowerCase().includes("pdf")
  );
}

/**
 * Compact one-click dropdown that lets the student pick any PDF from the current
 * course (Canvas Files + parsed Course Website lecture notes) directly from the
 * lecture player without navigating away from the video.
 */
export const SlideDeckPicker: React.FC<{
  /** Preferred popover direction relative to the trigger button. */
  placement?: "down" | "up";
  /** Horizontal alignment of the popover relative to the trigger. */
  align?: "left" | "right";
  /** Compact icon+short-label variant for tight toolbars. */
  compact?: boolean;
}> = ({ placement = "down", align = "left", compact = false }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const courseIdParam = useMatch("/courses/:courseId/*")?.params.courseId;
  const cid = Number(courseIdParam);
  const hasCourseId = Number.isFinite(cid) && cid > 0;

  const previewFile = useAppStore((s) => s.previewFile);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);

  const filesQ = useQuery({
    queryKey: ["files", cid, null, ""],
    queryFn: () => canvasApi.getCourseFiles(cid),
    enabled: open && hasCourseId,
    staleTime: 3 * 60 * 1000,
    retry: false,
  });

  const web = useCourseWebsite(cid, undefined, { enabled: open && hasCourseId });

  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => searchInputRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const candidates = useMemo<SlideCandidate[]>(() => {
    const list: SlideCandidate[] = [];
    const seenUrls = new Set<string>();

    // 1. Course Website PDFs (lecture notes & slides prioritized first)
    if (web.parsed) {
      let idx = 0;
      for (const sec of web.parsed.sections) {
        const isSlideGroup = SLIDE_SECTION_RE.test(sec.title);
        for (const f of sec.files) {
          if (!isWebsitePdf(f.ext, f.fileName, f.mimeType)) continue;
          if (seenUrls.has(f.url)) continue;
          seenUrls.add(f.url);
          const canvasFile = websiteFileToCanvasFile(f, idx++);
          list.push({
            key: `web:${f.url}`,
            file: canvasFile,
            label: f.title || f.fileName,
            group: sec.title || "Course Website",
            source: "website",
            priority: isSlideGroup ? 0 : 2,
          });
        }
      }
    }

    // 2. Canvas Course Files PDFs
    for (const f of filesQ.data ?? []) {
      if (!isPdfFile(f)) continue;
      if (f.url && seenUrls.has(f.url)) continue;
      if (f.url) seenUrls.add(f.url);
      const label = f.display_name || f.filename || `File ${f.id}`;
      const isSlideName = SLIDE_SECTION_RE.test(label);
      list.push({
        key: `canvas:${f.id}`,
        file: f,
        label,
        group: "Canvas Files",
        source: "canvas",
        priority: isSlideName ? 1 : 3,
      });
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
  }, [filesQ.data, web.parsed]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        (c.file.filename ?? "").toLowerCase().includes(q)
    );
  }, [candidates, query]);

  const grouped = useMemo(() => {
    const groups: Array<{ title: string; source: "website" | "canvas"; items: SlideCandidate[] }> =
      [];
    const byTitle = new Map<string, SlideCandidate[]>();
    for (const item of filtered) {
      const k = `${item.source}:${item.group}`;
      let arr = byTitle.get(k);
      if (!arr) {
        arr = [];
        byTitle.set(k, arr);
        groups.push({ title: item.group, source: item.source, items: arr });
      }
      arr.push(item);
    }
    return groups;
  }, [filtered]);

  const allPlaylistFiles = useMemo(() => filtered.map((c) => c.file), [filtered]);

  if (!hasCourseId) return null;

  const activePdfOpen = previewFile && isPdfFile(previewFile);
  const triggerLabel = activePdfOpen
    ? previewFile.display_name || previewFile.filename || "Slides"
    : compact
      ? "Slides"
      : "Pick slides";
  const isLoading = (filesQ.isLoading || web.isLoading) && candidates.length === 0;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          activePdfOpen
            ? `Open slide deck: ${triggerLabel} — click to switch PDF`
            : "Open a slide PDF from this course in the side panel"
        }
        className={`linear-ghost-btn bordered inline-flex max-w-[200px] items-center gap-1.5 ${
          open ? "active" : ""
        }`}
      >
        <FolderOpen size={13} className="shrink-0" />
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown size={11} className="shrink-0 opacity-75" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose slide PDF"
          className={`lecture-slide-picker ${
            align === "right" ? "right-0" : "left-0"
          } ${placement === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}
        >
          <div className="flex items-center gap-1.5 border-b border-canvas-border px-2.5 py-2">
            <Search size={12} className="shrink-0 text-canvas-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search course slide PDFs…"
              aria-label="Search course slide PDFs"
              className="min-w-0 flex-1 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear filter"
                className="text-canvas-muted hover:text-canvas-text"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto py-1">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-canvas-muted">
                <Loader2 size={13} className="animate-spin" /> Loading course PDFs…
              </div>
            ) : grouped.length === 0 ? (
              <div className="px-3 py-5 text-center text-[12px] text-canvas-muted">
                {candidates.length === 0
                  ? "No PDF files found in this course yet."
                  : "No matching slide PDFs."}
              </div>
            ) : (
              grouped.map((g) => (
                <div key={`${g.source}:${g.title}`} className="py-0.5">
                  <div className="flex items-center gap-1.5 px-2.5 py-1 text-[12.5px] font-semibold text-canvas-muted">
                    {g.source === "website" ? <Globe size={10} /> : <FileText size={10} />}
                    <span className="truncate">{g.title}</span>
                  </div>
                  {g.items.map((item) => {
                    const isOpen =
                      activePdfOpen &&
                      (previewFile.url === item.file.url || previewFile.id === item.file.id);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setPreviewFile(item.file, allPlaylistFiles);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-hover)] ${
                          isOpen
                            ? "bg-[var(--bg-selected)] font-medium text-[var(--accent-text)]"
                            : "text-canvas-text"
                        }`}
                      >
                        <FileText
                          size={12}
                          className={`shrink-0 ${
                            isOpen ? "text-[var(--accent-text)]" : "text-canvas-muted"
                          }`}
                        />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {isOpen && (
                          <Check size={12} className="shrink-0 text-[var(--accent-text)]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {activePdfOpen && (
            <div className="border-t border-canvas-border px-2 py-1.5">
              <button
                type="button"
                onClick={() => {
                  setPreviewFile(null);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded px-2 py-1 text-[11.5px] text-canvas-muted transition-colors hover:bg-[var(--bg-hover)] hover:text-canvas-text"
              >
                <X size={11} /> Close side-panel PDF
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
