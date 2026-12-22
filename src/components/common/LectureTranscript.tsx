import React, { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  Captions,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  PanelBottom,
  PictureInPicture2,
  Presentation,
  Search,
  Settings2,
  Square,
  X,
} from "lucide-react";
import {
  canvasApi,
  videoApi,
  type TranscriptionModel,
} from "@/lib/canvasApi";
import {
  clockTime,
  isTimeCovered,
  mergeTranscriptSegments,
  searchTranscriptSegments,
  segmentAt,
  toPlainText,
  toSrt,
  toVtt,
  type LiveTranscribeStatus,
  type LiveTranscriptEvent,
  type TranscriptSegment,
} from "@/lib/transcript";
import { slideMarkersForTranscript } from "@/lib/slideSync";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import type { CaptionOverlayState } from "./LectureVideoPlayer";

const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "auto", label: "Detect automatically" },
  { id: "yue", label: "Cantonese" },
  { id: "zh", label: "Mandarin" },
];

const EXPORTS = [
  { ext: "srt", name: "SubRip subtitles", make: toSrt },
  { ext: "vtt", name: "WebVTT subtitles", make: toVtt },
  { ext: "txt", name: "Text transcript", make: toPlainText },
] as const;

const PREF_MODEL_KEY = "canvas-desktop-whisper-model";
const PREF_LANG_KEY = "canvas-desktop-whisper-lang";

const btn = "linear-ghost-btn bordered inline-flex items-center gap-1.5";
const select =
  "rounded border border-canvas-border bg-[var(--bg-surface)] px-1.5 py-0.5 text-canvas-text";

