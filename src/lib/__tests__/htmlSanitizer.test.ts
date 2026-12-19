import { describe, expect, it } from "vitest";
import {
  mapCanvasPathToRoute,
  sanitizeAndRewriteCanvasHtml,
} from "../htmlSanitizer";

describe("htmlSanitizer", () => {
  it("maps internal Canvas paths to app routes", () => {
    expect(mapCanvasPathToRoute("/courses/123/assignments/456")).toBe(
      "/courses/123/assignments/456"
    );
    expect(mapCanvasPathToRoute("/courses/123/pages/week-1")).toBe(
      "/courses/123/pages/week-1"
    );
    expect(mapCanvasPathToRoute("/courses/123/pages/week%201")).toBe(
      "/courses/123/pages/week%201"
    );
    expect(mapCanvasPathToRoute("/courses/123/discussion_topics/99")).toBe(
      "/courses/123/discussions/99"
    );
    expect(mapCanvasPathToRoute("/courses/123/grades")).toBe("/courses/123/grades");
    expect(mapCanvasPathToRoute("/external/path")).toBeNull();
  });

  it("strips dangerous script tags and rewrites Canvas images & links", () => {
    const html = `
      <p>Hello <script>alert(1)</script></p>
      <img src="https://canvas.test.edu/courses/10/files/22/preview" />
      <a href="https://canvas.test.edu/courses/10/assignments/55">HW 1</a>
    `;
    const out = sanitizeAndRewriteCanvasHtml(html, "https://canvas.test.edu");
    expect(out).not.toContain("<script>");
    expect(out).toContain("http://canvas-media.localhost/proxy?url=");
    expect(out).toContain('data-canvas-route="/courses/10/assignments/55"');
  });
});
