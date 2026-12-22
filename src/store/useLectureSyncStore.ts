import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { slideSyncApi } from "@/lib/canvasApi";
import {
  pickJumpTimeForSlide,
  slideAtTime,
  timestampsForSlide,
  type SlideAlignment,
  type SlideDeckInput,
} from "@/lib/slideSync";

export interface ActivePdfDeck {
  deckId: string;
  fileName: string;
  pageCount: number;
  extractDeck: () => Promise<SlideDeckInput>;
  goToPage: (pageIndex: number) => void;
  getCurrentPage: () => number;
}

export interface ActiveLectureVideo {
  videoPath: string;
  title: string;
  seekTo: (secs: number, autoPlay?: boolean) => void;
  getCurrentTime: () => number;
}

export interface SlidePairing {
  videoPath: string;
  deckId: string;
  fileName: string;
  followEnabled: boolean;
  /** Set when the user manually scrolls/changes pages in the PDF viewer. */
  pausedByUser: boolean;
  /** 0-based page index matched to the current video playhead, if known. */
  videoSlidePage: number | null;
  currentTime: number;
}

const alignmentKey = (videoPath: string, deckId: string) => `${videoPath}::${deckId}`;

interface LectureSyncStoreState {
  activeVideo: ActiveLectureVideo | null;
  activePdf: ActivePdfDeck | null;
  pairing: SlidePairing | null;
  alignments: Record<string, SlideAlignment | undefined>;
  pairingBusy: boolean;
  pairingError: string | null;
  /** Video path currently maximized in Lecture Theater split mode, or null. */
  theaterPath: string | null;
  /** True when the app window is in OS/browser fullscreen for Lecture Theater. */
  isWindowFullscreen: boolean;

  registerVideo: (video: ActiveLectureVideo) => void;
  unregisterVideo: (videoPath: string) => void;
  registerPdf: (pdf: ActivePdfDeck) => void;
  unregisterPdf: (deckId: string) => void;
  setTheaterPath: (path: string | null) => void;
  toggleTheater: (path: string) => void;
  exitTheater: () => void;
  setWindowFullscreen: (fullscreen: boolean) => void;

  /** Pairs the active (or specified) lecture video with the currently open PDF and starts matching. */
  startPairing: (videoPath?: string, forceRestart?: boolean) => Promise<void>;
  stopPairing: () => void;
  setFollowEnabled: (enabled: boolean) => void;
  pauseFollowByUser: () => void;
  resumeFollow: () => void;
  reportVideoTime: (videoPath: string, secs: number, isSeek?: boolean) => void;
  jumpVideoToSlide: (pageIndex: number) => boolean;
  jumpPdfToSlide: (pageIndex: number) => void;
  getAlignmentForVideo: (videoPath: string) => SlideAlignment | null;
}

const STORE_GLOBAL_KEY = "__canvasDesktopLectureSyncStore__";
const LISTENER_GLOBAL_KEY = "__canvasDesktopSlideListenerInstalled__";

let lastCursorSentAt = 0;
let lastCursorSentTime = -1;

function ensureSlideSyncListener() {
  if (typeof window === "undefined") return;
  const g = globalThis as Record<string, unknown>;
  if (g[LISTENER_GLOBAL_KEY]) return;
  g[LISTENER_GLOBAL_KEY] = true;
  void listen<SlideAlignment>("slides:sync", (ev) => {
    const align = ev.payload;
    const key = alignmentKey(align.videoPath, align.deckId);
    useLectureSyncStore.setState((state) => {
      const nextAlignments = { ...state.alignments, [key]: align };
      const pairing = state.pairing;
      if (
        pairing &&
        pairing.videoPath === align.videoPath &&
        pairing.deckId === align.deckId
      ) {
        const span = slideAtTime(align.spans, pairing.currentTime);
        return {
          alignments: nextAlignments,
          pairingError: align.error ?? state.pairingError,
          pairing: {
            ...pairing,
            videoSlidePage: span ? span.page : pairing.videoSlidePage,
          },
        };
      }
      return { alignments: nextAlignments };
    });
  }).catch(() => {
    g[LISTENER_GLOBAL_KEY] = false;
  });
}

