import { describe, expect, it } from "vitest";
import {
  pickJumpTimeForSlide,
  rgbaToGrayBase64,
  slideAtTime,
  slideMarkersForTranscript,
  type SlideSpan,
} from "../slideSync";

const spans: SlideSpan[] = [
  { page: 0, start: 0, end: 45, confidence: 0.9, source: "visual" },
  { page: 1, start: 45, end: 110, confidence: 0.85, source: "fused" },
  { page: 2, start: 110, end: 180, confidence: 0.65, source: "transcript" },
  { page: 1, start: 180, end: 210, confidence: 0.88, source: "visual" },
];

describe("slideSync helpers", () => {
  it("finds active slide span at a timestamp", () => {
    expect(slideAtTime(spans, 10)?.page).toBe(0);
    expect(slideAtTime(spans, 45)?.page).toBe(1);
    expect(slideAtTime(spans, 150)?.page).toBe(2);
    expect(slideAtTime(spans, 195)?.page).toBe(1);
    expect(slideAtTime(spans, 400)).toBeNull();
  });

  it("picks reverse jump timestamp and cycles revisited slides", () => {
    const visits: Array<[number, number]> = [
      [45, 110],
      [180, 210],
    ];
    // Outside both visits -> jumps to first visit
    expect(pickJumpTimeForSlide(visits, 10)).toBe(45);
    // Already inside first visit -> cycles to second visit
    expect(pickJumpTimeForSlide(visits, 60)).toBe(180);
    // Inside second visit -> wraps back to first visit
    expect(pickJumpTimeForSlide(visits, 190)).toBe(45);
    expect(pickJumpTimeForSlide([], 0)).toBeNull();
  });

  it("attaches subtle slide transition markers to the first segment of each span", () => {
    const segs = [
      { start: 0, end: 20, text: "Intro" },
      { start: 21, end: 42, text: "Still intro" },
      { start: 46, end: 80, text: "Now slide 2" },
      { start: 112, end: 150, text: "Now slide 3" },
      { start: 182, end: 200, text: "Back to slide 2" },
    ];
    const markers = slideMarkersForTranscript(segs, spans);
    expect(markers.get(0)?.page).toBe(0);
    expect(markers.has(1)).toBe(false);
    expect(markers.get(2)?.page).toBe(1);
    expect(markers.get(3)?.page).toBe(2);
    expect(markers.get(4)?.page).toBe(1);
  });

  it("converts RGBA raster bytes to grayscale base64", () => {
    // 2 pixels: pure white (255,255,255,255) and pure black (0,0,0,255)
    const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]);
    const b64 = rgbaToGrayBase64(rgba);
    const decoded = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(decoded.length).toBe(2);
    expect(decoded[0]).toBeGreaterThan(250);
    expect(decoded[1]).toBe(0);
  });
});