function loadPref(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function renderHighlighted(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let pos = 0;
  let idx = lower.indexOf(qLower, pos);
  let key = 0;
  while (idx !== -1) {
    if (idx > pos) parts.push(text.slice(pos, idx));
    parts.push(
      <mark
        key={key++}
        className="rounded-xs bg-[var(--accent)]/25 px-0.5 text-canvas-text"
      >
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    pos = idx + q.length;
    idx = lower.indexOf(qLower, pos);
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

export type SubtitlePlacement = "overlay" | "docked";
export type SubtitleSize = "sm" | "md" | "lg";

/** Real-time subtitles & synced transcript (search, export, slide markers) for a lecture. */
export const LectureTranscript: React.FC<{
  path: string;
  fileBase: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onCaptionChange?: (state: CaptionOverlayState) => void;
  theaterMode?: boolean;
  captionsOn?: boolean;
  onCaptionsOnChange?: (on: boolean) => void;
  panelOpen?: boolean;
  onPanelOpenChange?: (open: boolean) => void;
  subtitlePlacement?: SubtitlePlacement;
  onToggleSubtitlePlacement?: () => void;
  subtitleSize?: SubtitleSize;
  onCycleSubtitleSize?: () => void;
  /** Optional extra controls rendered at the right end of the control strip (e.g. Theater mode). */
  trailingControls?: React.ReactNode;
  /** Optional leading controls rendered at the start of the control strip (e.g. Speed). */
  leadingControls?: React.ReactNode;
}> = ({
  path,
  fileBase,
  videoRef,
  onCaptionChange,
  theaterMode = false,
  captionsOn: controlledCaptionsOn,
  onCaptionsOnChange,
  panelOpen: controlledPanelOpen,
  onPanelOpenChange,
  subtitlePlacement = "overlay",
  onToggleSubtitlePlacement,
  subtitleSize = "md",
  onCycleSubtitleSize,
  trailingControls,
  leadingControls,
}) => {
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [coveredRanges, setCoveredRanges] = useState<Array<[number, number]>>([]);
  const [liveStatus, setLiveStatus] = useState<LiveTranscribeStatus>("idle");
  const [completedChunks, setCompletedChunks] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  const [modelDownloadPct, setModelDownloadPct] = useState<number | null>(null);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);

  const [models, setModels] = useState<TranscriptionModel[] | null>(null);
  const [model, setModel] = useState(() => loadPref(PREF_MODEL_KEY, "large-v3-turbo"));
  const [language, setLanguage] = useState(() => loadPref(PREF_LANG_KEY, "en"));
  const [setupOpen, setSetupOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [internalCaptionsOn, setInternalCaptionsOn] = useState(true);
  const [internalPanelOpen, setInternalPanelOpen] = useState(false);

  const captionsOn = controlledCaptionsOn ?? internalCaptionsOn;
  const setCaptionsOn = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(captionsOn) : next;
    setInternalCaptionsOn(resolved);
    onCaptionsOnChange?.(resolved);
  };

  const panelOpen = controlledPanelOpen ?? internalPanelOpen;
  const setPanelOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(panelOpen) : next;
    setInternalPanelOpen(resolved);
    onPanelOpenChange?.(resolved);
  };

  const [active, setActive] = useState(-1);
  const [currentTime, setCurrentTime] = useState(0);
  const [followScroll, setFollowScroll] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCursor, setSearchCursor] = useState(0);

  const trackRef = useRef<TextTrack | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const lastCursorSentRef = useRef<{ time: number; at: number }>({ time: -1, at: 0 });
  const liveStatusRef = useRef<LiveTranscribeStatus>("idle");
  liveStatusRef.current = liveStatus;
  const startedInThisMountRef = useRef(false);

  // Pull slide alignment if this lecture has a paired/cached slide deck.
  const alignments = useLectureSyncStore((s) => s.alignments);
  const pairing = useLectureSyncStore((s) => s.pairing);
  const jumpPdfToSlide = useLectureSyncStore((s) => s.jumpPdfToSlide);

  const slideAlignment = useMemo(() => {
    if (pairing && pairing.videoPath === path) {
      return alignments[`${path}::${pairing.deckId}`] ?? null;
    }
    const prefix = `${path}::`;
    for (const [k, v] of Object.entries(alignments)) {
      if (k.startsWith(prefix) && v && v.spans.length > 0) return v;
    }
    return null;
  }, [alignments, pairing, path]);

  const slideMarkers = useMemo(
    () =>
      slideAlignment && slideAlignment.spans.length > 0
        ? slideMarkersForTranscript(segments, slideAlignment.spans)
        : new Map(),
    [segments, slideAlignment]
  );

  // Load cached/active transcript state and available models on mount / path change.
  useEffect(() => {
    let cancelled = false;
    startedInThisMountRef.current = false;
    setSegments([]);
    setCoveredRanges([]);
    setLiveStatus("idle");
    setCompletedChunks(0);
    setTotalChunks(0);
    setModelDownloadPct(null);
    setStatus(null);
    setSearchQuery("");

    videoApi
      .getLiveTranscriptState(path)
      .then((state) => {
        if (cancelled || !state) return;
        setSegments(state.segments);
        setCoveredRanges(state.coveredRanges);
        setLiveStatus(state.status);
        setCompletedChunks(state.completedChunks);
        setTotalChunks(state.totalChunks);
        setModelDownloadPct(state.modelDownloadPct);
        setDetectedLang(state.language);
        if (state.error) setStatus(state.error);
      })
      .catch(() => {});

    videoApi
      .transcriptionModels()
      .then((list) => {
        if (!cancelled) setModels(list);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      // Detach cleanly if this tab started a live session (stops if no other tab watches it).
      if (
        startedInThisMountRef.current &&
        (liveStatusRef.current === "running" ||
          liveStatusRef.current === "loading_model" ||
          liveStatusRef.current === "downloading_model")
      ) {
        void videoApi.stopLiveTranscribe(path, false).catch(() => {});
      }
    };
  }, [path]);

  // Listen for live streaming chunks for this recording.
  useEffect(() => {
    const unlisten = listen<LiveTranscriptEvent>("transcribe:live", (ev) => {
      const p = ev.payload;
      if (p.path !== path) return;
      setLiveStatus(p.status);
      setCoveredRanges(p.coveredRanges);
      setCompletedChunks(p.completedChunks);
      setTotalChunks(p.totalChunks);
      setModelDownloadPct(p.modelDownloadPct);
      if (p.language) setDetectedLang(p.language);
      if (p.error) setStatus(p.error);
      if (p.replaceAll) {
        setSegments(p.addedSegments);
      } else if (p.addedSegments.length > 0) {
        setSegments((prev) => mergeTranscriptSegments(prev, p.addedSegments));
      }
    });
    return () => {
      void unlisten.then((f) => f());
    };
  }, [path]);

  // Keep native TextTrack updated (hidden by default so our crisp overlay renders in-page;
  // fullscreen video can still pick up the track if desired).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || segments.length === 0) return;
    if (!trackRef.current) {
      trackRef.current = video.addTextTrack("subtitles", "Transcript", detectedLang ?? "en");
      trackRef.current.mode = "hidden";
    }
    const track = trackRef.current;
    const existing = track.cues ? track.cues.length : 0;
    if (existing !== segments.length) {
      for (const cue of Array.from(track.cues ?? [])) track.removeCue(cue);
      for (const s of segments) {
        if (s.end > s.start) {
          track.addCue(new VTTCue(s.start, s.end, s.text));
        }
      }
    }
  }, [segments, detectedLang, videoRef]);

  // Track video playback position -> highlight active cue, push caption overlay,
  // and re-prioritize the backend chunk scheduler on play / seek.
  const isLiveRunning =
    liveStatus === "running" ||
    liveStatus === "loading_model" ||
    liveStatus === "downloading_model";

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const pushCursor = (force: boolean) => {
      if (!isLiveRunning) return;
      const now = Date.now();
      const t = video.currentTime;
      const last = lastCursorSentRef.current;
      if (force || (Math.abs(t - last.time) >= 4 && now - last.at >= 1200)) {
        lastCursorSentRef.current = { time: t, at: now };
        void videoApi.updateLiveCursor(path, t).catch(() => {});
      }
    };

    const syncTime = () => {
      const t = video.currentTime;
      setCurrentTime(t);
      setActive(segmentAt(segments, t));
      pushCursor(false);
    };
    const onSeeked = () => {
      const t = video.currentTime;
      setCurrentTime(t);
      setActive(segmentAt(segments, t));
      pushCursor(true);
    };

    syncTime();
    video.addEventListener("timeupdate", syncTime);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("play", onSeeked);
    return () => {
      video.removeEventListener("timeupdate", syncTime);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("play", onSeeked);
    };
  }, [path, segments, isLiveRunning, videoRef]);

  // Emit live caption overlay state up to LectureVideoPlayer.
  useEffect(() => {
    if (!onCaptionChange) return;
    const activeText = active >= 0 ? segments[active]?.text ?? null : null;
    const pending =
      captionsOn &&
      isLiveRunning &&
      !activeText &&
      !isTimeCovered(coveredRanges, currentTime);
    onCaptionChange({
      visible: captionsOn && (segments.length > 0 || isLiveRunning),
      text: activeText,
      pending,
    });
  }, [active, captionsOn, coveredRanges, currentTime, isLiveRunning, onCaptionChange, segments]);

  // Auto-scroll synced transcript when follow mode is active and not searching.
  useEffect(() => {
    if (!panelOpen || !followScroll || searchQuery.trim() || active < 0) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-seg-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, followScroll, panelOpen, searchQuery]);

  // Search matches
  const searchHits = useMemo(
    () => searchTranscriptSegments(segments, searchQuery),
    [segments, searchQuery]
  );

  useEffect(() => {
    setSearchCursor(0);
  }, [searchQuery]);

  const jumpToSearchHit = (idxInHits: number) => {
    if (searchHits.length === 0) return;
    const wrapped = ((idxInHits % searchHits.length) + searchHits.length) % searchHits.length;
    setSearchCursor(wrapped);
    const segIdx = searchHits[wrapped];
    const el = listRef.current?.querySelector<HTMLElement>(`[data-seg-idx="${segIdx}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    setFollowScroll(false);
  };

  const persistPrefs = (nextModel: string, nextLang: string) => {
    try {
      window.localStorage.setItem(PREF_MODEL_KEY, nextModel);
      window.localStorage.setItem(PREF_LANG_KEY, nextLang);
    } catch {
      // ignore
    }
  };

  const startLive = async (forceRestart = false) => {
    setStatus(null);
    setSetupOpen(false);
    persistPrefs(model, language);
    startedInThisMountRef.current = true;
    const cursor = videoRef.current?.currentTime ?? 0;
    try {
      const initial = await videoApi.startLiveTranscribe(
        path,
        model,
        language,
        cursor,
        forceRestart
      );
      setSegments(initial.segments);
      setCoveredRanges(initial.coveredRanges);
      setLiveStatus(initial.status);
      setCompletedChunks(initial.completedChunks);
      setTotalChunks(initial.totalChunks);
      setModelDownloadPct(initial.modelDownloadPct);
      setDetectedLang(initial.language);
      setCaptionsOn(true);
    } catch (e) {
      startedInThisMountRef.current = false;
      setLiveStatus("error");
      setStatus(`Transcription failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handlePrimaryLiveClick = () => {
    const selectedModel = models?.find((m) => m.id === model);
    if (selectedModel?.downloaded) {
      void startLive(false);
    } else {
      setSetupOpen(true);
      if (!models) {
        videoApi.transcriptionModels().then(setModels).catch(() => {});
      }
    }
  };

  const stopLive = () => {
    void videoApi.stopLiveTranscribe(path, true).catch(() => {});
    setLiveStatus("stopped");
  };

  const exportAs = async (fmt: (typeof EXPORTS)[number]) => {
    if (segments.length === 0) return;
    const dest = await saveFileDialog({
      defaultPath: `${fileBase}.${fmt.ext}`,
      filters: [{ name: fmt.name, extensions: [fmt.ext] }],
    });
    if (!dest) return;
    try {
      await canvasApi.writeTextFile(dest, fmt.make(segments));
      setStatus(`Saved ${fmt.ext.toUpperCase()}`);
    } catch (e) {
      setStatus(`Save failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const seek = (time: number) => {
    const video = videoRef.current;
    if (video) {
      video.currentTime = time;
      if (isLiveRunning) {
        void videoApi.updateLiveCursor(path, time).catch(() => {});
      }
    }
  };

  const livePercent =
    totalChunks > 0 ? Math.min(100, Math.round((completedChunks / totalChunks) * 100)) : null;

  const progressLabel = (() => {
    if (liveStatus === "downloading_model") {
      return `Downloading model${modelDownloadPct != null ? ` ${modelDownloadPct}%` : "…"}`;
    }
    if (liveStatus === "loading_model") return "Starting subtitles…";
    if (liveStatus === "running") {
      return livePercent != null ? `Live · ${livePercent}%` : "Live…";
    }
    return null;
  })();

  const hasContent = segments.length > 0 || liveStatus === "complete";
  const hasComplete = liveStatus === "complete";
  const sizeLabel = subtitleSize === "sm" ? "S" : subtitleSize === "lg" ? "L" : "M";

  return (
    <div
      className={
        theaterMode
          ? "flex min-h-0 shrink-0 flex-col border-t border-canvas-border bg-[var(--bg-main)] text-[12px] text-canvas-muted"
          : "mt-2 text-[12px] text-canvas-muted"
      }
    >
      <div
        className={`flex flex-wrap items-center gap-1.5 ${
          theaterMode ? "px-3 py-1.5" : ""
        }`}
      >
        {leadingControls}

        {!isLiveRunning && !hasComplete && (
          <button
            type="button"
            onClick={handlePrimaryLiveClick}
            className={btn}
            title="Create subtitles from the current position as you watch"
          >
            <Captions size={13} />
            {segments.length > 0 ? "Resume live subtitles" : "Live subtitles"}
          </button>
        )}

        {(hasContent || isLiveRunning) && (
          <>
            <button
              type="button"
              onClick={() => setCaptionsOn((on) => !on)}
              aria-pressed={captionsOn}
              title="Toggle subtitles (C)"
              className={`${btn} ${captionsOn ? "active" : ""}`}
            >
              <Captions size={13} /> Subtitles {captionsOn ? "on" : "off"}
            </button>
            {captionsOn && onToggleSubtitlePlacement && (
              <button
                type="button"
                onClick={onToggleSubtitlePlacement}
                title={
                  subtitlePlacement === "overlay"
                    ? "Dock subtitles below video (never covers whiteboard or code)"
                    : "Show subtitles overlaid on video"
                }
                className={btn}
              >
                {subtitlePlacement === "overlay" ? (
                  <PanelBottom size={12} />
                ) : (
                  <PictureInPicture2 size={12} />
                )}
                <span>{subtitlePlacement === "overlay" ? "Below" : "Overlay"}</span>
              </button>
            )}
            {captionsOn && onCycleSubtitleSize && (
              <button
                type="button"
                onClick={onCycleSubtitleSize}
                title={`Subtitle text size: ${sizeLabel} (click to cycle S / M / L)`}
                aria-label={`Subtitle size ${sizeLabel}`}
                className={`${btn} px-2 tabular-nums`}
              >
                A {sizeLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPanelOpen((o) => !o)}
              aria-expanded={panelOpen}
              title="Toggle synced transcript (T)"
              className={`${btn} ${panelOpen ? "active" : ""}`}
            >
              <FileText size={13} /> Transcript
              {segments.length > 0 && (
                <span className="tabular-nums opacity-70">({segments.length})</span>
              )}
            </button>
          </>
        )}

        {isLiveRunning && (
          <>
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-canvas-border bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-canvas-text tabular-nums"
            >
              <Loader2 size={11} className="animate-spin text-[var(--accent-text)]" />
              {progressLabel}
            </span>
            <button type="button" onClick={stopLive} className={btn}>
              <Square size={10} /> Stop
            </button>
          </>
        )}

        {hasComplete && (
          <span className="rounded-full border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-success-text)]">
            Transcript saved
          </span>
        )}

        {!isLiveRunning && (
          <button
            type="button"
            onClick={() => {
              setSetupOpen((o) => !o);
              if (!models) {
                videoApi.transcriptionModels().then(setModels).catch(() => {});
              }
            }}
            aria-expanded={setupOpen}
            aria-label="Transcription model and language options"
            title="Model & language options"
            className="linear-icon-btn h-7 w-7"
          >
            <Settings2 size={13} />
          </button>
        )}

        {status && <span role="status">{status}</span>}

        {trailingControls && (
          <div className="ml-auto flex flex-wrap items-center gap-1.5">{trailingControls}</div>
        )}
      </div>

      {setupOpen && !isLiveRunning && (
        <div
          className={`${
            theaterMode ? "mx-3 mb-2" : "mt-2"
          } flex flex-wrap items-center gap-3 rounded-md border border-canvas-border bg-[var(--bg-surface)] p-2.5`}
        >
          <label className="flex items-center gap-1.5">
            Model
            <select
              value={model}
              onChange={(e) => {
                setModel(e.target.value);
                persistPrefs(e.target.value, language);
              }}
              className={select}
            >
              {(models ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.downloaded ? " (ready)" : ` — ${Math.round(m.size / 1_000_000)} MB download`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            Language
            <select
              value={language}
              onChange={(e) => {
                setLanguage(e.target.value);
                persistPrefs(model, e.target.value);
              }}
              className={select}
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void startLive(hasComplete)}
            disabled={!models}
            className="linear-primary-btn h-[26px] px-2.5 text-[12px]"
          >
            {hasComplete ? "Redo live transcript" : "Start live subtitles"}
          </button>
          <span className="text-[11px]">
            Runs on this computer. The transcript is saved when it finishes.
          </span>
        </div>
      )}

      {panelOpen && (
        <div
          className={
            theaterMode
              ? "flex h-[240px] min-h-[160px] flex-col overflow-hidden border-t border-canvas-border bg-[var(--bg-surface)]"
              : "mt-2 overflow-hidden rounded-md border border-canvas-border bg-[var(--bg-surface)]"
          }
        >
          {/* Search + Follow + Export toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-canvas-border px-2.5 py-1.5">
            <div className="relative flex min-w-[160px] flex-1 items-center">
              <Search
                size={12}
                className="pointer-events-none absolute left-2 text-canvas-muted"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && searchHits.length > 0) {
                    e.preventDefault();
                    jumpToSearchHit(e.shiftKey ? searchCursor - 1 : searchCursor + 1);
                  } else if (e.key === "Escape") {
                    setSearchQuery("");
                  }
                }}
                placeholder="Search transcript…"
                aria-label="Search transcript"
                className="w-full rounded border border-canvas-border bg-[var(--bg-main)] py-1 pr-6 pl-6.5 text-[12px] text-canvas-text placeholder:text-canvas-muted focus:border-[var(--accent)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-1.5 text-canvas-muted hover:text-canvas-text"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {searchQuery.trim() && (
              <div className="flex items-center gap-0.5 text-[11px] tabular-nums">
                <span>
                  {searchHits.length > 0
                    ? `${Math.min(searchCursor + 1, searchHits.length)} / ${searchHits.length}`
                    : "0 matches"}
                </span>
                <button
                  type="button"
                  disabled={searchHits.length === 0}
                  onClick={() => jumpToSearchHit(searchCursor - 1)}
                  aria-label="Previous match"
                  className="linear-icon-btn h-6 w-6 disabled:opacity-35"
                >
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  disabled={searchHits.length === 0}
                  onClick={() => jumpToSearchHit(searchCursor + 1)}
                  aria-label="Next match"
                  className="linear-icon-btn h-6 w-6 disabled:opacity-35"
                >
                  <ChevronDown size={13} />
                </button>
              </div>
            )}

            {!followScroll && active >= 0 && (
              <button
                type="button"
                onClick={() => {
                  setFollowScroll(true);
                  const el = listRef.current?.querySelector<HTMLElement>(
                    `[data-seg-idx="${active}"]`
                  );
                  el?.scrollIntoView({ block: "center", behavior: "smooth" });
                }}
                className="linear-ghost-btn bordered h-6 px-2 text-[11px] text-[var(--accent-text)]"
              >
                <ArrowDown size={11} /> Follow playback
              </button>
            )}

            <div className="ml-auto flex items-center gap-1">
              {EXPORTS.map((f) => (
                <button
                  key={f.ext}
                  type="button"
                  disabled={segments.length === 0}
                  onClick={() => void exportAs(f)}
                  className="linear-ghost-btn bordered h-6 px-2 text-[11px] disabled:opacity-40"
                >
                  {f.ext.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {/* Synced transcript lines */}
          {segments.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-canvas-muted">
              {isLiveRunning ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> Listening around{" "}
                  <span className="tabular-nums">{clockTime(currentTime)}</span>…
                </>
              ) : (
                "No speech lines yet."
              )}
            </div>
          ) : (
            <ol
              ref={listRef}
              onWheel={() => setFollowScroll(false)}
              onPointerDown={() => setFollowScroll(false)}
              className={
                theaterMode
                  ? "min-h-0 flex-1 overflow-y-auto py-1"
                  : "max-h-80 overflow-y-auto py-1"
              }
            >
              {segments.map((s, i) => {
                const marker = slideMarkers.get(i);
                const isActive = i === active;
                const isSearchCurrent =
                  searchHits.length > 0 && searchHits[searchCursor] === i;
                return (
                  <li key={`${s.start}-${i}`} data-seg-idx={i}>
                    {marker && (
                      <div className="flex items-center gap-2 px-2.5 pt-2 pb-0.5">
                        <button
                          type="button"
                          onClick={() => jumpPdfToSlide(marker.page)}
                          title={`Jump side-panel PDF to Slide ${marker.page + 1}`}
                          className="inline-flex items-center gap-1 rounded border border-canvas-border bg-[var(--bg-main)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                        >
                          <Presentation size={10} />
                          Slide {marker.page + 1}
                        </button>
                        <span className="h-px flex-1 bg-canvas-border/70" aria-hidden />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        seek(s.start);
                        setFollowScroll(true);
                      }}
                      aria-current={isActive ? "true" : undefined}
                      className={`flex w-full gap-3 px-2.5 py-1 text-left transition-colors hover:bg-[var(--bg-hover)] ${
                        isActive
                          ? "bg-[var(--bg-selected)] font-medium"
                          : isSearchCurrent
                            ? "bg-[var(--accent)]/12"
                            : ""
                      }`}
                    >
                      <span className="w-14 shrink-0 tabular-nums text-canvas-muted">
                        {clockTime(s.start)}
                      </span>
                      <span className="text-canvas-text">
                        {renderHighlighted(s.text, searchQuery)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </div>
  );
};