function createLectureSyncStore() {
  return create<LectureSyncStoreState>((set, get) => ({
  activeVideo: null,
  activePdf: null,
  pairing: null,
  alignments: {},
  pairingBusy: false,
  pairingError: null,
  theaterPath: null,
  isWindowFullscreen: false,

  setTheaterPath: (theaterPath) => set({ theaterPath }),
  toggleTheater: (path) =>
    set((state) => ({
      theaterPath: state.theaterPath === path ? null : path,
    })),
  exitTheater: () => set({ theaterPath: null, isWindowFullscreen: false }),
  setWindowFullscreen: (isWindowFullscreen) => set({ isWindowFullscreen }),

  registerVideo: (video) => {
    ensureSlideSyncListener();
    set((state) => {
      // If pairing already targets this video, keep it intact; otherwise just update activeVideo.
      if (state.activeVideo?.videoPath === video.videoPath) {
        return { activeVideo: video };
      }
      return { activeVideo: video };
    });
  },

  unregisterVideo: (videoPath) => {
    const { activeVideo, pairing, alignments } = get();
    if (pairing && pairing.videoPath === videoPath) {
      const a = alignments[alignmentKey(pairing.videoPath, pairing.deckId)];
      if (a && a.status === "running") {
        void slideSyncApi.stop(pairing.videoPath, pairing.deckId).catch(() => {});
      }
    }
    set((state) => ({
      activeVideo:
        activeVideo?.videoPath === videoPath ? null : state.activeVideo,
      pairing:
        state.pairing?.videoPath === videoPath ? null : state.pairing,
      pairingError:
        state.pairing?.videoPath === videoPath ? null : state.pairingError,
      theaterPath:
        state.theaterPath === videoPath ? null : state.theaterPath,
    }));
  },

  registerPdf: (pdf) => {
    ensureSlideSyncListener();
    set({ activePdf: pdf });
    // If an active video already has a cached alignment with this newly opened PDF, hydrate it quietly.
    const video = get().activeVideo;
    if (video) {
      void slideSyncApi
        .getCachedAlignment(video.videoPath, pdf.deckId)
        .then((cached) => {
          if (!cached) return;
          const key = alignmentKey(video.videoPath, pdf.deckId);
          set((state) => ({
            alignments: { ...state.alignments, [key]: cached },
          }));
        })
        .catch(() => {});
    }
  },

  unregisterPdf: (deckId) => {
    const { pairing, alignments } = get();
    if (pairing && pairing.deckId === deckId) {
      const a = alignments[alignmentKey(pairing.videoPath, pairing.deckId)];
      if (a && a.status === "running") {
        void slideSyncApi.stop(pairing.videoPath, pairing.deckId).catch(() => {});
      }
    }
    set((state) => ({
      activePdf: state.activePdf?.deckId === deckId ? null : state.activePdf,
      pairing: state.pairing?.deckId === deckId ? null : state.pairing,
    }));
  },

  startPairing: async (videoPathOverride, forceRestart = false) => {
    ensureSlideSyncListener();
    const { activeVideo, activePdf, pairing } = get();
    const videoPath = videoPathOverride ?? activeVideo?.videoPath;
    if (!videoPath || !activePdf) {
      set({
        pairingError: !activePdf
          ? "Open a slide PDF in the side panel first."
          : "Open a lecture video first.",
      });
      return;
    }

    // Stop any previous different pairing cleanly.
    if (
      pairing &&
      (pairing.videoPath !== videoPath || pairing.deckId !== activePdf.deckId)
    ) {
      void slideSyncApi.stop(pairing.videoPath, pairing.deckId).catch(() => {});
    }

    const currentTime =
      activeVideo?.videoPath === videoPath ? activeVideo.getCurrentTime() : 0;
    const key = alignmentKey(videoPath, activePdf.deckId);

    set({
      pairingBusy: true,
      pairingError: null,
      pairing: {
        videoPath,
        deckId: activePdf.deckId,
        fileName: activePdf.fileName,
        followEnabled: true,
        pausedByUser: false,
        videoSlidePage: null,
        currentTime,
      },
    });

    try {
      // 1. Instant hit if a complete mapping is already cached on disk!
      if (!forceRestart) {
        const cached = await slideSyncApi.getCachedAlignment(
          videoPath,
          activePdf.deckId
        );
        if (cached && cached.complete) {
          const span = slideAtTime(cached.spans, currentTime);
          set((state) => ({
            pairingBusy: false,
            alignments: { ...state.alignments, [key]: cached },
            pairing:
              state.pairing?.videoPath === videoPath &&
              state.pairing?.deckId === activePdf.deckId
                ? {
                    ...state.pairing,
                    videoSlidePage: span ? span.page : null,
                  }
                : state.pairing,
          }));
          if (span) activePdf.goToPage(span.page);
          return;
        }
      }

      // 2. Render low-res grayscale thumbnails + extract text from PDFium and send to Rust.
      set((state) => ({
        alignments: {
          ...state.alignments,
          [key]: {
            videoPath,
            deckId: activePdf.deckId,
            pageCount: activePdf.pageCount,
            status: "indexing",
            complete: false,
            duration: 0,
            completedChunks: 0,
            totalChunks: 0,
            spans: [],
            pageTimestamps: {},
            error: null,
          },
        },
      }));

      const deck = await activePdf.extractDeck();
      await slideSyncApi.indexDeck(deck);

      // Verify user didn't close the PDF or cancel while indexing.
      const currentPairing = get().pairing;
      if (
        !currentPairing ||
        currentPairing.videoPath !== videoPath ||
        currentPairing.deckId !== activePdf.deckId
      ) {
        set({ pairingBusy: false });
        return;
      }

      // 3. Start real-time chunked slide matching prioritized at currentTime.
      const initial = await slideSyncApi.start(
        videoPath,
        activePdf.deckId,
        currentTime,
        forceRestart
      );
      const span = slideAtTime(initial.spans, currentTime);
      set((state) => ({
        pairingBusy: false,
        alignments: { ...state.alignments, [key]: initial },
        pairing:
          state.pairing?.videoPath === videoPath &&
          state.pairing?.deckId === activePdf.deckId
            ? {
                ...state.pairing,
                videoSlidePage: span ? span.page : state.pairing.videoSlidePage,
              }
            : state.pairing,
      }));
      if (span) activePdf.goToPage(span.page);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set({ pairingBusy: false, pairingError: msg });
    }
  },

  stopPairing: () => {
    const { pairing } = get();
    if (pairing) {
      void slideSyncApi.stop(pairing.videoPath, pairing.deckId).catch(() => {});
    }
    set({ pairing: null, pairingBusy: false, pairingError: null });
  },

  setFollowEnabled: (enabled) =>
    set((state) =>
      state.pairing
        ? {
            pairing: {
              ...state.pairing,
              followEnabled: enabled,
              pausedByUser: enabled ? false : state.pairing.pausedByUser,
            },
          }
        : {}
    ),

  pauseFollowByUser: () =>
    set((state) =>
      state.pairing && state.pairing.followEnabled && !state.pairing.pausedByUser
        ? { pairing: { ...state.pairing, pausedByUser: true } }
        : {}
    ),

  resumeFollow: () => {
    const { pairing, activePdf } = get();
    if (!pairing) return;
    set({
      pairing: {
        ...pairing,
        followEnabled: true,
        pausedByUser: false,
      },
    });
    if (
      pairing.videoSlidePage !== null &&
      activePdf &&
      activePdf.deckId === pairing.deckId
    ) {
      activePdf.goToPage(pairing.videoSlidePage);
    }
  },

  reportVideoTime: (videoPath, secs, isSeek = false) => {
    const { pairing, alignments } = get();
    if (!pairing || pairing.videoPath !== videoPath) return;
    const align = alignments[alignmentKey(pairing.videoPath, pairing.deckId)];

    // Forward seek / periodic cursor updates to backend while matching is still running.
    if (align && align.status === "running") {
      const now = Date.now();
      if (
        isSeek ||
        (Math.abs(secs - lastCursorSentTime) >= 4 && now - lastCursorSentAt >= 1200)
      ) {
        lastCursorSentAt = now;
        lastCursorSentTime = secs;
        void slideSyncApi
          .updateCursor(pairing.videoPath, pairing.deckId, secs)
          .catch(() => {});
      }
    }

    const span = align ? slideAtTime(align.spans, secs) : null;
    const nextPage = span ? span.page : pairing.videoSlidePage;
    const timeChanged = Math.abs(secs - pairing.currentTime) >= 0.5 || isSeek;
    if (nextPage !== pairing.videoSlidePage || timeChanged) {
      set((state) =>
        state.pairing && state.pairing.videoPath === videoPath
          ? {
              pairing: {
                ...state.pairing,
                currentTime: secs,
                videoSlidePage: nextPage,
              },
            }
          : {}
      );
    }
  },

  jumpVideoToSlide: (pageIndex) => {
    const { activeVideo, pairing, alignments } = get();
    if (!activeVideo || !pairing || activeVideo.videoPath !== pairing.videoPath) {
      return false;
    }
    const align = alignments[alignmentKey(pairing.videoPath, pairing.deckId)];
    const intervals = timestampsForSlide(align, pageIndex);
    const target = pickJumpTimeForSlide(intervals, activeVideo.getCurrentTime());
    if (target === null) return false;
    activeVideo.seekTo(target, false);
    set((state) =>
      state.pairing
        ? {
            pairing: {
              ...state.pairing,
              currentTime: target,
              videoSlidePage: pageIndex,
              pausedByUser: false,
            },
          }
        : {}
    );
    return true;
  },

  jumpPdfToSlide: (pageIndex) => {
    const { activePdf, pairing } = get();
    if (!activePdf) return;
    if (pairing && pairing.deckId === activePdf.deckId) {
      activePdf.goToPage(pageIndex);
      if (pairing.videoSlidePage !== null && pairing.videoSlidePage !== pageIndex) {
        set({ pairing: { ...pairing, pausedByUser: true } });
      }
    }
  },

  getAlignmentForVideo: (videoPath) => {
    const { pairing, alignments } = get();
    if (pairing && pairing.videoPath === videoPath) {
      return alignments[alignmentKey(videoPath, pairing.deckId)] ?? null;
    }
    // Fall back to any cached/loaded alignment for this video.
    const prefix = `${videoPath}::`;
    for (const [k, v] of Object.entries(alignments)) {
      if (k.startsWith(prefix) && v && v.spans.length > 0) return v;
    }
    return null;
  },
}));
}

type LectureSyncStoreHook = ReturnType<typeof createLectureSyncStore>;

export const useLectureSyncStore: LectureSyncStoreHook = (() => {
  const g = globalThis as Record<string, unknown>;
  if (!g[STORE_GLOBAL_KEY]) {
    g[STORE_GLOBAL_KEY] = createLectureSyncStore();
  }
  return g[STORE_GLOBAL_KEY] as LectureSyncStoreHook;
})();
