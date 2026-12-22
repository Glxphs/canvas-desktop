import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeBaseDirectoryUrl,
  isSameBaseSubpageUrl,
  parseCourseWebsiteHtml,
  parseExternalSubpageHtml,
  selectAdditionalWebsiteSections,
  suggestCourseWebsiteUrl,
} from "@/lib/courseWebsiteParser";

const SAMPLES_DIR = path.resolve(process.cwd(), "comp-course-websites");

function loadSampleIfExists(filename: string): string | null {
  const full = path.join(SAMPLES_DIR, filename);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, "utf8");
}

describe("suggestCourseWebsiteUrl", () => {
  it("detects HKUST COMP course codes in various formats", () => {
    expect(suggestCourseWebsiteUrl("COMP3511 (L1)")).toBe(
      "https://course.cse.ust.hk/comp3511/"
    );
    expect(suggestCourseWebsiteUrl("COMP 2012H")).toBe(
      "https://course.cse.ust.hk/comp2012h/"
    );
    expect(suggestCourseWebsiteUrl("Fall 2026", "COMP 2211 Intro to AI")).toBe(
      "https://course.cse.ust.hk/comp2211/"
    );
    expect(suggestCourseWebsiteUrl("MGMT1130 L2")).toBeNull();
  });
});

describe("parseCourseWebsiteHtml (synthetic & fallback)", () => {
  it("resolves relative file links, attaches contextual titles, and filters Canvas overlap", () => {
    const html = `
      <html>
        <head><title>COMP 9999 Demo</title></head>
        <body>
          <nav>
            <a href="#announcements">Announcements</a>
            <a href="#lecture_notes">Lecture Notes</a>
            <a href="#labs">Labs</a>
          </nav>
          <section id="announcements">
            <h2>Announcements</h2>
            <p>Welcome to the course.</p>
          </section>
          <section id="lecture_notes">
            <h2>Lecture Notes</h2>
            <table>
              <tr>
                <td>Week 1</td>
                <td>Process Scheduling</td>
                <td><a href="notes/ch1.pdf">PDF</a></td>
              </tr>
            </table>
          </section>
          <section id="labs">
            <h2>Labs</h2>
            <ul>
              <li>Lab 1 Pointers: <a href="labs/lab1.zip">Code</a></li>
            </ul>
          </section>
        </body>
      </html>
    `;

    const parsed = parseCourseWebsiteHtml(html, "https://course.cse.ust.hk/comp9999/");
    expect(parsed.sections.map((s) => s.id)).toEqual([
      "announcements",
      "lecture_notes",
      "labs",
    ]);

    const lectures = parsed.sections.find((s) => s.id === "lecture_notes")!;
    expect(lectures.files).toHaveLength(1);
    expect(lectures.files[0].url).toBe("https://course.cse.ust.hk/comp9999/notes/ch1.pdf");
    expect(lectures.files[0].title).toBe("Process Scheduling — PDF");
    expect(lectures.files[0].previewable).toBe(true);

    const labs = parsed.sections.find((s) => s.id === "labs")!;
    expect(labs.files[0].title).toBe("Lab 1 Pointers — Code");
    expect(labs.files[0].previewable).toBe(false);

    const additional = selectAdditionalWebsiteSections(
      parsed.sections,
      new Set(["home", "announcements", "assignments", "grades", "people"])
    );
    expect(additional.map((s) => s.id)).toEqual(["lecture_notes", "labs"]);
  });
});

