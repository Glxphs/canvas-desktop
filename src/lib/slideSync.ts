import type { TranscriptSegment } from "./transcript";

export interface SlideSpan {
  /** 0-based PDF page index. */
  page: number;
  start: number;
  end: number;
  confidence: number;
  source: "visual" | "transcript" | "fused" | string;
}

export type SlideSyncStatus = "idle" | "indexing" | "running" | "complete" | "stopped" | "error";

export interface SlideAlignment {
  videoPath: string;
  deckId: string;
  pageCount: number;
  status: SlideSyncStatus;
  complete: boolean;
  duration: number;
  completedChunks: number;
  totalChunks: number;
  spans: SlideSpan[];
  /** 0-based page index (string key in JSON) -> list of [start, end] intervals. */
  pageTimestamps: Record<string, Array<[number, number]>>;
  error: string | null;
}

export interface SlidePageInput {
  page: number;
  width: number;
  height: number;
  grayB64: string;
  text: string;
  title: string;
}

export interface SlideDeckInput {
  deckId: string;
  pages: SlidePageInput[];
}

/** Finds the active slide span at `time` (seconds), or null if uncovered. */
export function slideAtTime(spans: SlideSpan[], time: number): SlideSpan | null {
  if (!spans.length || !Number.isFinite(time)) return null;
  let lo = 0;
  let hi = spans.length - 1;
  let candidate = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid].start <= time) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (candidate < 0) return null;
  const span = spans[candidate];
  return time <= span.end + 2.5 ? span : null;
}

/** Returns the discussion intervals for a 0-based PDF page index. */
export function timestampsForSlide(
  alignment: SlideAlignment | null | undefined,
  pageIndex: number
): Array<[number, number]> {
  if (!alignment) return [];
  const raw = alignment.pageTimestamps[String(pageIndex)];
  if (raw && raw.length > 0) return raw;
  return alignment.spans
    .filter((s) => s.page === pageIndex)
    .map((s) => [s.start, s.end] as [number, number]);
}

/**
 * Picks the best timestamp to jump to when the user clicks a slide in the PDF.
 * If the video is already inside one of this slide's visits, cycles to the next
 * visit (so revisited slides are easy to navigate); otherwise jumps to the first visit.
 */
export function pickJumpTimeForSlide(
  intervals: Array<[number, number]>,
  currentTime: number
): number | null {
  if (!intervals.length) return null;
  if (intervals.length === 1) return intervals[0][0];
  const insideIdx = intervals.findIndex(
    ([start, end]) => currentTime >= start - 2 && currentTime <= end + 2
  );
  if (insideIdx >= 0) {
    return intervals[(insideIdx + 1) % intervals.length][0];
  }
  return intervals[0][0];
}

/**
 * Maps transcript segment indices to subtle slide transition markers:
 * each `SlideSpan` attaches to the first segment whose start falls near/after it.
 */
export function slideMarkersForTranscript(
  segments: TranscriptSegment[],
  spans: SlideSpan[]
): Map<number, SlideSpan> {
  const markers = new Map<number, SlideSpan>();
  if (!segments.length || !spans.length) return markers;

  let segIdx = 0;
  let lastPage = -1;
  for (const span of spans) {
    if (span.page === lastPage) continue;
    while (segIdx < segments.length && segments[segIdx].end < span.start - 0.5) {
      segIdx++;
    }
    if (segIdx >= segments.length) break;
    // Only attach if the segment is reasonably near this slide's span.
    if (segments[segIdx].start <= span.end + 3.0) {
      if (!markers.has(segIdx)) {
        markers.set(segIdx, span);
        lastPage = span.page;
      }
    }
  }
  return markers;
}

/** Converts an RGBA pixel buffer (from PDFium `render.raw`) to base64 8-bit grayscale. */
export function rgbaToGrayBase64(rgba: Uint8Array | Uint8ClampedArray): string {
  const pixels = Math.floor(rgba.length / 4);
  const gray = new Uint8Array(pixels);
  for (let i = 0, p = 0; i < pixels; i++, p += 4) {
    // Rec. 601 luminance
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < gray.length; i += chunk) {
    binary += String.fromCharCode(...gray.subarray(i, Math.min(i + chunk, gray.length)));
  }
  return btoa(binary);
}
