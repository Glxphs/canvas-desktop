import { describe, expect, it } from "vitest";
import {
  formatPrivateCourseName,
  formatPrivateGrade,
  formatPrivateUserName,
  getCourseAlias,
} from "@/lib/privacy";

describe("privacy helpers", () => {
  it("gates all masks behind the master enabled switch", () => {
    const off = { enabled: false, hideName: true, blurGrades: true, blurCourses: true };
    expect(formatPrivateUserName(off, "Alice Example")).toBe("Alice Example");
    expect(formatPrivateGrade(off, "89.0%")).toBe("89.0%");
    expect(formatPrivateCourseName(off, "COMP 2211", 101, [101, 102])).toBe("COMP 2211");
  });

  it("produces stable neutral aliases when enabled", () => {
    const on = { enabled: true, hideName: true, blurGrades: true, blurCourses: true };
    expect(formatPrivateUserName(on, "Alice Example")).toBe("Private");
    expect(formatPrivateGrade(on, "89.0%")).toBe("Hidden");
    expect(formatPrivateCourseName(on, "COMP 2211", 101, [101, 102])).toBe("Course 1");
    expect(formatPrivateCourseName(on, "COMP 2611", 102, [101, 102])).toBe("Course 2");
    expect(getCourseAlias(101, [101, 102])).toBe("Course 1");
  });
});
