import { beforeEach, describe, expect, it } from "vitest";
import {
  addCourseSyncedFiles,
  clearCourseSyncedFiles,
  clearCourseSyncFolder,
  clearCourseSyncManifest,
  findSyncedFileByCanvasFileId,
  formatOrderedName,
  generateIcsCalendar,
  isSyncFilterActive,
  loadAssignmentChecklist,
  loadCourseSyncConfig,
  loadCourseSyncedFiles,
  loadCourseSyncFilter,
  loadCourseSyncFolder,
  loadCourseSyncManifest,
  loadCourseSyncSettings,
  loadCustomReminders,
  loadPinnedCourseIds,
  loadVideoTimestamp,
  removeCourseSyncedItems,
  saveAssignmentChecklist,
  saveCourseSyncConfig,
  saveCourseSyncFilter,
  saveCourseSyncFolder,
  saveCourseSyncSettings,
  saveCustomReminders,
  savePinnedCourseIds,
  saveVideoTimestamp,
  upsertCourseSyncedItems,
} from "../localData";
import { extractLinkedFileIdsFromHtml } from "../courseSync";
import { formatRemainingCountdown } from "../format";
import { formatSidebarCourseLabel } from "@/components/common/LinearGlyphs";
import type { CanvasCalendarEvent } from "@/types/canvas";

