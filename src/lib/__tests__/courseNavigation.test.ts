import { beforeEach, describe, expect, it } from "vitest";
import {
  buildCourseNavigationModel,
  clampSidebarWidth,
  loadSidebarWidth,
  saveSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_WIDTH_KEY,
} from "@/lib/courseNavigation";
import { buildCourseTabs } from "@/test/fixtures/syntheticData";

describe("courseNavigation model and sidebar width", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("projects up to 4 shortcuts excluding home and hidden tabs", () => {
    const tabs = buildCourseTabs(101);
    const model = buildCourseNavigationModel({
      courseId: 101,
      tabs,
      activeSubPath: "/assignments",
    });

    expect(model.allInternal.some((t) => t.id === "outcomes")).toBe(false);
    expect(model.allInternal.some((t) => t.id === "collaborations")).toBe(false);
    expect(model.shortcuts.map((s) => s.id)).toEqual([
      "modules",
      "assignments",
      "grades",
      "announcements",
    ]);
    expect(model.externalTools.map((t) => t.label)).toEqual(["Piazza Q&A"]);
  });

  it("swaps the 4th shortcut slot when deep-linked to a section outside the first 4", () => {
    const tabs = buildCourseTabs(101);
    const model = buildCourseNavigationModel({
      courseId: 101,
      tabs,
      activeSubPath: "/syllabus",
    });

    expect(model.shortcuts).toHaveLength(4);
    expect(model.shortcuts[3].id).toBe("syllabus");
  });

  it("clamps and persists sidebar width safely", () => {
    expect(clampSidebarWidth(120)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(999)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth("invalid")).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(285.4)).toBe(285);

    window.localStorage.setItem(SIDEBAR_WIDTH_KEY, "bad");
    expect(loadSidebarWidth()).toBe(SIDEBAR_DEFAULT_WIDTH);

    saveSidebarWidth(310);
    expect(loadSidebarWidth()).toBe(310);
  });
});
