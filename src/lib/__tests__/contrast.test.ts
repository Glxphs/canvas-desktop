import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getDeadlineUrgencyClass } from "@/pages/AllAssignmentsPage";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function compositeRgba(
  fg: [number, number, number],
  alpha: number,
  bg: [number, number, number]
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function relLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(
  c1: [number, number, number],
  c2: [number, number, number]
): number {
  const l1 = relLuminance(c1);
  const l2 = relLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

type Rgb = [number, number, number];

/** Reads the shipped theme so these checks cannot drift from the real tokens. */
const css = readFileSync("src/index.css", "utf8");
function themeTokens(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])
  );
}

/** Resolves a hex or rgba() token to the opaque colour seen over `under`. */
function paint(value: string, under: Rgb = [255, 255, 255]): Rgb {
  if (value.startsWith("#")) return hexToRgb(value);
  const [r, g, b, a] = value.match(/[\d.]+/g)!.map(Number);
  return compositeRgba([r, g, b], a, under);
}

describe("WCAG deadline contrast and boundaries", () => {
  describe.each([
    ["light", themeTokens(":root")],
    ["dark", themeTokens(".dark")],
  ])("%s theme", (_name, t) => {
    const main = paint(t["--bg-main"]);

    it("keeps status text >= 4.5:1 on its tint, at rest and on a hovered row", () => {
      for (const under of [main, paint(t["--bg-surface"]), paint(t["--bg-hover"], main)]) {
        for (const status of ["urgent", "progress", "success"]) {
          const tint = paint(t[`--status-${status}-bg`], under);
          expect(contrastRatio(paint(t[`--status-${status}-text`]), tint)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it("keeps body and secondary text >= 4.5:1 on every page surface", () => {
      for (const bg of ["--bg-main", "--bg-surface", "--bg-surface-alt", "--bg-sidebar"]) {
        for (const text of ["--text-1", "--text-2", "--text-3", "--accent-text"]) {
          expect(contrastRatio(paint(t[text]), paint(t[bg]))).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it("keeps sidebar and title bar labels legible", () => {
      for (const bg of ["--shell-bg", "--shell-titlebar", "--shell-active"]) {
        expect(contrastRatio(paint(t["--shell-text-1"]), paint(t[bg]))).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(paint(t["--shell-text-2"]), paint(t[bg]))).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(paint(t["--shell-text-3"]), paint(t["--shell-bg"]))).toBeGreaterThanOrEqual(4.5);
    });

    it("keeps segmented tab labels and white button text >= 4.5:1", () => {
      for (const under of [main, paint(t["--bg-sidebar"])]) {
        expect(contrastRatio(paint(t["--text-2"]), paint(t["--bg-seg"], under))).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio([255, 255, 255], paint(t["--accent"]))).toBeGreaterThanOrEqual(4.5);
    });
  });

  it("applies exact 24h and 72h urgency boundaries", () => {
    expect(getDeadlineUrgencyClass(23.99)).toContain("status-urgent");
    expect(getDeadlineUrgencyClass(24)).toContain("status-progress");
    expect(getDeadlineUrgencyClass(71.99)).toContain("status-progress");
    expect(getDeadlineUrgencyClass(72)).not.toContain("status-progress");
    expect(getDeadlineUrgencyClass(72)).not.toContain("status-urgent");
  });
});
