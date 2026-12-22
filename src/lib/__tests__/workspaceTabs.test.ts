import { describe, expect, it } from "vitest";
import {
  closeOtherWorkspaceTabs,
  closeRightWorkspaceTabs,
  closeWorkspaceTab,
  createWorkspaceTab,
  duplicateWorkspaceTab,
  getWorkspaceTabTitle,
  reorderWorkspaceTabs,
  resolveWorkspaceTabMeta,
  updateWorkspaceTabPath,
  type WorkspaceTabContext,
} from "../workspaceTabs";

const sampleContext: WorkspaceTabContext = {
  courses: [
    {
      id: 42,
      name: "COMP 3511: Operating Systems",
      course_code: "COMP 3511",
    } as WorkspaceTabContext["courses"] extends (infer T)[] | undefined ? T : never,
  ],
  customColors: { course_42: "#5e6ad2" },
  assignmentByKey: {
    "42:7": { id: 7, name: "PA1: Process Scheduler" } as NonNullable<
      WorkspaceTabContext["assignmentByKey"]
    >[string],
  },
  quizByKey: {
    "42:3": { id: 3, title: "Midterm Practice Quiz" } as NonNullable<
      WorkspaceTabContext["quizByKey"]
    >[string],
  },
  discussionByKey: {
    "42:9": { id: 9, title: "Lab 4 Clarification" } as NonNullable<
      WorkspaceTabContext["discussionByKey"]
    >[string],
  },
  pageByKey: {
    "42:memory-notes": {
      page_id: 1,
      url: "memory-notes",
      title: "Virtual Memory Notes",
    } as NonNullable<WorkspaceTabContext["pageByKey"]>[string],
  },
};

describe("workspace tabs", () => {
  it("creates route-labeled tabs and updates a tab path immutably", () => {
    const first = createWorkspaceTab("/calendar", "a");
    const second = createWorkspaceTab("/inbox", "b");
    expect(first.title).toBe("Calendar");
    expect(
      updateWorkspaceTabPath([first, second], "a", "/courses/42/grades", sampleContext),
    ).toEqual([
      { id: "a", path: "/courses/42/grades", title: "COMP 3511 · Grades" },
      second,
    ]);
    expect(first.path).toBe("/calendar");
  });

  it("keeps at least one tab when closing", () => {
    const first = createWorkspaceTab("/", "a");
    expect(closeWorkspaceTab([first], "a")).toEqual([first]);
    expect(
      closeWorkspaceTab([first, createWorkspaceTab("/inbox", "b")], "a").map(
        (tab) => tab.id,
      ),
    ).toEqual(["b"]);
  });

  it("resolves detailed course, assignment, quiz, discussion, page, and website labels", () => {
    expect(getWorkspaceTabTitle("/courses/42", sampleContext)).toBe("COMP 3511 · Home");
    expect(getWorkspaceTabTitle("/courses/42/assignments/7", sampleContext)).toBe(
      "COMP 3511 · PA1: Process Scheduler",
    );
    expect(getWorkspaceTabTitle("/courses/42/quizzes/3", sampleContext)).toBe(
      "COMP 3511 · Midterm Practice Quiz",
    );
    expect(getWorkspaceTabTitle("/courses/42/discussions/9", sampleContext)).toBe(
      "COMP 3511 · Lab 4 Clarification",
    );
    expect(getWorkspaceTabTitle("/courses/42/pages/memory-notes", sampleContext)).toBe(
      "COMP 3511 · Virtual Memory Notes",
    );
    expect(getWorkspaceTabTitle("/courses/42/website/files", sampleContext)).toBe(
      "COMP 3511 · Website Files",
    );
  });

  it("falls back cleanly when detail entities are not cached yet", () => {
    expect(getWorkspaceTabTitle("/courses/42/assignments/7")).toBe(
      "Course 42 · Assignment #7",
    );
    expect(getWorkspaceTabTitle("/courses/42/quizzes/3")).toBe("Course 42 · Quiz #3");
    expect(getWorkspaceTabTitle("/courses/42/pages/virtual-memory")).toBe(
      "Course 42 · Virtual Memory",
    );
  });

  it("masks course names in tab titles and tooltips when privacy mode blurs courses", () => {
    const meta = resolveWorkspaceTabMeta("/courses/42/grades", {
      ...sampleContext,
      privacy: {
        enabled: true,
        hideName: false,
        blurGrades: false,
        blurCourses: true,
      },
      orderedCourseIds: [42],
    });
    expect(meta.title).toBe("Course 1 · Grades");
    expect(meta.tooltip).not.toContain("COMP 3511");
    expect(meta.tooltip).not.toContain("Operating Systems");
  });

  it("supports duplicate, reorder, close others, and close tabs to the right", () => {
    const a = createWorkspaceTab("/", "a");
    const b = createWorkspaceTab("/inbox", "b");
    const c = createWorkspaceTab("/calendar", "c");

    const dup = duplicateWorkspaceTab([a, b], "a", "a2");
    expect(dup.created?.path).toBe("/");
    expect(dup.tabs.map((t) => t.id)).toEqual(["a", "a2", "b"]);

    expect(reorderWorkspaceTabs([a, b, c], "c", "a").map((t) => t.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(closeOtherWorkspaceTabs([a, b, c], "b").map((t) => t.id)).toEqual(["b"]);
    expect(closeRightWorkspaceTabs([a, b, c], "a").map((t) => t.id)).toEqual(["a"]);
  });

  it("shows the raw website file name in the tab label and tooltip when previewing a file", () => {
    const courseFileMeta = resolveWorkspaceTabMeta("/courses/42/website/files", {
      ...sampleContext,
      activeFile: {
        display_name: "Slides",
        filename: "week09_virtual_memory.pdf",
        url: "https://course.cse.ust.hk/comp3511/lectures/week09_virtual_memory.pdf",
        is_external: true,
      },
    });
    expect(courseFileMeta.title).toBe("COMP 3511 · week09_virtual_memory.pdf");
    expect(courseFileMeta.detail).toBe("week09_virtual_memory.pdf");
    expect(courseFileMeta.tooltip).toContain("week09_virtual_memory.pdf (Slides)");

    const dashFileMeta = resolveWorkspaceTabMeta("/", {
      ...sampleContext,
      activeFile: {
        display_name: "PDF",
        filename: "",
        url: "https://course.cse.ust.hk/comp3511/notes/lec04%20threads.pdf",
        is_external: true,
      },
    });
    expect(dashFileMeta.title).toBe("lec04 threads.pdf");
  });
});
