import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Download,
  ExternalLink,
  Link2,
  Link2Off,
  Loader2,
  LogIn,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Presentation,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import { authApi, videoApi } from "@/lib/canvasApi";
import { isPdfFile } from "@/lib/localData";
import { clockTime } from "@/lib/transcript";
import { slideAtTime, type SlideSpan } from "@/lib/slideSync";
import { hasOpenModal } from "@/components/common/AppDialog";
import { isTransferStopped, useAppStore } from "@/store/useAppStore";
import { useLectureSyncStore } from "@/store/useLectureSyncStore";
import {
  LectureTranscript,
  type SubtitlePlacement,
  type SubtitleSize,
} from "./LectureTranscript";
import { SlideDeckPicker } from "./SlideDeckPicker";

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const positionKey = (path: string) => `lecture-video-position:${path}`;
const SPEED_PREF_KEY = "canvas-desktop-lecture-speed";
const SUB_PLACEMENT_KEY = "canvas-desktop-subtitle-placement";
const SUB_SIZE_KEY = "canvas-desktop-subtitle-size";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function applyWindowFullscreen(fullscreen: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      await getCurrentWindow().setFullscreen(fullscreen);
      return fullscreen;
    } catch {
      // Fall back to DOM Fullscreen API if window capability is unavailable
    }
  }
  try {
    if (fullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      return true;
    }
    if (!fullscreen && document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }
    return Boolean(document.fullscreenElement);
  } catch {
    return false;
  }
}

function loadSavedSpeed(): number {
  try {
    const raw = Number(window.localStorage.getItem(SPEED_PREF_KEY));
    if (SPEEDS.includes(raw as (typeof SPEEDS)[number])) return raw;
  } catch {
    // ignore
  }
  return 1;
}

function loadSavedPlacement(): SubtitlePlacement {
  try {
    const v = window.localStorage.getItem(SUB_PLACEMENT_KEY);
    if (v === "docked" || v === "overlay") return v;
  } catch {
    // ignore
  }
  return "overlay";
}

function loadSavedSubSize(): SubtitleSize {
  try {
    const v = window.localStorage.getItem(SUB_SIZE_KEY);
    if (v === "sm" || v === "md" || v === "lg") return v;
  } catch {
    // ignore
  }
  return "md";
}

/** "26FA_COMP3511-L1_260903_eSksUEdegz" -> "26FA_COMP3511-L1_260903" */
function defaultFileName(path: string): string {
  return path.replace(/_[A-Za-z0-9]{8,}$/, "") || path;
}

export interface CaptionOverlayState {
  visible: boolean;
  text: string | null;
  pending: boolean;
}

interface SlideChapter {
  page: number;
  start: number;
  end: number;
}

