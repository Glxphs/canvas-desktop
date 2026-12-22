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

  it("keeps https video embeds sandboxed when embeds are allowed", () => {
    const html = `<div style="position: relative; padding-bottom: 56.25%;">
      <iframe src="https://video.example.edu/embed/abc" allowfullscreen allow="autoplay; fullscreen"></iframe>
    </div>`;
    const out = sanitizeAndRewriteCanvasHtml(html, "https://canvas.test.edu", {
      allowEmbeds: true,
    });
    const frame = new DOMParser()
      .parseFromString(out, "text/html")
      .querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("https://video.example.edu/embed/abc");
    expect(frame?.getAttribute("sandbox")).toContain("allow-scripts");
    expect(frame?.getAttribute("sandbox")).not.toContain("allow-top-navigation");
    expect(frame?.hasAttribute("allowfullscreen")).toBe(true);
    // "Open in window" link sits after the 16:9 wrapper, not inside it
    const link = new DOMParser()
      .parseFromString(out, "text/html")
      .querySelector("a[data-embed-open]");
    expect(link?.getAttribute("data-embed-open")).toBe("https://video.example.edu/embed/abc");
    expect(link?.parentElement?.tagName).toBe("BODY");
  });

  it("resolves relative Canvas embeds and drops non-https ones", () => {
    const html = `
      <iframe src="/media_objects_iframe/m-123?type=video"></iframe>
      <iframe src="http://insecure.example.com/player"></iframe>
      <iframe src="javascript:alert(1)"></iframe>
      <iframe src=""></iframe>`;
    const out = sanitizeAndRewriteCanvasHtml(html, "https://canvas.test.edu", {
      allowEmbeds: true,
    });
    const frames = new DOMParser()
      .parseFromString(out, "text/html")
      .querySelectorAll("iframe");
    expect(frames).toHaveLength(1);
    expect(frames[0].getAttribute("src")).toBe(
      "https://canvas.test.edu/media_objects_iframe/m-123?type=video"
    );
  });

  it("swaps HKUST rvcmedia embeds for an in-app player slot", () => {
    const html = `<div style="position: relative; padding-bottom: 56.25%;">
      <iframe src="https://rvcmedia.ust.hk/media/?path=26FA_COMP3511-L1_260903_eSksUEdegz"></iframe>
    </div><p>notes</p>`;
    const out = sanitizeAndRewriteCanvasHtml(html, "https://canvas.test.edu", {
      allowEmbeds: true,
    });
    const doc = new DOMParser().parseFromString(out, "text/html");
    expect(doc.querySelector("iframe")).toBeNull();
    expect(doc.querySelector("a[data-embed-open]")).toBeNull();
    const slot = doc.querySelector("[data-rvc-path]");
    expect(slot?.getAttribute("data-rvc-path")).toBe("26FA_COMP3511-L1_260903_eSksUEdegz");
    expect(slot?.parentElement?.tagName).toBe("BODY");
    expect(out).toContain("<p>notes</p>");
  });

  it("still strips iframes by default (e.g. text submissions)", () => {
    const out = sanitizeAndRewriteCanvasHtml(
      `<iframe src="https://video.example.edu/embed/abc"></iframe><p>ok</p>`,
      "https://canvas.test.edu"
    );
    expect(out).not.toContain("<iframe");
    expect(out).toContain("<p>ok</p>");
  });
});
