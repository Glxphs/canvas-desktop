import React, { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  Eraser,
  FolderOpen,
  Highlighter,
  ImagePlus,
  Link2,
  Link2Off,
  Loader2,
  Minus,
  MousePointer2,
  MoveUpRight,
  Paperclip,
  Pen,
  Play,
  Presentation,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { DocumentGate, Viewer, useDocument, useDocuments } from "@embedpdf/react/runtime";
import type { OpenInput } from "@embedpdf/react/runtime";
import { Stage, stagePlugin, useStage, useStageEvent, useStageState } from "@embedpdf/react/stage";
import { RenderLayer, renderPlugin } from "@embedpdf/react/render";
import { SelectionLayer, selectionPlugin } from "@embedpdf/react/selection";
import {
  interactionPlugin,
  useInteraction,
  useInteractionEvent,
  useInteractionState,
} from "@embedpdf/react/interaction";
import {
  AnnotationLayer,
  annotationPlugin,
  useAnnotation,
  useAnnotationState,
} from "@embedpdf/react/annotation";
import { FormLayer, formPlugin } from "@embedpdf/react/form";
import { historyPlugin, useHistory, useHistoryState } from "@embedpdf/react/history";
import { canvasApi } from "@/lib/canvasApi";
import { engine } from "@/lib/pdfEngine";
import { toLocalMediaProxyUrl } from "@/lib/htmlSanitizer";
import {
  annotatedPdfKeyFor,
  getAnnotatedPdf,
  removeAnnotatedPdf,
  upsertAnnotatedPdf,
  type AnnotatedPdfRecord,
} from "@/lib/localData";
import { submissionClosedReason } from "@/lib/submissionStatus";
import { formatDateTime } from "@/lib/format";
import { registerAnnotatorFlush } from "@/components/pdf/annotatorFlush";
import { useAppStore } from "@/store/useAppStore";
import { useFileIndexStore } from "@/store/useFileIndexStore";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import { clockTime } from "@/lib/transcript";
import {
  rgbaToGrayBase64,
  timestampsForSlide,
  type SlideDeckInput,
  type SlidePageInput,
} from "@/lib/slideSync";
import { getPdfViewState, savePdfViewState } from "@/lib/workspaceMemory";
import type { CanvasAssignment, CanvasFile } from "@/types/canvas";

type ToolId =
  | "pointer"
  | "ink"
  | "ink-highlight"
  | "eraser"
  | "free-text"
  | "square"
  | "circle"
  | "line"
  | "arrow"
  | "image";

type ShapeTool = "square" | "circle" | "line" | "arrow";
const SHAPES: Array<{ id: ShapeTool; label: string; icon: React.ReactNode }> = [
  { id: "square", label: "Rectangle", icon: <Square size={16} /> },
  { id: "circle", label: "Ellipse", icon: <Circle size={16} /> },
  { id: "line", label: "Line", icon: <Minus size={16} /> },
  { id: "arrow", label: "Arrow", icon: <MoveUpRight size={16} /> },
];

const INK_COLORS = ["#1f2328", "#1d4ed8", "#dc2626", "#15803d", "#7c3aed"];
const HIGHLIGHT_COLORS = ["#ffe14d", "#7ee08a", "#ff8fc7", "#7cc8ff"];
const PEN_WIDTHS = [1, 2, 4];
const HIGHLIGHT_WIDTHS = [8, 14, 22];
const TEXT_SIZES = [10, 14, 20];

/** Style per tool family, remembered across documents. */
interface ToolStyles {
  pen: { color: string; width: number };
  highlighter: { color: string; width: number };
  shape: { color: string; width: number };
  text: { color: string; size: number };
}
type StyleFamily = keyof ToolStyles;

const STYLES_KEY = "canvas-desktop-pdf-tool-styles";
const DEFAULT_STYLES: ToolStyles = {
  pen: { color: INK_COLORS[1], width: 2 },
  highlighter: { color: HIGHLIGHT_COLORS[0], width: 14 },
  shape: { color: INK_COLORS[2], width: 2 },
  text: { color: INK_COLORS[0], size: 14 },
};

function loadToolStyles(): ToolStyles {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STYLES_KEY) || "{}") as Partial<ToolStyles>;
    return {
      pen: { ...DEFAULT_STYLES.pen, ...saved.pen },
      highlighter: { ...DEFAULT_STYLES.highlighter, ...saved.highlighter },
      shape: { ...DEFAULT_STYLES.shape, ...saved.shape },
      text: { ...DEFAULT_STYLES.text, ...saved.text },
    };
  } catch {
    return DEFAULT_STYLES;
  }
}

function familyOf(tool: ToolId): StyleFamily | null {
  if (tool === "ink") return "pen";
  if (tool === "ink-highlight") return "highlighter";
  if (tool === "free-text") return "text";
  if (tool === "square" || tool === "circle" || tool === "line" || tool === "arrow") return "shape";
  return null;
}

/** The annotation fields a style family writes, for tool defaults and selected annotations. */
function fieldsFor(family: StyleFamily, st: ToolStyles): Record<string, unknown> {
  // The box colour follows the text: some viewers draw the text from it
  if (family === "text") return { fontColor: st.text.color, color: st.text.color, fontSize: st.text.size };
  return { color: st[family].color, strokeWidth: st[family].width };
}

const TOOLS_BY_FAMILY: Record<StyleFamily, string[]> = {
  pen: ["ink"],
  highlighter: ["ink-highlight"],
  shape: ["square", "circle", "line", "arrow"],
  text: ["free-text"],
};

/** What the eraser removes: drawn marks and shapes, not text boxes, images or form fields. */
const ERASABLE = new Set(["ink", "square", "circle", "line", "polygon", "polyline", "highlight"]);