describe("localData helpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("persists pinned course IDs isolated per account", () => {
    expect(loadPinnedCourseIds("acct-1")).toEqual([]);
    savePinnedCourseIds("acct-1", [101, 202]);
    savePinnedCourseIds("acct-2", [303]);

    expect(loadPinnedCourseIds("acct-1")).toEqual([101, 202]);
    expect(loadPinnedCourseIds("acct-2")).toEqual([303]);
  });

  it("persists per-course sync folders", () => {
    expect(loadCourseSyncFolder("acct-1", 101)).toBeNull();
    saveCourseSyncFolder("acct-1", 101, "C:\\Courses\\CS101");
    saveCourseSyncFolder("acct-1", 202, "C:\\Courses\\MATH202");

    expect(loadCourseSyncFolder("acct-1", 101)).toBe("C:\\Courses\\CS101");
    expect(loadCourseSyncFolder("acct-1", 202)).toBe("C:\\Courses\\MATH202");
    expect(loadCourseSyncFolder("acct-2", 101)).toBeNull();
  });

  it("saves and clears video playback timestamps", () => {
    expect(loadVideoTimestamp(99)).toBe(0);
    saveVideoTimestamp(99, 142.8);
    expect(loadVideoTimestamp(99)).toBe(142);

    // <= 1 second resets the stored position
    saveVideoTimestamp(99, 0.5);
    expect(loadVideoTimestamp(99)).toBe(0);
  });

  it("persists assignment checklists and personal notes", () => {
    expect(loadAssignmentChecklist("acct-1", 10, 50)).toEqual({
      tasks: [],
      notes: "",
    });

    saveAssignmentChecklist("acct-1", 10, 50, {
      tasks: [
        { id: "t1", text: "Outline report", done: true },
        { id: "t2", text: "Run benchmarks", done: false },
      ],
      notes: "Remember to cite paper B.",
    });

    const loaded = loadAssignmentChecklist("acct-1", 10, 50);
    expect(loaded.tasks).toHaveLength(2);
    expect(loaded.tasks[0]).toEqual({
      id: "t1",
      text: "Outline report",
      done: true,
    });
    expect(loaded.notes).toBe("Remember to cite paper B.");
  });

  it("persists custom reminders per account", () => {
    expect(loadCustomReminders("acct-1")).toEqual([]);
    const reminder = {
      id: "r1",
      courseId: 10,
      assignmentId: 50,
      title: "Project 1",
      dueAt: "2026-05-01T23:59:00Z",
      remindAt: "2026-05-01T21:59:00Z",
      offsetMinutes: 120,
      fired: false,
    };
    saveCustomReminders("acct-1", [reminder]);
    expect(loadCustomReminders("acct-1")).toEqual([reminder]);
    expect(loadCustomReminders("acct-2")).toEqual([]);
  });

  it("generates valid RFC 5545 ICS calendar and escapes special characters", () => {
    const events: CanvasCalendarEvent[] = [
      {
        id: "ev-1",
        title: "Lab 1, Part A; Intro",
        start_at: "2026-04-20T14:00:00.000Z",
        end_at: "2026-04-20T15:30:00.000Z",
        context_name: "CS101",
        description: "<p>Bring <b>laptop</b></p>",
        location_name: "Room 302, Hall B",
      },
      {
        id: "ev-undated",
        title: "No date event",
      },
    ];

    const ics = generateIcsCalendar(events, "My Canvas");
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("X-WR-CALNAME:My Canvas\r\n");
    expect(ics).toContain("BEGIN:VEVENT\r\n");
    expect(ics).toContain("UID:canvas-desktop-ev-1@canvas.local\r\n");
    expect(ics).toContain("DTSTART:20260420T140000Z\r\n");
    expect(ics).toContain("DTEND:20260420T153000Z\r\n");
    expect(ics).toContain("SUMMARY:Lab 1\\, Part A\\; Intro\r\n");
    expect(ics).toContain("LOCATION:Room 302\\, Hall B\r\n");
    expect(ics).toContain("END:VEVENT\r\n");
    expect(ics).toContain("END:VCALENDAR\r\n");
    expect(ics).not.toContain("ev-undated");
  });

  it("detects active legacy sync filters", () => {
    expect(isSyncFilterActive({ categories: [], customExtensions: "" })).toBe(false);
    expect(isSyncFilterActive({ categories: ["pdf"], customExtensions: "" })).toBe(true);
    expect(isSyncFilterActive({ categories: [], customExtensions: "ipynb" })).toBe(true);
  });

  it("defaults the sync size limit to 100 MB, persists changes, and ignores legacy type filters", () => {
    expect(loadCourseSyncConfig("acct-1", 300).maxFileSizeMb).toBe(100);

    const cfg = loadCourseSyncConfig("acct-1", 300);
    saveCourseSyncConfig("acct-1", 300, { ...cfg, maxFileSizeMb: null });
    expect(loadCourseSyncConfig("acct-1", 300).maxFileSizeMb).toBeNull();
    saveCourseSyncConfig("acct-1", 300, { ...cfg, maxFileSizeMb: 250 });
    expect(loadCourseSyncConfig("acct-1", 300).maxFileSizeMb).toBe(250);

    // A config saved before the size limit existed (with per-part type filters)
    window.localStorage.setItem(
      "canvas-desktop-course-sync-config:acct-1",
      JSON.stringify({
        "301": {
          folderPath: "C:\\Courses\\OLD",
          prefixOrder: false,
          autoSync: true,
          parts: { files: { enabled: true, filter: { categories: ["pdf"], customExtensions: "" } } },
        },
      })
    );
    const legacy = loadCourseSyncConfig("acct-1", 301);
    expect(legacy.maxFileSizeMb).toBe(100);
    expect(legacy.parts.files).toEqual({ enabled: true });
    expect(legacy.autoSync).toBe(true);
  });

  it("persists and clears sync folders, sync filters, and tracked synced files", () => {
    saveCourseSyncFolder("acct-1", 101, "C:\\Courses\\CS101");
    saveCourseSyncFilter("acct-1", 101, {
      categories: ["pdf", "slides"],
      customExtensions: "ipynb",
    });
    expect(loadCourseSyncFilter("acct-1", 101)).toEqual({
      categories: ["pdf", "slides"],
      customExtensions: "ipynb",
    });

    addCourseSyncedFiles("acct-1", 101, ["C:\\Courses\\CS101\\W1\\a.pdf"]);
    addCourseSyncedFiles("acct-1", 101, [
      "C:\\Courses\\CS101\\W1\\a.pdf",
      "C:\\Courses\\CS101\\W2\\b.pdf",
    ]);
    expect(loadCourseSyncedFiles("acct-1", 101)).toEqual([
      "C:\\Courses\\CS101\\W1\\a.pdf",
      "C:\\Courses\\CS101\\W2\\b.pdf",
    ]);

    clearCourseSyncedFiles("acct-1", 101);
    expect(loadCourseSyncedFiles("acct-1", 101)).toEqual([]);

    clearCourseSyncFolder("acct-1", 101);
    expect(loadCourseSyncFolder("acct-1", 101)).toBeNull();
  });

  it("manages per-item sync manifest, lookup by file ID, settings, and order prefixing", () => {
    upsertCourseSyncedItems("acct-1", 101, [
      {
        key: "module-file:10",
        kind: "file",
        itemId: 10,
        contentId: 555,
        moduleId: 1,
        path: "C:\\Courses\\CS101\\01 - Week 1\\01 - Slides.pdf",
        syncedAt: "2026-12-19T10:00:00Z",
      },
    ]);

    const manifest = loadCourseSyncManifest("acct-1", 101);
    expect(manifest["module-file:10"]?.contentId).toBe(555);
    expect(findSyncedFileByCanvasFileId("acct-1", 555)?.path).toContain(
      "Slides.pdf"
    );

    removeCourseSyncedItems("acct-1", 101, ["module-file:10"]);
    expect(loadCourseSyncManifest("acct-1", 101)).toEqual({});
    clearCourseSyncManifest("acct-1", 101);

    saveCourseSyncSettings("acct-1", 101, {
      prefixOrder: true,
      autoSync: true,
      syncedModuleIds: [1, 2],
    });
    expect(loadCourseSyncSettings("acct-1", 101)).toEqual({
      prefixOrder: true,
      autoSync: true,
      syncedModuleIds: [1, 2],
    });

    expect(formatOrderedName(0, "Week 1", true)).toBe("01 - Week 1");
    expect(formatOrderedName(0, "01 - Week 1", true)).toBe("01 - Week 1");
    expect(formatOrderedName(0, "Week 1", false)).toBe("Week 1");
  });

  it("formats remaining countdowns in weeks, days, hours, and returns null for past dates", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    expect(formatRemainingCountdown("2026-12-19T11:59:00Z", now)).toBeNull();
    expect(formatRemainingCountdown("2026-12-19T12:45:00Z", now)).toBe("45m");
    expect(formatRemainingCountdown("2026-12-19T17:00:00Z", now)).toBe("5h");
    expect(formatRemainingCountdown("2026-12-21T18:00:00Z", now)).toBe("2d 6h");
    expect(formatRemainingCountdown("2027-01-05T12:00:00Z", now)).toBe("2w 3d");
  });

  it("persists per-part CourseSyncConfig and extracts linked file IDs from Home HTML", () => {
    // Legacy folder migration
    saveCourseSyncFolder("acct-1", 77, "C:\\Courses\\COMP2011");
    const migrated = loadCourseSyncConfig("acct-1", 77);
    expect(migrated.folderPath).toBe("C:\\Courses\\COMP2011");
    expect(migrated.parts.modules.enabled).toBe(true);
    expect(migrated.parts.files.enabled).toBe(false);

    // Save custom per-part config
    migrated.parts.home.enabled = true;
    migrated.parts.files.enabled = true;
    migrated.parts.quizzes.enabled = true;
    migrated.parts.quizzes.mode = "practice";
    saveCourseSyncConfig("acct-1", 77, migrated);

    const reloaded = loadCourseSyncConfig("acct-1", 77);
    expect(reloaded.parts.home.enabled).toBe(true);
    expect(reloaded.parts.files.enabled).toBe(true);
    expect(reloaded.parts.quizzes.mode).toBe("practice");

    // Linked file IDs from HTML
    const ids = extractLinkedFileIdsFromHtml(
      '<p><a href="/courses/77/files/101/download">Syllabus</a> and <a href="https://canvas.test/courses/77/files/202?wrap=1">Slides</a> and dup /files/101</p>'
    );
    expect(ids).toEqual([101, 202]);
  });

  it("formats verbose Canvas course names into clean 2-line sidebar labels", () => {
    expect(
      formatSidebarCourseLabel(
        "COMP2011 L1",
        "COMP2011 L1 - Programming with C++ (Fall 2026)"
      )
    ).toEqual({
      primary: "COMP 2011",
      secondary: "Programming with C++",
    });

    expect(
      formatSidebarCourseLabel("COMP3111/H (L1)", "COMP3111/H (L1) - Software Engineering")
    ).toEqual({ primary: "COMP 3111", secondary: "(L1) - Software Engineering" });
    expect(formatSidebarCourseLabel("MGMT1130 L2", "MGMT1130 L2")).toEqual({
      primary: "MGMT 1130",
      secondary: null,
    });

    // Custom nickname preserves nickname on line 1 and code on line 2
    expect(
      formatSidebarCourseLabel("FINA2303 L1", "Corporate Finance")
    ).toEqual({
      primary: "Corporate Finance",
      secondary: "FINA 2303",
    });
  });
});