/** Merges consecutive spans of the same slide into clean timeline chapters. */
function buildSlideChapters(spans: SlideSpan[] | undefined): SlideChapter[] {
  if (!spans || spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const out: SlideChapter[] = [];
  for (const s of sorted) {
    if (s.end <= s.start) continue;
    const prev = out[out.length - 1];
    if (prev && prev.page === s.page && s.start - prev.end <= 4) {
      prev.end = Math.max(prev.end, s.end);
    } else {
      out.push({ page: s.page, start: s.start, end: s.end });
    }
  }
  return out;
}

/** Plays an HKUST lecture recording (rvcmedia) in the app's own player with Theater Mode, live subtitles, and slide sync. */
export const LectureVideoPlayer: React.FC<{ path: string }> = ({ path }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pillsStripRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === "undefined"
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [speed, setSpeedState] = useState<number>(loadSavedSpeed);
  const [downloading, setDownloading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [hudLabel, setHudLabel] = useState<string | null>(null);
  const hudTimerRef = useRef<number | null>(null);

  const [captionsOn, setCaptionsOn] = useState(true);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [subtitlePlacement, setSubtitlePlacement] =
    useState<SubtitlePlacement>(loadSavedPlacement);
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSize>(loadSavedSubSize);
  const [caption, setCaption] = useState<CaptionOverlayState>({
    visible: false,
    text: null,
    pending: false,
  });

  const upsertTransfer = useAppStore((s) => s.upsertTransfer);
  const stopTransfer = useAppStore((s) => s.stopTransfer);
  const downloadIdRef = useRef<string | null>(null);

  const activePdf = useLectureSyncStore((s) => s.activePdf);
  const pairing = useLectureSyncStore((s) => s.pairing);
  const pairingBusy = useLectureSyncStore((s) => s.pairingBusy);
  const pairingError = useLectureSyncStore((s) => s.pairingError);
  const alignments = useLectureSyncStore((s) => s.alignments);
  const theaterPath = useLectureSyncStore((s) => s.theaterPath);
  const isWindowFullscreen = useLectureSyncStore((s) => s.isWindowFullscreen);
  const registerVideo = useLectureSyncStore((s) => s.registerVideo);
  const unregisterVideo = useLectureSyncStore((s) => s.unregisterVideo);
  const startPairing = useLectureSyncStore((s) => s.startPairing);
  const stopPairing = useLectureSyncStore((s) => s.stopPairing);
  const reportVideoTime = useLectureSyncStore((s) => s.reportVideoTime);
  const jumpPdfToSlide = useLectureSyncStore((s) => s.jumpPdfToSlide);
  const setTheaterPath = useLectureSyncStore((s) => s.setTheaterPath);
  const toggleTheater = useLectureSyncStore((s) => s.toggleTheater);
  const setWindowFullscreen = useLectureSyncStore((s) => s.setWindowFullscreen);

  const isTheater = theaterPath === path;
  const isPairedHere = pairing?.videoPath === path;
  const pairedAlignment = useMemo(() => {
    if (isPairedHere && pairing) {
      return alignments[`${pairing.videoPath}::${pairing.deckId}`];
    }
    const prefix = `${path}::`;
    for (const [k, v] of Object.entries(alignments)) {
      if (k.startsWith(prefix) && v && v.spans.length > 0) return v;
    }
    return undefined;
  }, [alignments, isPairedHere, pairing, path]);

  const chapters = useMemo(
    () => buildSlideChapters(pairedAlignment?.spans),
    [pairedAlignment?.spans]
  );

  const activeChapterIdx = useMemo(() => {
    if (chapters.length === 0) return -1;
    const span = slideAtTime(pairedAlignment?.spans ?? [], currentTime);
    if (span) {
      const exact = chapters.findIndex(
        (c) => c.page === span.page && currentTime >= c.start - 1 && currentTime <= c.end + 1
      );
      if (exact >= 0) return exact;
    }
    for (let i = chapters.length - 1; i >= 0; i--) {
      if (currentTime >= chapters[i].start) return i;
    }
    return -1;
  }, [chapters, currentTime, pairedAlignment?.spans]);

  // Keep the active slide chapter pill gently centered inside its horizontal strip only.
  useEffect(() => {
    if (activeChapterIdx < 0) return;
    const strip = pillsStripRef.current;
    if (!strip) return;
    const btn = strip.querySelector<HTMLElement>(`[data-chapter-idx="${activeChapterIdx}"]`);
    if (!btn) return;
    const targetLeft = btn.offsetLeft - strip.clientWidth / 2 + btn.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [activeChapterIdx]);

  const flashHud = useCallback((label: string) => {
    setHudLabel(label);
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      setHudLabel(null);
      hudTimerRef.current = null;
    }, 700);
  }, []);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    };
  }, []);

  const setSpeed = useCallback((next: number) => {
    setSpeedState(next);
    try {
      window.localStorage.setItem(SPEED_PREF_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  const toggleSubtitlePlacement = useCallback(() => {
    setSubtitlePlacement((prev) => {
      const next: SubtitlePlacement = prev === "overlay" ? "docked" : "overlay";
      try {
        window.localStorage.setItem(SUB_PLACEMENT_KEY, next);
      } catch {
        // ignore
      }
      flashHud(next === "docked" ? "Subtitles below video" : "Subtitles over video");
      return next;
    });
  }, [flashHud]);

  const cycleSubtitleSize = useCallback(() => {
    setSubtitleSize((prev) => {
      const next: SubtitleSize = prev === "sm" ? "md" : prev === "md" ? "lg" : "sm";
      try {
        window.localStorage.setItem(SUB_SIZE_KEY, next);
      } catch {
        // ignore
      }
      flashHud(`Subtitle size ${next.toUpperCase()}`);
      return next;
    });
  }, [flashHud]);

  const exitFullscreenCleanly = useCallback(async () => {
    await applyWindowFullscreen(false);
    setWindowFullscreen(false);
  }, [setWindowFullscreen]);

  const toggleWindowFullscreen = useCallback(async () => {
    if (isWindowFullscreen) {
      await exitFullscreenCleanly();
      flashHud("Exited fullscreen");
    } else {
      setTheaterPath(path);
      const entered = await applyWindowFullscreen(true);
      setWindowFullscreen(entered);
      flashHud(entered ? "Fullscreen theater" : "Theater mode");
    }
  }, [exitFullscreenCleanly, flashHud, isWindowFullscreen, path, setTheaterPath, setWindowFullscreen]);

  const handleToggleTheater = useCallback(() => {
    if (isTheater && isWindowFullscreen) {
      void exitFullscreenCleanly();
    }
    toggleTheater(path);
  }, [exitFullscreenCleanly, isTheater, isWindowFullscreen, path, toggleTheater]);

  // Keep DOM fullscreen exits (e.g. browser Esc) synced with store state.
  useEffect(() => {
    if (!isTheater) return;
    const onFsChange = () => {
      if (!isTauriRuntime() && !document.fullscreenElement) {
        setWindowFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [isTheater, setWindowFullscreen]);

  // Ensure OS fullscreen exits if this player unmounts while fullscreen.
  const isFsRef = useRef(isWindowFullscreen);
  isFsRef.current = isWindowFullscreen;
  const isTheaterRef = useRef(isTheater);
  isTheaterRef.current = isTheater;
  useEffect(() => {
    return () => {
      if (isTheaterRef.current && isFsRef.current) {
        void applyWindowFullscreen(false);
        useLectureSyncStore.getState().setWindowFullscreen(false);
      }
    };
  }, [path]);

  // Register this lecture player so slide PDF syncing and reverse jump can drive it.
  useEffect(() => {
    const reg = {
      videoPath: path,
      title: defaultFileName(path),
      seekTo: (secs: number, autoPlay?: boolean) => {
        const v = videoRef.current;
        if (!v) return;
        v.currentTime = Math.max(0, secs);
        if (autoPlay && v.paused) {
          void v.play().catch(() => {});
        }
      },
      getCurrentTime: () => videoRef.current?.currentTime ?? 0,
    };
    registerVideo(reg);
    return () => {
      unregisterVideo(path);
    };
  }, [path, registerVideo, unregisterVideo]);

  // Lazy-activate players on multi-video Canvas pages so off-screen videos don't flood RVC.
  useEffect(() => {
    if (inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: "320px 0px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    const video = videoRef.current;
    if (!video) return;
    let hls: Hls | null = null;
    let cancelled = false;
    let retryTimer: number | null = null;
    let networkRetries = 0;
    let mediaRetries = 0;

    const attach = async (resumeAt?: number, forceRefresh = false) => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const url = await videoApi.resolveStream(path, forceRefresh);
        if (cancelled) return;
        hls?.destroy();
        // The app's CSP blocks blob: workers, so hls.js runs on the main thread.
        hls = new Hls({
          enableWorker: false,
          manifestLoadingTimeOut: 15000,
          manifestLoadingMaxRetry: 3,
          manifestLoadingRetryDelay: 800,
          levelLoadingMaxRetry: 3,
          fragLoadingMaxRetry: 4,
          fragLoadingTimeOut: 20000,
        });
        hls.on(Hls.Events.FRAG_LOADED, () => {
          networkRetries = 0;
          mediaRetries = 0;
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal || cancelled) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
            networkRetries += 1;
            const resume = video.currentTime || resumeAt;
            const delay = 500 * networkRetries;
            retryTimer = window.setTimeout(() => {
              void attach(resume, true);
            }, delay);
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
            mediaRetries += 1;
            if (mediaRetries === 2) hls?.swapAudioCodec();
            hls?.recoverMediaError();
          } else {
            console.warn("Lecture stream failed:", data.details, data.response?.code);
            setLoading(false);
            setError(
              "This recording couldn’t be played. Try again, or sign in to HKUST videos if your session has expired."
            );
          }
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setLoading(false);
          setError(null);
          if (resumeAt && resumeAt > 0) video.currentTime = resumeAt;
        });
        hls.loadSource(url);
        hls.attachMedia(video);
      } catch (e) {
        if (!cancelled) {
          setLoading(false);
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    };

    if (!Hls.isSupported()) {
      setLoading(false);
      setError("Video playback is not supported here.");
      return;
    }
    void attach(undefined, reloadNonce > 0);
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      hls?.destroy();
    };
  }, [path, inView, reloadNonce]);

  // Remember where you stopped in each lecture and report playback time for slide sync.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let lastSaved = 0;
    const restore = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
      const saved = Number(localStorage.getItem(positionKey(path)) ?? 0);
      if (saved > 10 && saved < video.duration - 30) video.currentTime = saved;
    };
    const onDurationChange = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
    };
    const save = () => {
      setCurrentTime(video.currentTime);
      reportVideoTime(path, video.currentTime, false);
      if (Math.abs(video.currentTime - lastSaved) < 5 && !video.paused) return;
      lastSaved = video.currentTime;
      if (video.duration && video.currentTime > video.duration - 30) {
        localStorage.removeItem(positionKey(path));
      } else {
        localStorage.setItem(positionKey(path), String(Math.floor(video.currentTime)));
      }
    };
    const onSeeked = () => {
      setCurrentTime(video.currentTime);
      reportVideoTime(path, video.currentTime, true);
    };
    const onPlay = () => {
      registerVideo({
        videoPath: path,
        title: defaultFileName(path),
        seekTo: (secs: number, autoPlay?: boolean) => {
          const v = videoRef.current;
          if (!v) return;
          v.currentTime = Math.max(0, secs);
          if (autoPlay && v.paused) void v.play().catch(() => {});
        },
        getCurrentTime: () => videoRef.current?.currentTime ?? 0,
      });
      reportVideoTime(path, video.currentTime, true);
    };
    video.addEventListener("loadedmetadata", restore, { once: true });
    video.addEventListener("durationchange", onDurationChange);
    video.addEventListener("timeupdate", save);
    video.addEventListener("pause", save);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("play", onPlay);
    return () => {
      video.removeEventListener("loadedmetadata", restore);
      video.removeEventListener("durationchange", onDurationChange);
      video.removeEventListener("timeupdate", save);
      video.removeEventListener("pause", save);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("play", onPlay);
    };
  }, [path, registerVideo, reportVideoTime]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed]);

  // Lecture keyboard shortcuts (Space/K, Left/Right ±5s, J/L ±10s, C, T, F, M, ,/., Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (hasOpenModal()) return;
      const active = useLectureSyncStore.getState().activeVideo;
      if (!isTheater && active?.videoPath !== path) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable ||
        target?.closest?.("[data-pdf-annotator]")
      ) {
        return;
      }

      const v = videoRef.current;
      if (!v) return;

      if (e.key === "Escape") {
        if (isWindowFullscreen) {
          e.preventDefault();
          e.stopPropagation();
          void exitFullscreenCleanly();
          flashHud("Exited fullscreen");
        } else if (isTheater) {
          e.preventDefault();
          e.stopPropagation();
          setTheaterPath(null);
        }
        return;
      }

      const lower = e.key.toLowerCase();

      if (e.key === " " || lower === "k") {
        // Don't steal Space from focused buttons/links so standard keyboard activation works.
        if (e.key === " " && (tag === "BUTTON" || tag === "A")) return;
        e.preventDefault();
        if (v.paused) {
          void v.play().catch(() => {});
          flashHud("Play");
        } else {
          v.pause();
          flashHud("Paused");
        }
        return;
      }

      if (e.key === "ArrowLeft" || lower === "j") {
        e.preventDefault();
        const delta = lower === "j" ? 10 : 5;
        v.currentTime = Math.max(0, v.currentTime - delta);
        flashHud(`−${delta}s`);
        return;
      }

      if (e.key === "ArrowRight" || lower === "l") {
        e.preventDefault();
        const delta = lower === "l" ? 10 : 5;
        const maxT = Number.isFinite(v.duration) ? v.duration : v.currentTime + delta;
        v.currentTime = Math.min(maxT, v.currentTime + delta);
        flashHud(`+${delta}s`);
        return;
      }

      if (lower === "m") {
        e.preventDefault();
        v.muted = !v.muted;
        flashHud(v.muted ? "Muted" : "Unmuted");
        return;
      }

      if (lower === "c") {
        e.preventDefault();
        setCaptionsOn((prev) => {
          const next = !prev;
          flashHud(next ? "Subtitles on" : "Subtitles off");
          return next;
        });
        return;
      }

      if (lower === "t") {
        e.preventDefault();
        setTranscriptOpen((prev) => {
          const next = !prev;
          flashHud(next ? "Transcript open" : "Transcript hidden");
          return next;
        });
        return;
      }

      if (lower === "f") {
        e.preventDefault();
        handleToggleTheater();
        return;
      }

      if (e.key === "," || e.key === "<") {
        e.preventDefault();
        const idx = SPEEDS.findIndex((s) => s >= speed);
        const nextIdx = Math.max(0, (idx === -1 ? SPEEDS.length - 1 : idx) - 1);
        const nextSpeed = SPEEDS[nextIdx];
        setSpeed(nextSpeed);
        flashHud(`${nextSpeed}×`);
        return;
      }

      if (e.key === "." || e.key === ">") {
        e.preventDefault();
        const idx = SPEEDS.findIndex((s) => s >= speed);
        const nextIdx = Math.min(SPEEDS.length - 1, (idx === -1 ? 0 : idx) + 1);
        const nextSpeed = SPEEDS[nextIdx];
        setSpeed(nextSpeed);
        flashHud(`${nextSpeed}×`);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    exitFullscreenCleanly,
    flashHud,
    handleToggleTheater,
    isTheater,
    isWindowFullscreen,
    path,
    setSpeed,
    setTheaterPath,
    speed,
  ]);

  const handleDownload = async () => {
    const name = defaultFileName(path);
    const dest = await saveFileDialog({
      defaultPath: `${name}.mp4`,
      filters: [{ name: "MP4 video", extensions: ["mp4"] }],
    });
    if (!dest) return;
    const pid = `video-${path}-${Date.now()}`;
    downloadIdRef.current = pid;
    upsertTransfer({
      id: pid,
      kind: "download",
      name: `${name}.mp4`,
      destPath: dest,
      bytes: 0,
      total: null,
      status: "active",
    });
    setDownloading(true);
    setStatus("Downloading…");
    try {
      const saved = await videoApi.download(path, dest, pid);
      upsertTransfer({ id: pid, status: "done", destPath: saved });
      setStatus(
        saved.toLowerCase().endsWith(".ts")
          ? "Saved as .ts (MP4 conversion unavailable)"
          : "Saved"
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      upsertTransfer({ id: pid, status: "error", error: msg });
      setStatus(isTransferStopped(e) ? "Download stopped" : `Download failed: ${msg}`);
    } finally {
      downloadIdRef.current = null;
      setDownloading(false);
    }
  };

  const handleCaptionChange = useCallback((next: CaptionOverlayState) => {
    setCaption((prev) =>
      prev.visible === next.visible &&
      prev.text === next.text &&
      prev.pending === next.pending
        ? prev
        : next
    );
  }, []);

  const handleSlideSyncClick = () => {
    if (isPairedHere) {
      stopPairing();
      return;
    }
    const currentPdf = useLectureSyncStore.getState().activePdf;
    if (!currentPdf) {
      const openFile = useAppStore.getState().previewFile;
      setStatus(
        openFile && isPdfFile(openFile)
          ? "Slide PDF is still loading—try Sync slides again in a moment."
          : "Pick a slide PDF first, then click Sync slides."
      );
      return;
    }
    setStatus(null);
    void startPairing(path);
  };

  const jumpToChapter = (chapter: SlideChapter) => {
    const v = videoRef.current;
    if (v) {
      v.currentTime = Math.max(0, chapter.start);
      reportVideoTime(path, chapter.start, true);
    }
    jumpPdfToSlide(chapter.page);
  };

  const slideSyncLabel = (() => {
    if (!isPairedHere || !pairing) return "Sync slides";
    if (pairingBusy || pairedAlignment?.status === "indexing") return "Indexing slides…";
    if (pairedAlignment?.status === "running" && pairedAlignment.totalChunks > 0) {
      const pct = Math.round(
        (pairedAlignment.completedChunks / pairedAlignment.totalChunks) * 100
      );
      return pairing.videoSlidePage !== null
        ? `Slide ${pairing.videoSlidePage + 1} · ${pct}%`
        : `Syncing ${pct}%`;
    }
    if (pairing.videoSlidePage !== null) {
      return pairing.pausedByUser
        ? `Paused · Slide ${pairing.videoSlidePage + 1}`
        : `Slide ${pairing.videoSlidePage + 1}`;
    }
    return "Slides synced";
  })();

  const handleSignInAndRetry = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await videoApi.signIn(true);
      setInView(true);
      setReloadNonce((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSigningIn(false);
    }
  };

  const handleOpenInRvcWindow = () => {
    const url = `https://rvcmedia.ust.hk/Media/Play?path=${encodeURIComponent(path)}`;
    void authApi.openAuthenticatedWindow(url, defaultFileName(path)).catch(() => {});
  };

  const showCaptionNow =
    caption.visible && (caption.text || caption.pending) && !loading && !error;

  const captionTextClass = (() => {
    if (subtitleSize === "sm") return isTheater ? "text-[14px]" : "text-[13px]";
    if (subtitleSize === "lg") return isTheater ? "text-[20px]" : "text-[14px]";
    return isTheater ? "text-[14px]" : "text-[13px]";
  })();

  const speedSelect = (
    <label className="flex items-center gap-1.5 text-[12px] text-canvas-muted">
      <span className="sr-only">Playback speed</span>
      <select
        aria-label="Playback speed"
        title="Playback speed (, / . keys)"
        value={speed}
        onChange={(e) => setSpeed(Number(e.target.value))}
        className="h-[28px] rounded-md border border-canvas-border bg-[var(--bg-surface)] px-1.5 text-[12px] text-canvas-text tabular-nums"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
    </label>
  );

  const syncSlidesButton = (
    <button
      type="button"
      onClick={handleSlideSyncClick}
      aria-pressed={isPairedHere}
      title={
        isPairedHere
          ? `Synced with ${pairing?.fileName ?? "slides"} — click to disconnect`
          : activePdf
            ? `Sync playback with open slides: ${activePdf.fileName}`
            : "Pick or open a slide PDF in the side panel first"
      }
      className={`linear-ghost-btn bordered inline-flex items-center gap-1.5 ${
        isPairedHere ? "active text-[var(--accent-text)]" : ""
      }`}
    >
      {pairingBusy ||
      (isPairedHere &&
        (pairedAlignment?.status === "indexing" ||
          pairedAlignment?.status === "running")) ? (
        <Loader2 size={13} className="animate-spin" />
      ) : isPairedHere ? (
        <Link2 size={13} />
      ) : (
        <Presentation size={13} />
      )}
      <span className="tabular-nums">{slideSyncLabel}</span>
      {isPairedHere && <Link2Off size={11} className="ml-0.5 opacity-70" />}
    </button>
  );

  const downloadControls = (
    <>
      <button
        type="button"
        onClick={handleDownload}
        disabled={downloading}
        title="Download lecture recording"
        className="linear-ghost-btn bordered inline-flex items-center gap-1.5"
      >
        {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
        <span>{isTheater ? "" : "Download"}</span>
      </button>
      {downloading && (
        <button
          type="button"
          onClick={() => downloadIdRef.current && stopTransfer(downloadIdRef.current)}
          className="linear-ghost-btn bordered inline-flex items-center gap-1.5"
        >
          <Square size={11} /> Stop
        </button>
      )}
    </>
  );

  const theaterButton = (
    <button
      type="button"
      onClick={handleToggleTheater}
      aria-pressed={isTheater}
      title={
        isTheater
          ? "Exit Theater Mode (F or Esc)"
          : "Maximize video alongside slides (F)"
      }
      className={`linear-ghost-btn bordered inline-flex items-center gap-1.5 ${
        isTheater ? "active text-[var(--accent-text)]" : ""
      }`}
    >
      {isTheater ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
      <span>{isTheater ? "Exit theater" : "Theater"}</span>
    </button>
  );

  const fullscreenButton = (
    <button
      type="button"
      onClick={() => void toggleWindowFullscreen()}
      aria-pressed={isWindowFullscreen}
      title={
        isWindowFullscreen
          ? "Exit fullscreen (keeps Theater Mode)"
          : "Fullscreen window with video, subtitles, and slides together"
      }
      className={`linear-ghost-btn bordered inline-flex items-center gap-1.5 ${
        isWindowFullscreen ? "active text-[var(--accent-text)]" : ""
      }`}
    >
      {isWindowFullscreen ? <Minimize size={13} /> : <Maximize size={13} />}
      {!isTheater && <span>Fullscreen</span>}
    </button>
  );

  return (
    <div
      ref={containerRef}
      className={
        isTheater
          ? "lecture-player-theater not-prose"
          : "not-prose my-2 flex flex-col"
      }
    >
      {/* Slim Theater Header */}
      {isTheater && (
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-canvas-border bg-[var(--bg-main)] px-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-semibold text-canvas-text">
              {defaultFileName(path)}
            </span>
            {isPairedHere && pairing?.videoSlidePage !== null && (
              <span className="shrink-0 rounded-full border border-canvas-border bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-text)] tabular-nums">
                Slide {pairing.videoSlidePage + 1}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <SlideDeckPicker placement="down" align="right" compact />
            {syncSlidesButton}
            {fullscreenButton}
            <button
              type="button"
              onClick={handleToggleTheater}
              title="Exit Theater Mode (Esc)"
              aria-label="Exit Theater Mode"
              className="linear-icon-btn"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Video Stage */}
      <div
        className={
          isTheater
            ? "lecture-video-stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black"
            : "group relative aspect-video w-full overflow-hidden rounded-md bg-black"
        }
      >
        <video
          ref={videoRef}
          controls={!error}
          controlsList="nofullscreen"
          playsInline
          preload="metadata"
          className="h-full w-full object-contain"
          aria-label="Lecture recording"
        />

        {/* Quick Theater / Fullscreen corner buttons on inline video hover */}
        {!isTheater && !loading && !error && inView && (
          <div className="pointer-events-auto absolute top-2.5 right-2.5 z-10 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={handleToggleTheater}
              title="Theater Mode with slides (F)"
              aria-label="Enter Theater Mode"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-black/72 px-2 text-[11.5px] font-medium text-white backdrop-blur-xs transition-colors hover:bg-black/90"
            >
              <Maximize2 size={12} />
              <span>Theater</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleWindowFullscreen()}
              title="Fullscreen with video, subtitles, and slides"
              aria-label="Enter Fullscreen Theater"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-black/72 text-white backdrop-blur-xs transition-colors hover:bg-black/90"
            >
              <Maximize size={12} />
            </button>
          </div>
        )}

        {/* Brief keyboard shortcut HUD pill */}
        {hudLabel && (
          <div
            aria-live="polite"
            className="lecture-hud-pill pointer-events-none absolute top-3.5 left-1/2 z-20 -translate-x-1/2"
          >
            {hudLabel}
          </div>
        )}

        {/* Overlay Subtitles */}
        {showCaptionNow && subtitlePlacement === "overlay" && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-x-4 bottom-12 z-10 flex justify-center"
          >
            <div
              className={`max-w-[90%] rounded-md bg-black/82 px-3.5 py-1.5 text-center leading-snug font-medium text-white backdrop-blur-[2px] ${captionTextClass}`}
            >
              {caption.text ? (
                <span>{caption.text}</span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-white/85">
                  <Loader2 size={12} className="animate-spin" /> Transcribing this section…
                </span>
              )}
            </div>
          </div>
        )}

        {/* Loading / Error / Deferred overlay */}
        {(loading || error || !inView) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center text-[13px] text-white/85">
            {error ? (
              <>
                <span className="max-w-md leading-snug">{error}</span>
                <div className="flex flex-wrap items-center justify-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setInView(true);
                      setReloadNonce((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1.5 font-medium text-white hover:bg-white/25"
                  >
                    <RotateCw size={12} /> Retry
                  </button>
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void handleSignInAndRetry()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
                  >
                    {signingIn ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <LogIn size={12} />
                    )}
                    Sign in to HKUST videos
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenInRvcWindow}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/20 px-2.5 py-1.5 text-white/85 hover:bg-white/10"
                  >
                    <ExternalLink size={12} /> Open in window
                  </button>
                </div>
              </>
            ) : !inView ? (
              <button
                type="button"
                onClick={() => setInView(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-white/25"
              >
                Load recording
              </button>
            ) : (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={16} className="animate-spin" />{" "}
                {signingIn ? "Signing in to HKUST videos…" : "Loading recording…"}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Docked Subtitle Bar (below video — never obscures whiteboard or bottom of frame) */}
      {subtitlePlacement === "docked" && captionsOn && caption.visible && !loading && !error && (
        <div
          aria-live="polite"
          className={`lecture-docked-caption ${
            isTheater ? "border-t border-canvas-border" : "mt-1.5 rounded-md border border-canvas-border"
          }`}
        >
          {caption.text ? (
            <p className={`text-center leading-snug font-medium text-canvas-text ${captionTextClass}`}>
              {caption.text}
            </p>
          ) : caption.pending ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-canvas-muted">
              <Loader2 size={12} className="animate-spin" /> Transcribing this section…
            </span>
          ) : (
            <span className="text-[12px] text-canvas-muted">…</span>
          )}
        </div>
      )}

      {/* Slide Timeline & Quick-Jump Strip */}
      {chapters.length > 0 && (
        <div
          className={
            isTheater
              ? "shrink-0 border-t border-canvas-border bg-[var(--bg-main)] px-3 py-1.5"
              : "mt-2 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2.5 py-1.5"
          }
        >
          {duration > 0 && (
            <div
              className="lecture-slide-track mb-1.5"
              role="group"
              aria-label="Slide timeline"
            >
              {chapters.map((ch, idx) => {
                const leftPct = Math.max(0, Math.min(100, (ch.start / duration) * 100));
                const widthPct = Math.max(
                  0.8,
                  Math.min(100 - leftPct, ((ch.end - ch.start) / duration) * 100)
                );
                const isActive = idx === activeChapterIdx;
                return (
                  <button
                    key={`${ch.page}-${ch.start}-${idx}`}
                    type="button"
                    onClick={() => jumpToChapter(ch)}
                    title={`Slide ${ch.page + 1} (${clockTime(ch.start)}–${clockTime(ch.end)})`}
                    aria-label={`Jump to Slide ${ch.page + 1} at ${clockTime(ch.start)}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className={`lecture-slide-seg ${isActive ? "active" : ""}`}
                  />
                );
              })}
            </div>
          )}
          <div
            ref={pillsStripRef}
            className="flex items-center gap-1 overflow-x-auto pb-0.5"
            aria-label="Slide chapters"
          >
            {chapters.map((ch, idx) => {
              const isActive = idx === activeChapterIdx;
              return (
                <button
                  key={`${ch.page}-${ch.start}-${idx}`}
                  type="button"
                  data-chapter-idx={idx}
                  onClick={() => jumpToChapter(ch)}
                  title={`Jump to Slide ${ch.page + 1} (${clockTime(ch.start)})`}
                  className={`lecture-slide-pill ${isActive ? "active" : ""}`}
                >
                  <span>Slide {ch.page + 1}</span>
                  <span className="opacity-70">{clockTime(ch.start)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Inline Primary Controls Row (in Theater Mode, these live cleanly in the slim header & unified bottom bar) */}
      {!isTheater && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-canvas-muted">
          {speedSelect}
          <SlideDeckPicker placement="down" />
          {syncSlidesButton}
          {theaterButton}
          {fullscreenButton}
          {downloadControls}
          {status && <span role="status">{status}</span>}
          {isPairedHere && pairingError && (
            <span role="status" className="text-[var(--status-urgent-text)]">
              {pairingError}
            </span>
          )}
        </div>
      )}

      {/* Subtitles & Synced Transcript */}
      <LectureTranscript
        path={path}
        fileBase={defaultFileName(path)}
        videoRef={videoRef}
        onCaptionChange={handleCaptionChange}
        theaterMode={isTheater}
        captionsOn={captionsOn}
        onCaptionsOnChange={setCaptionsOn}
        panelOpen={transcriptOpen}
        onPanelOpenChange={setTranscriptOpen}
        subtitlePlacement={subtitlePlacement}
        onToggleSubtitlePlacement={toggleSubtitlePlacement}
        subtitleSize={subtitleSize}
        onCycleSubtitleSize={cycleSubtitleSize}
        leadingControls={isTheater ? speedSelect : undefined}
        trailingControls={
          isTheater ? (
            <>
              {status && <span role="status">{status}</span>}
              {isPairedHere && pairingError && (
                <span role="status" className="text-[var(--status-urgent-text)]">
                  {pairingError}
                </span>
              )}
              {downloadControls}
            </>
          ) : undefined
        }
      />
    </div>
  );
};
