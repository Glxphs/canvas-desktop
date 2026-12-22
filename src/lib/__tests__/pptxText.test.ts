import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractPptxPages } from "@/lib/pptxText";

describe("extractPptxPages", () => {
  it("reads slides in presentation order, joining split text and including tables", async () => {
    // Made with python-pptx: slide2.xml was moved to the end, slide 3 is blank, and
    // the deck has a PowerPoint section (which lists the slides again).
    const deck = readFileSync(path.resolve("src/test/fixtures/reordered-slides.pptx"));
    expect(await extractPptxPages(new Uint8Array(deck))).toEqual([
      "Intro\nWelcome",
      "Paging\nEach process has its own page table & frames\nVPN\nPFN",
      "",
      "Moved last\nTranslation lookaside buffer",
    ]);
  });

  it("rejects files that are not PowerPoint", async () => {
    await expect(extractPptxPages(new TextEncoder().encode("<html>Sign in</html>".repeat(9)))).rejects.toThrow(
      "Not a readable PowerPoint file"
    );
  });
});