const EDIT_PLUGINS = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  selectionPlugin(),
  annotationPlugin({
    tools: [
      // One annotation per stroke, so the eraser removes single strokes. Drawings
      // aren't selected after they're made: the next stroke starts right away.
      { id: "ink", ink: { groupStrokesMs: 0 }, afterCreate: { select: false } },
      {
        id: "ink-highlight",
        ink: { groupStrokesMs: 0, straighten: { deviationThreshold: 0.15, axisSnapDegrees: 15 } },
        afterCreate: { select: false },
      },
      { id: "square", afterCreate: { select: false } },
      { id: "circle", afterCreate: { select: false } },
      { id: "line", afterCreate: { select: false } },
      // Text boxes without a border
      { id: "free-text", defaults: { strokeWidth: 0 } },
      {
        id: "arrow",
        extends: "line",
        defaults: { lineEndings: { start: "none", end: "open-arrow" } },
      },
    ],
  }),
  formPlugin(),
  historyPlugin(),
];
// The untouched original: without the annotation plugin its marks are part of the page picture
const VIEW_PLUGINS = [stagePlugin(), renderPlugin(), interactionPlugin(), selectionPlugin()];

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

interface SaveContext {
  accountId: string;
  courseId: number | null;
  file: CanvasFile;
  key: string;
}

export interface PdfAnnotatorProps {
  file: CanvasFile;
  /** Proxy URL of the original PDF (local synced copy, Canvas or course website). */
  sourceUrl: string;
  accountId: string | undefined;
  /** Course the PDF was opened from; null outside a course. */
  courseId: number | null;
}

