import { describe, expect, it } from "vitest";
import {
  clockTime,
  isTimeCovered,
  mergeTranscriptSegments,
  searchTranscriptSegments,
  segmentAt,
  toPlainText,
  toSrt,
  toVtt,
} from "../transcript";

const segs = [
  { start: 0, end: 2.5, text: "Good morning everyone." },
  { start: 2.5, end: 61, text: "Today we talk about scheduling." },
  { start: 3725.25, end: 3727.999, text: "See you next week." },
];

describe("transcript formats", () => {
  it("writes SRT with comma milliseconds and numbered cues", () => {
    const srt = toSrt(segs);
    expect(srt.startsWith("1\n00:00:00,000 --> 00:00:02,500\nGood morning everyone.\n")).toBe(true);
    expect(srt).toContain("3\n01:02:05,250 --> 01:02:07,999\nSee you next week.");
  });

  it("writes WebVTT with a header and dot milliseconds", () => {
    const vtt = toVtt(segs);
    expect(vtt.startsWith("WEBVTT\n\n00:00:00.000 --> 00:00:02.500\n")).toBe(true);
    expect(vtt).toContain("01:02:05.250 --> 01:02:07.999");
  });

  it("groups plain text into timestamped paragraphs", () => {
    expect(toPlainText(segs)).toBe(
      "[0:00] Good morning everyone. Today we talk about scheduling.\n\n[1:02:05] See you next week.\n"
    );
  });

  it("formats clock times", () => {
    expect(clockTime(59.9)).toBe("0:59");
    expect(clockTime(3725)).toBe("1:02:05");
  });

  it("finds the segment playing at a time", () => {
    expect(segmentAt(segs, 0)).toBe(0);
    expect(segmentAt(segs, 30)).toBe(1);
    expect(segmentAt(segs, 1000)).toBe(-1); // long gap
    expect(segmentAt(segs, 3726)).toBe(2);
    expect(segmentAt([], 5)).toBe(-1);
  });

  it("merges out-of-order streaming chunks and deduplicates boundary overlaps", () => {
    const merged = mergeTranscriptSegments(
      [{ start: 36, end: 40, text: "Second chunk." }],
      [
        { start: 0, end: 4, text: "First chunk." },
        { start: 36.1, end: 40.2, text: "second chunk." },
      ]
    );
    expect(merged).toHaveLength(2);
    expect(merged[0].text).toBe("First chunk.");
    expect(merged[1].end).toBe(40.2);
  });

  it("searches transcript segments case-insensitively", () => {
    expect(searchTranscriptSegments(segs, "SCHEDULING")).toEqual([1]);
    expect(searchTranscriptSegments(segs, "week")).toEqual([2]);
    expect(searchTranscriptSegments(segs, "   ")).toEqual([]);
  });

  it("checks whether a playback time is covered by transcribed ranges", () => {
    expect(isTimeCovered([[0, 18], [54, 72]], 12)).toBe(true);
    expect(isTimeCovered([[0, 18], [54, 72]], 35)).toBe(false);
    expect(isTimeCovered([[0, 18], [54, 72]], 60)).toBe(true);
  });
});
