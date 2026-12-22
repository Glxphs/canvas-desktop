/** One timed line of a lecture transcript (seconds). */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  model: string;
  language: string | null;
  segments: TranscriptSegment[];
  complete?: boolean;
  duration?: number | null;
  covered_ranges?: Array<[number, number]>;
}

export type LiveTranscribeStatus =
  | "idle"
  | "downloading_model"
  | "loading_model"
  | "running"
  | "complete"
  | "stopped"
  | "error";

export interface LiveTranscriptState {
  path: string;
  status: LiveTranscribeStatus;
  model: string;
  language: string | null;
  segments: TranscriptSegment[];
  coveredRanges: Array<[number, number]>;
  duration: number;
  completedChunks: number;
  totalChunks: number;
  modelDownloadPct: number | null;
  error: string | null;
}

export interface LiveTranscriptEvent {
  path: string;
  status: LiveTranscribeStatus;
  model: string;
  language: string | null;
  addedSegments: TranscriptSegment[];
  replaceAll: boolean;
  coveredRanges: Array<[number, number]>;
  duration: number;
  completedChunks: number;
  totalChunks: number;
  modelDownloadPct: number | null;
  error: string | null;
}

function stamp(seconds: number, sep: "," | "."): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

/** "1:02:03" / "2:03" for the transcript list. */
export function clockTime(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export function toSrt(segments: TranscriptSegment[]): string {
  return segments
    .map((s, i) => `${i + 1}\n${stamp(s.start, ",")} --> ${stamp(s.end, ",")}\n${s.text}\n`)
    .join("\n");
}

export function toVtt(segments: TranscriptSegment[]): string {
  const body = segments
    .map((s) => `${stamp(s.start, ".")} --> ${stamp(s.end, ".")}\n${s.text}\n`)
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

/** Plain text with a [m:ss] marker at each paragraph (about every minute). */
export function toPlainText(segments: TranscriptSegment[]): string {
  const paragraphs: string[] = [];
  let current: string[] = [];
  let paraStart = 0;
  for (const s of segments) {
    if (current.length && s.start - paraStart >= 60) {
      paragraphs.push(`[${clockTime(paraStart)}] ${current.join(" ")}`);
      current = [];
    }
    if (!current.length) paraStart = s.start;
    current.push(s.text);
  }
  if (current.length) paragraphs.push(`[${clockTime(paraStart)}] ${current.join(" ")}`);
  return paragraphs.join("\n\n") + "\n";
}

/** Index of the segment playing at `time`, or -1 (segments are sorted). */
export function segmentAt(segments: TranscriptSegment[], time: number): number {
  let lo = 0;
  let hi = segments.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= time) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found >= 0 && time < segments[found].end + 2 ? found : -1;
}

/** Merges newly streamed segments into an existing sorted list without duplicates. */
export function mergeTranscriptSegments(
  existing: TranscriptSegment[],
  added: TranscriptSegment[]
): TranscriptSegment[] {
  if (added.length === 0) return existing;
  if (existing.length === 0) {
    return added.slice().sort((a, b) => a.start - b.start);
  }
  const combined = [...existing, ...added].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: TranscriptSegment[] = [];
  for (const seg of combined) {
    const prev = out[out.length - 1];
    if (
      prev &&
      Math.abs(prev.start - seg.start) < 0.25 &&
      prev.text.trim().toLowerCase() === seg.text.trim().toLowerCase()
    ) {
      if (seg.end > prev.end) {
        out[out.length - 1] = { ...prev, end: seg.end };
      }
      continue;
    }
    out.push(seg);
  }
  return out;
}

/** Returns indices of segments matching a search query (case-insensitive). */
export function searchTranscriptSegments(
  segments: TranscriptSegment[],
  query: string
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].text.toLowerCase().includes(q)) {
      hits.push(i);
    }
  }
  return hits;
}

/** Returns true if `time` falls inside any already-transcribed range. */
export function isTimeCovered(ranges: Array<[number, number]>, time: number): boolean {
  for (const [start, end] of ranges) {
    if (time >= start - 0.5 && time <= end + 0.5) return true;
  }
  return false;
}