const PdfAnnotator: React.FC<PdfAnnotatorProps> = ({ file, sourceUrl, accountId, courseId }) => {
  const navigate = useNavigate();
  const key = annotatedPdfKeyFor(file);
  const [record, setRecord] = useState<AnnotatedPdfRecord | null>(() =>
    getAnnotatedPdf(accountId, key)
  );
  const effectiveCourseId = courseId ?? record?.courseId ?? null;
  const [showOriginal, setShowOriginal] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  /** The loaded PDF; `original` when it's the untouched original, shown read-only. */
  const [doc, setDoc] = useState<{ bytes: Uint8Array; id: string; original: boolean } | null>(null);
  // Follow the loaded document, not the toggle: they differ while the other version loads
  const readOnly = doc?.original ?? false;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const attachRef = useRef<HTMLDivElement | null>(null);
  const saveChainRef = useRef<Promise<string | null>>(Promise.resolve(null));
  const lastSaveFailedRef = useRef(false);
  /** Set by the editing chrome: saves pending edits now. */
  const flushRef = useRef<(() => Promise<unknown>) | null>(null);

  const ctx: SaveContext | null = accountId
    ? { accountId, courseId: courseId ?? record?.courseId ?? null, file, key }
    : null;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  // Load the annotated copy (or the original) as bytes for the engine
  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setLoadError(null);
    setSaveState("idle");
    setSaveError(null);
    setConfirmDiscard(false);
    (async () => {
      try {
        let url = sourceUrl;
        const existing = getAnnotatedPdf(accountId, key);
        if (existing && !showOriginal) {
          const found = await canvasApi.checkFilesExist([existing.path]).catch(() => null);
          if (found?.[existing.path]) {
            url = toLocalMediaProxyUrl(existing.path);
          } else if (found) {
            removeAnnotatedPdf(accountId, key);
            if (!cancelled) setRecord(null);
          }
        }
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Couldn't load the PDF (HTTP ${res.status}).`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!cancelled) {
          // Only an existing annotated copy has an original to compare with
          const original = showOriginal && existing !== null;
          setDoc({ bytes, id: `${key}:${original ? "original" : "mine"}:${Date.now()}`, original });
        }
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, key, sourceUrl, showOriginal, reloadToken]);

  /** Writes the edited PDF to the annotated copy and indexes it. */
  const persist = useCallback((pdf: Uint8Array, saveCtx: SaveContext): Promise<string | null> => {
    saveChainRef.current = saveChainRef.current.then(async () => {
      if (ctxRef.current?.key === saveCtx.key) setSaveState("saving");
      try {
        const path = await canvasApi.saveAnnotatedPdf(pdf, {
          accountId: saveCtx.accountId,
          courseId: saveCtx.courseId != null ? String(saveCtx.courseId) : "other",
          itemKey: saveCtx.key.replace(":", "-"),
          fileName: saveCtx.file.display_name || saveCtx.file.filename || "document.pdf",
        });
        const rec: AnnotatedPdfRecord = {
          key: saveCtx.key,
          courseId: saveCtx.courseId,
          file: saveCtx.file,
          path,
          savedAt: new Date().toISOString(),
        };
        lastSaveFailedRef.current = false;
        upsertAnnotatedPdf(saveCtx.accountId, rec);
        useAppStore.getState().bumpAnnotationsVersion();
        if (ctxRef.current?.key === saveCtx.key) {
          setRecord(rec);
          setSaveState("saved");
          setSaveError(null);
        }
        return path;
      } catch (e) {
        lastSaveFailedRef.current = true;
        if (ctxRef.current?.key === saveCtx.key) {
          setSaveState("error");
          setSaveError(e instanceof Error ? e.message : String(e));
        }
        return null;
      }
    });
    return saveChainRef.current;
  }, []);

  /** Saves pending edits, waits for any save in flight, and gives the saved copy's path. */
  const flushSave = useCallback(async (): Promise<string | null> => {
    if (flushRef.current) await flushRef.current();
    await saveChainRef.current;
    if (lastSaveFailedRef.current) return null;
    const c = ctxRef.current;
    return c ? getAnnotatedPdf(c.accountId, c.key)?.path ?? null : null;
  }, []);

  // The file panel waits for this before it closes or shows another file
  useEffect(() => registerAnnotatorFlush(flushSave), [flushSave]);

  const discard = async () => {
    if (!record || !accountId) return;
    await saveChainRef.current;
    try {
      await canvasApi.deleteAnnotatedPdf(record.path);
    } catch {
      // the index entry still goes; a stray file is harmless
    }
    removeAnnotatedPdf(accountId, key);
    useAppStore.getState().bumpAnnotationsVersion();
    setRecord(null);
    setShowOriginal(false);
    setConfirmDiscard(false);
    setReloadToken((n) => n + 1);
  };

  // Close the attach menu on outside click / Escape
  useEffect(() => {
    if (!attachOpen) return;
    const onDown = (e: MouseEvent) => {
      if (attachRef.current && !attachRef.current.contains(e.target as Node)) setAttachOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAttachOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachOpen]);

  const { data: assignments, isLoading: assignmentsLoading } = useQuery({
    queryKey: ["assignments", effectiveCourseId],
    queryFn: () => canvasApi.getAssignments(effectiveCourseId!),
    enabled: attachOpen && effectiveCourseId != null,
  });

  const uploadTargets = (assignments ?? [])
    .filter(
      (a: CanvasAssignment) =>
        a.submission_types?.includes("online_upload") && !submissionClosedReason(a)
    )
    .sort((a, b) => {
      const ad = a.due_at ? Date.parse(a.due_at) : Infinity;
      const bd = b.due_at ? Date.parse(b.due_at) : Infinity;
      const now = Date.now();
      // Upcoming first (soonest due), then past-due (most recent), then undated
      const rank = (d: number) => (d === Infinity ? 2 : d >= now ? 0 : 1);
      return rank(ad) - rank(bd) || (rank(ad) === 1 ? bd - ad : ad - bd);
    });

  const attachTo = async (a: CanvasAssignment) => {
    setAttachOpen(false);
    const path = await flushSave();
    if (!path || effectiveCourseId == null) return;
    navigate(`/courses/${effectiveCourseId}/assignments/${a.id}`, {
      state: { attachFiles: [path] },
    });
  };

  const saveLabel =
    saveState === "saving"
      ? "Saving…"
      : saveState === "pending"
        ? "Unsaved changes"
        : saveState === "error"
          ? "Couldn't save"
          : record
            ? "Saved"
            : null;
  const canAttach = effectiveCourseId != null && Boolean(accountId);
  const hasAnnotations = record !== null || saveState === "pending" || saveState === "saving";
  const editable = !readOnly && ctx !== null;

  if (!doc) {
    return (
      <div className="pdf-annotator" data-pdf-annotator>
        <div className="flex flex-1 items-center justify-center">
          {loadError ? (
            <div className="flex flex-col items-center gap-2 px-6 text-center text-[12.5px] text-canvas-muted">
              <CircleAlert size={18} className="text-[var(--status-urgent-text)]" />
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => setReloadToken((n) => n + 1)}
                className="linear-ghost-btn bordered h-[26px] px-2 text-[12px]"
              >
                Try again
              </button>
            </div>
          ) : (
            <span className="flex items-center text-[12px] text-canvas-muted">
              <Loader2 size={14} className="mr-2 animate-spin" /> Loading PDF…
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pdf-annotator" data-pdf-annotator>
      <Viewer
        // Each loaded document (and the read-only original) gets a fresh viewer
        key={`${doc.id}:${editable}`}
        engine={engine}
        plugins={editable ? EDIT_PLUGINS : VIEW_PLUGINS}
        initialDocuments={[
          {
            source: async (): Promise<OpenInput> => ({
              kind: "bytes",
              id: doc.id,
              // Pass a copy so PDFium's worker transfer never detaches `doc.bytes`.
              bytes: doc.bytes.slice(),
            }),
          },
        ]}
      >
        <DocumentGate
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-canvas-muted">
              <Loader2 size={14} className="mr-2 animate-spin" /> Opening PDF…
            </div>
          }
        >
          {editable && ctx && (
            <EditingChrome
              saveCtx={ctx}
              persist={persist}
              flushRef={flushRef}
              onDirty={() => setSaveState((s) => (s === "saving" ? s : "pending"))}
            />
          )}
          <DocBar
            history={editable}
            saveLabel={readOnly ? null : saveLabel}
            saveState={saveState}
            saveTitle={
              saveState === "error"
                ? saveError ?? undefined
                : record
                  ? `Saved ${formatDateTime(record.savedAt)}`
                  : undefined
            }
          >
            {record && (
              <div className="linear-seg" role="group" aria-label="Version">
                <button
                  type="button"
                  aria-pressed={!showOriginal}
                  onClick={() => setShowOriginal(false)}
                  className={`linear-seg-tab ${!showOriginal ? "active" : ""}`}
                >
                  Mine
                </button>
                <button
                  type="button"
                  aria-pressed={showOriginal}
                  onClick={async () => {
                    await flushSave();
                    setShowOriginal(true);
                  }}
                  className={`linear-seg-tab ${showOriginal ? "active" : ""}`}
                >
                  Original
                </button>
              </div>
            )}
            {record && !readOnly && (
              <>
                <button
                  type="button"
                  className="linear-icon-btn h-7 w-7"
                  onClick={async () => {
                    await flushSave();
                    void canvasApi.revealInFolder(record.path);
                  }}
                  aria-label="Show annotated file in folder"
                  title="Show annotated file in folder"
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  type="button"
                  className="linear-icon-btn h-7 w-7 hover:text-[var(--status-urgent-text)]"
                  onClick={() => setConfirmDiscard(true)}
                  aria-label="Discard annotations"
                  title="Discard annotations"
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
            {canAttach && (
              <div className="relative" ref={attachRef}>
                <button
                  type="button"
                  disabled={!hasAnnotations || readOnly}
                  aria-haspopup="menu"
                  aria-expanded={attachOpen}
                  onClick={() => setAttachOpen((v) => !v)}
                  className="linear-ghost-btn bordered h-[26px] px-2 text-[12px] disabled:opacity-40"
                  title={
                    hasAnnotations
                      ? "Attach your annotated PDF to an assignment"
                      : "Annotate or fill in the PDF first"
                  }
                >
                  <Paperclip size={12} />
                  <span className="pdf-tool-label">Attach to assignment</span>
                </button>
                {attachOpen && (
                  <div className="pdf-attach-popover" role="menu">
                    <div className="px-2.5 py-1.5 text-[12.5px] font-semibold text-canvas-muted">
                      Open assignments that accept files
                    </div>
                    {assignmentsLoading ? (
                      <div className="flex items-center gap-2 px-2.5 py-2 text-[12px] text-canvas-muted">
                        <Loader2 size={12} className="animate-spin" /> Loading…
                      </div>
                    ) : uploadTargets.length === 0 ? (
                      <div className="px-2.5 py-2 text-[12px] text-canvas-muted">
                        No assignment in this course is open for file uploads right now.
                      </div>
                    ) : (
                      uploadTargets.map((a) => {
                        const exts = a.allowed_extensions ?? [];
                        const pdfOk = exts.length === 0 || exts.some((x) => x.toLowerCase() === "pdf");
                        const pastDue = Boolean(a.due_at) && Date.parse(a.due_at!) < Date.now();
                        return (
                          <button
                            key={a.id}
                            type="button"
                            role="menuitem"
                            disabled={!pdfOk}
                            onClick={() => attachTo(a)}
                            className="nav-item h-auto py-1.5 disabled:opacity-45"
                          >
                            <span className="min-w-0 flex-1 truncate text-left">
                              <span className="block truncate leading-tight text-canvas-text">{a.name}</span>
                              <span className="block truncate text-[11px] font-normal text-canvas-muted">
                                {!pdfOk
                                  ? "Doesn't accept PDF"
                                  : a.due_at
                                    ? `${pastDue ? "Was due" : "Due"} ${formatDateTime(a.due_at)}`
                                    : "No due date"}
                                {pdfOk && a.submission?.submitted_at ? " · Submitted" : ""}
                              </span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </DocBar>

          {confirmDiscard && record && (
            <div className="flex items-center gap-2 border-b border-canvas-border bg-[var(--status-urgent-bg)] px-3 py-1.5 text-[12px]">
              <span className="min-w-0 flex-1 text-canvas-text">
                Delete your annotated copy? The original PDF stays.
              </span>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="rounded px-2 py-0.5 text-canvas-muted hover:text-canvas-text"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={discard}
                className="rounded bg-[#b42318] px-2.5 py-0.5 font-medium text-white hover:opacity-90 dark:bg-[#dc2626]"
              >
                Discard
              </button>
            </div>
          )}
          {readOnly && (
            <div className="border-b border-canvas-border px-3 py-1.5 text-[12px] text-canvas-muted">
              Viewing the original. Switch to{" "}
              <strong className="font-medium text-canvas-text">Mine</strong> to keep annotating.
            </div>
          )}

          <SlideSyncBar deckId={key} />

          <SlideSyncedStage
            deckId={key}
            fileName={file.display_name || file.filename || "Slides.pdf"}
            docBytes={doc.bytes}
            editable={editable}
          />
        </DocumentGate>
      </Viewer>
    </div>
  );
};

/** Tightly packs RGBA pixel bytes when `stride > width * 4`. */
function packTightRgba(raster: {
  width: number;
  height: number;
  stride: number;
  data: ArrayBuffer;
}): Uint8Array {
  const src = new Uint8Array(raster.data);
  const rowBytes = raster.width * 4;
  if (raster.stride === rowBytes) return src;
  const out = new Uint8Array(rowBytes * raster.height);
  for (let y = 0; y < raster.height; y++) {
    out.set(src.subarray(y * raster.stride, y * raster.stride + rowBytes), y * rowBytes);
  }
  return out;
}

/**
 * Compact slide-sync status strip shown inside the PDF viewer when a lecture
 * video is open alongside this PDF. Never fights manual browsing: shows a quiet
 * Resume button when the user scrolls away.
 */
const SlideSyncBar: React.FC<{ deckId: string }> = ({ deckId }) => {
  const activeVideo = useLectureSyncStore((s) => s.activeVideo);
  const pairing = useLectureSyncStore((s) => s.pairing);
  const pairingBusy = useLectureSyncStore((s) => s.pairingBusy);
  const pairingError = useLectureSyncStore((s) => s.pairingError);
  const alignments = useLectureSyncStore((s) => s.alignments);
  const startPairing = useLectureSyncStore((s) => s.startPairing);
  const stopPairing = useLectureSyncStore((s) => s.stopPairing);
  const resumeFollow = useLectureSyncStore((s) => s.resumeFollow);
  const jumpVideoToSlide = useLectureSyncStore((s) => s.jumpVideoToSlide);
  const currentPageIndex = useStageState((s) => s.currentPageIndex);

  if (!activeVideo) return null;

  const isPairedHere = pairing?.deckId === deckId && pairing.videoPath === activeVideo.videoPath;
  const align = alignments[`${activeVideo.videoPath}::${deckId}`];
  const curPageIntervals = isPairedHere ? timestampsForSlide(align, currentPageIndex) : [];

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-canvas-border bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px] text-canvas-muted">
      {!isPairedHere ? (
        <>
          <Presentation size={13} className="shrink-0 text-canvas-muted" />
          <span className="min-w-0 flex-1 truncate">
            Lecture open:{" "}
            <strong className="font-medium text-canvas-text">{activeVideo.title}</strong>
          </span>
          <button
            type="button"
            disabled={pairingBusy}
            onClick={() => void startPairing()}
            className="linear-ghost-btn bordered h-[24px] px-2 text-[11.5px]"
          >
            {pairingBusy ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <Link2 size={11} />
            )}
            <span>Sync slides</span>
          </button>
        </>
      ) : (
        <>
          <span className="inline-flex min-w-0 items-center gap-1.5 text-canvas-text">
            {pairingBusy || align?.status === "indexing" || align?.status === "running" ? (
              <Loader2 size={12} className="shrink-0 animate-spin text-[var(--accent-text)]" />
            ) : (
              <Link2 size={12} className="shrink-0 text-[var(--accent-text)]" />
            )}
            <span className="truncate font-medium">
              {align?.status === "indexing"
                ? "Indexing slides…"
                : align?.status === "running" && align.totalChunks > 0
                  ? `Syncing ${Math.round((align.completedChunks / align.totalChunks) * 100)}%`
                  : align?.complete && align.spans.length === 0
                    ? "No slides matched yet"
                    : pairing.pausedByUser
                      ? "Browsing manually"
                      : "Following lecture"}
            </span>
            {pairing.videoSlidePage !== null && (
              <span className="shrink-0 tabular-nums text-canvas-muted">
                · Video on Slide {pairing.videoSlidePage + 1}
              </span>
            )}
          </span>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {pairing.pausedByUser && pairing.videoSlidePage !== null && (
              <button
                type="button"
                onClick={resumeFollow}
                className="linear-primary-btn h-[23px] px-2 text-[11px]"
              >
                Follow Slide {pairing.videoSlidePage + 1}
              </button>
            )}
            {curPageIntervals.length > 0 && (
              <button
                type="button"
                onClick={() => jumpVideoToSlide(currentPageIndex)}
                title={
                  curPageIntervals.length > 1
                    ? `Jump video to Slide ${currentPageIndex + 1} (discussed ${curPageIntervals.length} times)`
                    : `Jump video to where Slide ${currentPageIndex + 1} is discussed`
                }
                className="linear-ghost-btn bordered h-[23px] px-2 text-[11px] tabular-nums text-[var(--accent-text)]"
              >
                <Play size={10} />
                <span>{clockTime(curPageIntervals[0][0])}</span>
              </button>
            )}
            <button
              type="button"
              onClick={stopPairing}
              title="Stop syncing slides with lecture"
              aria-label="Stop syncing slides"
              className="linear-icon-btn h-6 w-6"
            >
              <Link2Off size={12} />
            </button>
          </div>
          {pairingError && (
            <span className="w-full text-[11px] text-[var(--status-urgent-text)]">
              {pairingError}
            </span>
          )}
        </>
      )}
    </div>
  );
};

/**
 * Wraps the EmbedPDF `<Stage>` to bridge PDFium slide extraction, smooth follow-along
 * (with manual-browse pause), and per-page reverse-jump timestamp chips.
 */
const SlideSyncedStage: React.FC<{
  deckId: string;
  fileName: string;
  docBytes: Uint8Array;
  editable: boolean;
}> = ({ deckId, fileName, docBytes, editable }) => {
  const stage = useStage();
  const { pageCount } = useDocument();
  const programmaticUntilRef = useRef(0);
  const viewReadyRef = useRef(false);

  const registerPdf = useLectureSyncStore((s) => s.registerPdf);
  const unregisterPdf = useLectureSyncStore((s) => s.unregisterPdf);
  const pauseFollowByUser = useLectureSyncStore((s) => s.pauseFollowByUser);
  const jumpVideoToSlide = useLectureSyncStore((s) => s.jumpVideoToSlide);
  const pairing = useLectureSyncStore((s) => s.pairing);
  const alignments = useLectureSyncStore((s) => s.alignments);

  const isPairedHere = pairing?.deckId === deckId;
  const activeAlignment =
    isPairedHere && pairing
      ? alignments[`${pairing.videoPath}::${pairing.deckId}`]
      : undefined;

  const programmaticGoTo = useCallback(
    (pageIndex: number) => {
      const clamped = Math.max(0, Math.min(pageIndex, Math.max(0, stage.getPageCount() - 1)));
      programmaticUntilRef.current = Date.now() + 950;
      stage.goToPage(clamped, { behavior: "smooth" });
    },
    [stage]
  );

  const docBytesRef = useRef(docBytes);
  docBytesRef.current = docBytes;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const goToRef = useRef(programmaticGoTo);
  goToRef.current = programmaticGoTo;

  // Register this open PDF deck so the lecture player and transcript can pair with it.
  useEffect(() => {
    const extractDeck = async (): Promise<SlideDeckInput> => {
      const handle = await engine.open({
        kind: "bytes",
        id: `slide-index:${deckId}:${Date.now()}`,
        // Copy bytes so transferring into the worker never detaches our cached buffer.
        bytes: docBytesRef.current.slice(),
      });
      try {
        const list = await handle.pages.list();
        const pages: SlidePageInput[] = [];
        for (const p of list.pages) {
          const ph = handle.page(p.ref);
          const renderSvc = ph.render as unknown as {
            raw: (opts: { viewport: { kind: "width"; width: number } }) => Promise<{
              width: number;
              height: number;
              stride: number;
              data: ArrayBuffer;
            }>;
          };
          const [raster, textSnap] = await Promise.all([
            renderSvc.raw({ viewport: { kind: "width", width: 240 } }),
            ph.text.get().catch(() => ({ text: "" })),
          ]);
          const text = textSnap.text ?? "";
          const title = text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length >= 2)
            .slice(0, 2)
            .join(" ");
          const rgba = packTightRgba(raster);
          pages.push({
            page: p.index,
            width: raster.width,
            height: raster.height,
            grayB64: rgbaToGrayBase64(rgba),
            text,
            title,
          });
        }
        return { deckId, pages };
      } finally {
        await handle.close().catch(() => {});
      }
    };

    registerPdf({
      deckId,
      fileName,
      pageCount,
      extractDeck,
      goToPage: (pageIndex) => goToRef.current(pageIndex),
      getCurrentPage: () => stageRef.current.getCurrentPageIndex(),
    });
    return () => {
      unregisterPdf(deckId);
    };
  }, [deckId, fileName, pageCount, registerPdf, unregisterPdf]);

  // Smoothly follow the active slide detected from the video when not paused by user.
  useEffect(() => {
    if (!isPairedHere || !pairing?.followEnabled || pairing.pausedByUser) return;
    if (pairing.videoSlidePage === null) return;
    if (stage.getCurrentPageIndex() !== pairing.videoSlidePage) {
      programmaticGoTo(pairing.videoSlidePage);
    }
  }, [
    isPairedHere,
    pairing?.followEnabled,
    pairing?.pausedByUser,
    pairing?.videoSlidePage,
    programmaticGoTo,
    stage,
  ]);

  const persistViewState = useCallback(() => {
    if (!viewReadyRef.current) return;
    try {
      const view = stageRef.current.getViewState();
      if (view) savePdfViewState(deckId, view);
    } catch {
      // stage not ready
    }
  }, [deckId]);

  // Restore saved PDF camera/page/zoom on open (e.g. after switching workspace tabs);
  // fall back to fitting width on first open.
  useEffect(() => {
    viewReadyRef.current = false;
    const saved = getPdfViewState<Parameters<typeof stage.applyViewState>[0]>(deckId);
    if (saved) {
      programmaticUntilRef.current = Date.now() + 650;
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        try {
          stage.applyViewState(saved);
        } catch {
          stage.fitWidth();
        }
        raf2 = requestAnimationFrame(() => {
          try {
            stage.applyViewState(saved);
          } catch {
            // ignore
          }
          viewReadyRef.current = true;
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        persistViewState();
      };
    }
    stage.fitWidth();
    viewReadyRef.current = true;
    return () => {
      persistViewState();
    };
  }, [deckId, persistViewState, stage]);

  // Show the page a file search result asked for, once the view above is restored
  const pageTarget = useFileIndexStore((s) => s.pageTarget);
  useEffect(() => {
    if (pageTarget?.fileKey !== deckId) return;
    let raf = 0;
    const show = () => {
      if (!viewReadyRef.current || stage.getPageCount() === 0) {
        raf = requestAnimationFrame(show);
        return;
      }
      pauseFollowByUser();
      stage.goToPage(Math.min(pageTarget.page, stage.getPageCount() - 1), { behavior: "instant" });
      useFileIndexStore.getState().setPageTarget(null);
    };
    raf = requestAnimationFrame(show);
    return () => cancelAnimationFrame(raf);
  }, [deckId, pageTarget, pauseFollowByUser, stage]);

  useStageEvent((s) => s.onMotionEnded, persistViewState);
  useStageEvent((s) => s.onZoomChanged, persistViewState);

  // Detect manual page changes so we immediately stop fighting the user's scroll.
  useStageEvent(
    (s) => s.onPageChanged,
    (ev) => {
      persistViewState();
      if (!isPairedHere || !pairing?.followEnabled || pairing.pausedByUser) return;
      if (Date.now() < programmaticUntilRef.current) return;
      if (pairing.videoSlidePage !== null && ev.pageIndex !== pairing.videoSlidePage) {
        pauseFollowByUser();
      }
    }
  );

  const handleUserWheel = () => {
    if (
      isPairedHere &&
      pairing?.followEnabled &&
      !pairing.pausedByUser &&
      Date.now() > programmaticUntilRef.current
    ) {
      pauseFollowByUser();
    }
  };

  return (
    <div className="pdf-annotator-host" onWheel={handleUserWheel}>
      <Stage
        className="pdf-annotator-stage"
        pageChrome={(page) => {
          if (!isPairedHere || !activeAlignment) return null;
          const idx = page.pageIndex;
          const intervals = timestampsForSlide(activeAlignment, idx);
          if (intervals.length === 0) return null;
          const isCurrentVideoSlide = pairing?.videoSlidePage === idx;
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                jumpVideoToSlide(idx);
              }}
              title={
                intervals.length > 1
                  ? `Click to jump video to Slide ${idx + 1} (${intervals.length} visits: ${intervals
                      .map(([s]) => clockTime(s))
                      .join(", ")})`
                  : `Click to jump video to Slide ${idx + 1} (${clockTime(intervals[0][0])})`
              }
              className={`pdf-slide-jump-chip ${isCurrentVideoSlide ? "active" : ""}`}
            >
              <Play size={9} />
              <span>{clockTime(intervals[0][0])}</span>
              {intervals.length > 1 && <span className="opacity-75">· {intervals.length}×</span>}
            </button>
          );
        }}
      >
        {() => (
          <>
            <RenderLayer />
            <SelectionLayer />
            {editable && (
              <>
                <FormLayer />
                <AnnotationLayer />
              </>
            )}
          </>
        )}
      </Stage>
    </div>
  );
};

const HistoryButtons: React.FC = () => {
  const history = useHistory();
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);
  return (
    <div className="flex items-center gap-0.5 border-r border-canvas-border pr-1.5">
      <button
        type="button"
        disabled={!canUndo}
        onClick={() => void history.undo()}
        aria-label="Undo"
        title="Undo"
        className="linear-icon-btn h-7 w-7 disabled:opacity-35"
      >
        <Undo2 size={14} />
      </button>
      <button
        type="button"
        disabled={!canRedo}
        onClick={() => void history.redo()}
        aria-label="Redo"
        title="Redo"
        className="linear-icon-btn h-7 w-7 disabled:opacity-35"
      >
        <Redo2 size={14} />
      </button>
    </div>
  );
};

/** Zoom, save status and document actions: the second toolbar row. */
const DocBar: React.FC<{
  saveLabel: string | null;
  saveState: SaveState;
  saveTitle?: string;
  /** Undo and redo, while annotating. */
  history: boolean;
  children: React.ReactNode;
}> = ({ saveLabel, saveState, saveTitle, history, children }) => {
  const stage = useStage();
  return (
    <div className="pdf-annotator-docbar">
      {history && <HistoryButtons />}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="linear-icon-btn h-7 w-7"
          onClick={() => stage.zoomOut()}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <ZoomOut size={14} />
        </button>
        <button
          type="button"
          onClick={() => stage.fitWidth()}
          className="rounded px-1.5 text-[11.5px] text-canvas-muted hover:text-canvas-text"
          title="Fit to width"
        >
          Fit
        </button>
        <button
          type="button"
          className="linear-icon-btn h-7 w-7"
          onClick={() => stage.zoomIn()}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <ZoomIn size={14} />
        </button>
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-1.5">
        {saveLabel && (
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-[11.5px] ${
              saveState === "error" ? "text-[var(--status-urgent-text)]" : "text-canvas-muted"
            }`}
            title={saveTitle ?? saveLabel}
            aria-live="polite"
          >
            {saveState === "saving" ? (
              <Loader2 size={11} className="animate-spin" />
            ) : saveState === "error" ? (
              <CircleAlert size={11} />
            ) : saveState === "pending" ? (
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
            ) : (
              <Check size={11} />
            )}
            <span className="pdf-save-label">{saveLabel}</span>
          </span>
        )}
        {children}
      </div>
    </div>
  );
};

/** The GoodNotes-style tool row, autosave and the eraser. Lives inside the viewer. */
const EditingChrome: React.FC<{
  saveCtx: SaveContext;
  persist: (pdf: Uint8Array, ctx: SaveContext) => Promise<string | null>;
  flushRef: React.MutableRefObject<(() => Promise<unknown>) | null>;
  onDirty: () => void;
}> = ({ saveCtx, persist, flushRef, onDirty }) => {
  const documents = useDocuments();
  const { hasUnsavedChanges } = useDocument();
  const interaction = useInteraction();
  const activeToolId = useInteractionState((s) => s.activeToolId);
  const annotation = useAnnotation();
  const selectedCount = useAnnotationState((s) => s.selected.length);
  const [styles, setStyles] = useState<ToolStyles>(loadToolStyles);
  const [shape, setShape] = useState<ShapeTool>("square");
  const [shapeMenu, setShapeMenu] = useState(false);
  const [imageArmed, setImageArmed] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const shapeMenuRef = useRef<HTMLDivElement | null>(null);
  const ctxRef = useRef(saveCtx);
  ctxRef.current = saveCtx;
  const dirtyRef = useRef(hasUnsavedChanges);
  dirtyRef.current = hasUnsavedChanges;

  // Apply the remembered styles to the tools once the document is open
  useEffect(() => {
    for (const fam of Object.keys(TOOLS_BY_FAMILY) as StyleFamily[]) {
      for (const id of TOOLS_BY_FAMILY[fam]) {
        try {
          annotation.tools.updateDefaults(id, fieldsFor(fam, styles) as never);
        } catch {
          // a tool without one of these fields keeps its own default
        }
      }
    }
    // Later changes go through updateStyle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotation]);

  // ---- autosave: the engine writes every annotation and form value on download ----
  const saveNow = useCallback(async (): Promise<string | null> => {
    const pdf = await documents.download();
    return persist(pdf, ctxRef.current);
  }, [documents, persist]);

  useEffect(() => {
    flushRef.current = () => (dirtyRef.current ? saveNow() : Promise.resolve());
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, saveNow]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    onDirty();
    const t = window.setTimeout(() => void saveNow(), 700);
    return () => window.clearTimeout(t);
    // onDirty only updates a status label
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasUnsavedChanges, saveNow]);

  // ---- eraser: a tool of our own that deletes the mark under the pointer ----
  useEffect(() => {
    const erase = (page: Parameters<typeof annotation.getAt>[0], point: Parameters<typeof annotation.getAt>[1]) => {
      const hit = annotation.getAt(page, point);
      if (!hit || !ERASABLE.has(String((hit as { subtype?: string }).subtype))) return;
      const ref = (hit as { ref: Parameters<typeof annotation.delete>[0] }).ref;
      if (annotation.isPending(ref)) return;
      void annotation.delete(ref).catch(() => {});
    };
    return interaction.registerTool(
      {
        id: "eraser",
        cursor: "cell",
        touch: "draw",
        onPointerDown: (e) => {
          erase(e.page, e.point);
          return true;
        },
        onPointerMove: (e) => erase(e.page, e.point),
      },
      { replace: true }
    );
  }, [interaction, annotation]);

  // Delete or Backspace removes what's selected, unless the key is for a text field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (annotation.text.getEditing() || annotation.selection.getSelected().length === 0) return;
      e.preventDefault();
      void annotation.selection.delete().catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [annotation]);

  // Placing an image ends after one click
  useInteractionEvent(
    (i) => i.onToolChanged,
    () => setImageArmed(annotation.stamps.isArmed())
  );

  const currentTool = (imageArmed ? "image" : activeToolId ?? "pointer") as ToolId;
  const family = familyOf(currentTool);

  const activate = async (id: Exclude<ToolId, "image">) => {
    if (annotation.stamps.isArmed()) annotation.stamps.disarm();
    setImageArmed(false);
    // Finish typing in a text box first, or the next press on the page only ends that
    if (annotation.text.getEditing()) await annotation.text.end().catch(() => {});
    annotation.selection.clear();
    interaction.activateTool(id);
  };

  const pickImage = async (f: File | undefined) => {
    if (!f) return;
    try {
      await annotation.stamps.arm({ source: f, targetWidth: 180 });
      setImageArmed(true);
    } catch {
      setImageArmed(false);
    }
  };

  const updateStyle = <F extends StyleFamily>(fam: F, patch: Partial<ToolStyles[F]>) => {
    const next = { ...styles, [fam]: { ...styles[fam], ...patch } } as ToolStyles;
    setStyles(next);
    try {
      window.localStorage.setItem(STYLES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const fields = fieldsFor(fam, next);
    for (const id of TOOLS_BY_FAMILY[fam]) {
      try {
        annotation.tools.updateDefaults(id, fields as never);
      } catch {
        // ignore fields a tool doesn't have
      }
    }
    // Restyle what's selected, like a style panel
    if (annotation.selection.getSelected().length > 0) {
      void annotation.selection.update(fields as never).catch(() => {});
    }
  };

  useEffect(() => {
    if (!shapeMenu) return;
    const onDown = (e: MouseEvent) => {
      if (shapeMenuRef.current && !shapeMenuRef.current.contains(e.target as Node)) setShapeMenu(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [shapeMenu]);

  const toolBtn = (id: Exclude<ToolId, "image">, label: string, icon: React.ReactNode) => (
    <button
      type="button"
      aria-pressed={currentTool === id}
      aria-label={label}
      title={label}
      onClick={() => void activate(id)}
      className="pdf-tool-btn"
    >
      {icon}
    </button>
  );

  const shapeInfo = SHAPES.find((s) => s.id === shape)!;
  const colors = family === "highlighter" ? HIGHLIGHT_COLORS : INK_COLORS;

  return (
    <div className="pdf-annotator-toolbar" role="toolbar" aria-label="Annotation tools">
      <div className="pdf-tool-group">
        {toolBtn("pointer", "Select and fill in forms", <MousePointer2 size={16} />)}
        {toolBtn("ink", "Pen", <Pen size={16} />)}
        {toolBtn("ink-highlight", "Highlighter", <Highlighter size={16} />)}
        {toolBtn("eraser", "Eraser", <Eraser size={16} />)}
        {toolBtn("free-text", "Text", <Type size={16} />)}
        <div className="relative flex" ref={shapeMenuRef}>
          <button
            type="button"
            aria-pressed={family === "shape"}
            aria-label={`Shape: ${shapeInfo.label}`}
            title={shapeInfo.label}
            onClick={() => void activate(shape)}
            className="pdf-tool-btn pdf-tool-btn-split"
          >
            {shapeInfo.icon}
          </button>
          <button
            type="button"
            aria-label="Choose shape"
            aria-haspopup="menu"
            aria-expanded={shapeMenu}
            onClick={() => setShapeMenu((v) => !v)}
            className="pdf-tool-btn pdf-tool-caret"
          >
            <ChevronDown size={11} />
          </button>
          {shapeMenu && (
            <div className="pdf-shape-menu" role="menu">
              {SHAPES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShape(s.id);
                    setShapeMenu(false);
                    void activate(s.id);
                  }}
                  className="nav-item"
                  data-active={shape === s.id}
                >
                  {s.icon}
                  <span>{s.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          aria-pressed={currentTool === "image"}
          aria-label="Insert image"
          title="Insert image, then click where it goes"
          onClick={() => imageInputRef.current?.click()}
          className="pdf-tool-btn"
        >
          <ImagePlus size={16} />
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            void pickImage(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {family && (
        <div className="pdf-tool-group" role="group" aria-label="Style">
          {colors.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Colour ${c}`}
              aria-pressed={styles[family].color === c}
              onClick={() => updateStyle(family, { color: c })}
              className="pdf-swatch"
              style={{ "--swatch": c } as React.CSSProperties}
            />
          ))}
          <span className="pdf-tool-divider" aria-hidden />
          {family === "text"
            ? TEXT_SIZES.map((sz, i) => (
                <button
                  key={sz}
                  type="button"
                  aria-label={`Text size ${sz}`}
                  aria-pressed={styles.text.size === sz}
                  onClick={() => updateStyle("text", { size: sz })}
                  className="pdf-tool-btn pdf-size-btn"
                  style={{ fontSize: `${11 + i * 3}px` }}
                >
                  A
                </button>
              ))
            : (family === "highlighter" ? HIGHLIGHT_WIDTHS : PEN_WIDTHS).map((w, i) => (
                <button
                  key={w}
                  type="button"
                  aria-label={`Stroke width ${w}`}
                  aria-pressed={styles[family].width === w}
                  onClick={() => updateStyle(family, { width: w })}
                  className="pdf-tool-btn pdf-size-btn"
                >
                  <span className="pdf-width-dot" style={{ width: 4 + i * 4, height: 4 + i * 4 }} />
                </button>
              ))}
        </div>
      )}
      {selectedCount > 0 && (
        <div className="pdf-tool-group">
          <button
            type="button"
            aria-label="Delete selected"
            title="Delete selected (Delete)"
            onClick={() => void annotation.selection.delete().catch(() => {})}
            className="pdf-tool-btn hover:text-[var(--status-urgent-text)]"
          >
            <Trash2 size={16} />
          </button>
        </div>
      )}
      {currentTool === "image" && (
        <span className="text-[11.5px] text-canvas-muted">Click the page to place the image</span>
      )}

    </div>
  );
};

export default PdfAnnotator;