describe("parseCourseWebsiteHtml (real HKUST CSE HTML samples)", () => {
  const cases = [
    {
      file: "COMP 2211 Introduction to Artificial Intelligence.html",
      baseUrl: "https://course.cse.ust.hk/comp2211/",
      expectedAdditionalIds: ["schedule", "gradingscheme", "lectures", "labs", "exams", "selflearning", "faqs"],
    },
    {
      file: "COMP2012 Object-Oriented Programming and Data Structures.html",
      baseUrl: "https://course.cse.ust.hk/comp2012/",
      expectedAdditionalIds: ["schedule", "gradingscheme", "lectures", "labs", "exams", "selflearning"],
    },
    {
      file: "COMP2611 Computer Organization · HKUST.html",
      baseUrl: "https://course.cse.ust.hk/comp2611/",
      expectedAdditionalIds: ["lectures", "tutorials", "labs", "homework", "project", "exams", "recordings"],
      expectedCanvasId: 71940,
    },
    {
      file: "COMP3511 Operating Systems.html",
      baseUrl: "https://course.cse.ust.hk/comp3511/",
      expectedAdditionalIds: ["lecture_notes", "lecture_videos", "lab_tutorials", "homework", "past_exams", "project_assignments"],
      expectedCanvasId: 71995,
    },
  ];

  const typicalCanvasTabs = new Set([
    "home",
    "announcements",
    "assignments",
    "grades",
    "people",
    "syllabus",
    "files",
    "modules",
  ]);

  for (const tc of cases) {
    it(`smart-parses ${tc.file}`, () => {
      const html = loadSampleIfExists(tc.file);
      if (!html) return; // skip gracefully if local sample directory is absent

      const parsed = parseCourseWebsiteHtml(html, tc.baseUrl);
      expect(parsed.sections.length).toBeGreaterThanOrEqual(8);
      expect(parsed.allFiles.length).toBeGreaterThanOrEqual(40);

      if (tc.expectedCanvasId) {
        expect(parsed.detectedCanvasCourseId).toBe(tc.expectedCanvasId);
      }

      const additional = selectAdditionalWebsiteSections(
        parsed.sections,
        typicalCanvasTabs
      );
      const ids = new Set(additional.map((s) => s.id));
      for (const expectedId of tc.expectedAdditionalIds) {
        expect(ids.has(expectedId)).toBe(true);
      }
      // Hero / overlapping Canvas tabs are excluded by default
      expect(ids.has("announcements")).toBe(false);
      expect(ids.has("people")).toBe(false);
    });
  }

  it("detects same-base lab/PA subpages on COMP2211 and classifies .jar files on COMP2611 as files", () => {
    const html2211 = loadSampleIfExists(
      "COMP 2211 Introduction to Artificial Intelligence.html"
    );
    if (html2211) {
      const parsed = parseCourseWebsiteHtml(
        html2211,
        "https://course.cse.ust.hk/comp2211/"
      );
      expect(
        parsed.allSubpages.some((sp) =>
          sp.url.includes("/comp2211/labs/lab1/")
        )
      ).toBe(true);
      expect(
        parsed.allSubpages.some((sp) =>
          sp.url.includes("/comp2211/assignments/pa1/")
        )
      ).toBe(true);
    }

    const html2611 = loadSampleIfExists(
      "COMP2611 Computer Organization · HKUST.html"
    );
    if (html2611) {
      const parsed = parseCourseWebsiteHtml(
        html2611,
        "https://course.cse.ust.hk/comp2611/"
      );
      expect(
        parsed.allFiles.some((f) => f.fileName.endsWith(".jar"))
      ).toBe(true);
      expect(
        parsed.allSubpages.some((sp) => sp.url.endsWith(".jar"))
      ).toBe(false);
    }
  });
});

describe("parseExternalSubpageHtml & same-base URL helpers", () => {
  it("computes base directory and distinguishes same-base subpages from files and external links", () => {
    const base = computeBaseDirectoryUrl(
      "https://course.cse.ust.hk/comp2211/index.html"
    );
    expect(base).toBe("https://course.cse.ust.hk/comp2211/");
    expect(
      isSameBaseSubpageUrl("https://course.cse.ust.hk/comp2211/labs/lab1/", base)
    ).toBe(true);
    expect(
      isSameBaseSubpageUrl("https://course.cse.ust.hk/comp2211/notes/lec1.pdf", base)
    ).toBe(false);
    expect(
      isSameBaseSubpageUrl("https://course.cse.ust.hk/comp2211/", base)
    ).toBe(false);
    expect(
      isSameBaseSubpageUrl("https://github.com/hkust/comp2211", base)
    ).toBe(false);
  });

  it("extracts headings, files, proxied images, and same-base links from a lab subpage", () => {
    const labHtml = `
      <html>
        <head><title>Lab 1 - NumPy</title></head>
        <body>
          <nav><a href="../../">Home</a></nav>
          <main>
            <h1>Lab 1 - NumPy</h1>
            <h2>Setup</h2>
            <p>Download <a href="lab1_starter.ipynb">starter notebook</a> and <a href="data.zip">dataset</a>.</p>
            <img src="diagram.png" />
            <h2>Next</h2>
            <p>Continue to <a href="../lab2/">Lab 2</a> or visit <a href="https://numpy.org">NumPy docs</a>.</p>
          </main>
        </body>
      </html>
    `;
    const parsed = parseExternalSubpageHtml(
      labHtml,
      "https://course.cse.ust.hk/comp2211/labs/lab1/",
      "https://course.cse.ust.hk/comp2211/"
    );
    expect(parsed.title).toBe("Lab 1 - NumPy");
    expect(parsed.headings.map((h) => h.text)).toEqual([
      "Lab 1 - NumPy",
      "Setup",
      "Next",
    ]);
    expect(parsed.files.map((f) => f.fileName)).toEqual([
      "lab1_starter.ipynb",
      "data.zip",
    ]);
    expect(parsed.html).toContain("data-ext-subpage-url=\"https://course.cse.ust.hk/comp2211/labs/lab2/\"");
    expect(parsed.html).toContain("canvas-media.localhost/proxy?ext=");
  });

  it("uses actual filename instead of placeholder 'Click here' or 'here' labels", () => {
    const html = `
      <html><body>
        <section id="labs">
          <h2>Labs</h2>
          <p>Download starter: <a href="labs/lab1_skeleton.zip">Click here</a></p>
          <p>Notes: <a href="notes/lecture01.pdf">Click here to download</a></p>
          <p>Ref: <a href="ref/cheatsheet.pdf">here</a></p>
        </section>
      </body></html>
    `;
    const parsed = parseCourseWebsiteHtml(html, "https://course.cse.ust.hk/comp2211/");
    expect(parsed.allFiles.map((f) => f.title)).toEqual([
      "lab1_skeleton.zip",
      "lecture01.pdf",
      "cheatsheet.pdf",
    ]);
  });
});
