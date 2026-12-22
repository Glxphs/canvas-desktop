import { beforeEach, describe, expect, it } from "vitest";
import {
  clearCourseSectionPath,
  cloneTabScroll,
  deleteTabScroll,
  getPdfViewState,
  getRememberedSectionPath,
  getRememberedSelectedItem,
  getTabScroll,
  parseCourseSectionRoute,
  rememberCourseSectionPath,
  rememberSelectedItem,
  resetWorkspaceMemoryForTests,
  resolveCourseSectionTarget,
  savePdfViewState,
  saveTabScroll,
} from "../workspaceMemory";

describe("workspaceMemory", () => {
  beforeEach(() => {
    resetWorkspaceMemoryForTests();
  });

  it("parses course section routes with and without detail params", () => {
    expect(parseCourseSectionRoute("/courses/3511/pages/lecture-1")).toEqual({
      courseId: 3511,
      section: "pages",
      hasDetail: true,
    });
    expect(parseCourseSectionRoute("/courses/3511/assignments")).toEqual({
      courseId: 3511,
      section: "assignments",
      hasDetail: false,
    });
    expect(parseCourseSectionRoute("/deadlines")).toBeNull();
  });

  it("remembers opened page and assignment across section switches", () => {
    rememberCourseSectionPath("/courses/3511/pages/comp3511-l3-2026-11-12");
    rememberCourseSectionPath("/courses/3511/assignments/9876");

    // Switching from Assignments back to Pages restores the opened page
    expect(
      resolveCourseSectionTarget(
        3511,
        "pages",
        "/courses/3511/pages",
        "/courses/3511/assignments/9876"
      )
    ).toBe("/courses/3511/pages/comp3511-l3-2026-11-12");

    // Switching from Pages to Assignments restores the opened assignment
    expect(
      resolveCourseSectionTarget(
        3511,
        "assignments",
        "/courses/3511/assignments",
        "/courses/3511/pages/comp3511-l3-2026-11-12"
      )
    ).toBe("/courses/3511/assignments/9876");

    // Clicking Assignments while already on Assignment detail returns to Assignments list
    expect(
      resolveCourseSectionTarget(
        3511,
        "assignments",
        "/courses/3511/assignments",
        "/courses/3511/assignments/9876"
      )
    ).toBe("/courses/3511/assignments");

    // Clicking Pages while already on a page keeps the opened page
    expect(
      resolveCourseSectionTarget(
        3511,
        "pages",
        "/courses/3511/pages",
        "/courses/3511/pages/comp3511-l3-2026-11-12"
      )
    ).toBe("/courses/3511/pages/comp3511-l3-2026-11-12");

    clearCourseSectionPath(3511, "assignments");
    expect(getRememberedSectionPath(3511, "assignments")).toBeNull();
  });

  it("stores, clones, and deletes per-tab scroll snapshots and PDF view state", () => {
    saveTabScroll("tab-1", "/courses/3511/pages/l1", {
      "key:pages-list": { top: 420, left: 0 },
      "key:pages-reader": { top: 180, left: 0 },
    });
    expect(getTabScroll("tab-1", "/courses/3511/pages/l1")).toEqual({
      "key:pages-list": { top: 420, left: 0 },
      "key:pages-reader": { top: 180, left: 0 },
    });

    cloneTabScroll("tab-1", "tab-2", "/courses/3511/pages/l1");
    expect(getTabScroll("tab-2", "/courses/3511/pages/l1")?.["key:pages-list"]?.top).toBe(420);

    deleteTabScroll("tab-1");
    expect(getTabScroll("tab-2", "/courses/3511/pages/l1")?.["key:pages-list"]?.top).toBe(420);

    rememberSelectedItem("announcements", 3511, "444");
    expect(getRememberedSelectedItem("announcements", 3511)).toBe("444");

    savePdfViewState("file:10", { page: 54, zoom: 1.25 });
    expect(getPdfViewState("file:10")).toEqual({ page: 54, zoom: 1.25 });
  });
});
