import { describe, expect, it } from "vitest";
import {
  calculateCourseGrades,
  validateSubmissionUrl,
  validateUploadFile,
} from "../whatIfGrades";
import type { CanvasAssignment, CanvasAssignmentGroup } from "@/types/canvas";

const makeAssignment = (
  id: number,
  groupId: number,
  possible: number,
  score: number | null,
  extra: Partial<CanvasAssignment> = {}
): CanvasAssignment => ({
  id,
  name: `A${id}`,
  assignment_group_id: groupId,
  course_id: 1,
  html_url: `https://canvas.test/courses/1/assignments/${id}`,
  submission_types: ["online_upload"],
  points_possible: possible,
  submission:
    score !== null
      ? {
          id: id * 10,
          assignment_id: id,
          user_id: 1,
          score,
          workflow_state: "graded",
        }
      : {
          id: id * 10,
          assignment_id: id,
          user_id: 1,
          score: null,
          workflow_state: "unsubmitted",
        },
  ...extra,
});

describe("calculateCourseGrades", () => {
  it("calculates unweighted total points", () => {
    const groups: CanvasAssignmentGroup[] = [
      { id: 1, name: "All", position: 1, group_weight: 0 },
    ];
    const assignments = [
      makeAssignment(1, 1, 100, 90),
      makeAssignment(2, 1, 50, 40),
    ];
    const res = calculateCourseGrades(groups, assignments, false);
    expect(res.totalEarned).toBe(130);
    expect(res.totalPossible).toBe(150);
    expect(res.percentage).toBeCloseTo(86.67, 1);
    expect(res.letterGrade).toBe("B");
  });

  it("calculates weighted groups with drop_lowest and never_drop rules", () => {
    const groups: CanvasAssignmentGroup[] = [
      {
        id: 1,
        name: "Homework",
        position: 1,
        group_weight: 40,
        rules: { drop_lowest: 1, never_drop: [1] },
      },
      { id: 2, name: "Exams", position: 2, group_weight: 60 },
    ];
    const assignments = [
      makeAssignment(1, 1, 10, 5), // never_drop even though lowest ratio (0.5)
      makeAssignment(2, 1, 10, 6), // dropped (0.6)
      makeAssignment(3, 1, 10, 10),
      makeAssignment(4, 2, 100, 90),
    ];
    const res = calculateCourseGrades(groups, assignments, true);
    expect(res.groups[0].droppedIds).toEqual([2]);
    // HW: 15/20 = 75%, Exam: 90/100 = 90% -> 0.4*75 + 0.6*90 = 30 + 54 = 84%
    expect(res.percentage).toBeCloseTo(84, 2);
    expect(res.letterGrade).toBe("B");
  });

  it("applies What-If score overrides and skips excused/omitted items", () => {
    const groups: CanvasAssignmentGroup[] = [
      { id: 1, name: "Labs", position: 1, group_weight: 100 },
    ];
    const assignments = [
      makeAssignment(1, 1, 100, 80),
      makeAssignment(2, 1, 100, null), // ungraded, overridden with What-If
      makeAssignment(3, 1, 100, 20, { omit_from_final_grade: true }),
      makeAssignment(4, 1, 100, 0, {
        submission: {
          id: 40,
          assignment_id: 4,
          user_id: 1,
          score: 0,
          excused: true,
          workflow_state: "graded",
        },
      }),
    ];
    const res = calculateCourseGrades(groups, assignments, false, { 2: 100 });
    expect(res.isWhatIf).toBe(true);
    expect(res.totalEarned).toBe(180);
    expect(res.totalPossible).toBe(200);
    expect(res.percentage).toBeCloseTo(90, 2);
  });
});

describe("submission validators", () => {
  it("validates allowed file extensions", () => {
    expect(validateUploadFile("report.pdf", ["pdf", "docx"])).toBeNull();
    expect(validateUploadFile("slides.PPTX", [".pptx"])).toBeNull();
    expect(validateUploadFile("malware.exe", ["pdf"])).toContain("not allowed");
    expect(validateUploadFile("noext", ["pdf"])).toContain("extensions");
  });

  it("validates submission URLs", () => {
    expect(validateSubmissionUrl("https://github.com/user/repo")).toBeNull();
    expect(validateSubmissionUrl("http://example.com")).toBeNull();
    expect(validateSubmissionUrl("ftp://bad.com")).toContain("http://");
    expect(validateSubmissionUrl("not a url")).toContain("valid URL");
  });
});
