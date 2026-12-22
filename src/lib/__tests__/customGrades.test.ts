import { beforeEach, describe, expect, it } from "vitest";
import {
  calculateCustomCourseGrades,
  calculateMaxReachableScore,
  calculateRequiredRemainingScore,
  clearCustomGradePlan,
  loadCustomGradePlan,
  saveCustomGradePlan,
  seedPlanFromCanvas,
  type CustomGradePlan,
} from "../customGrades";
import type { CanvasAssignment, CanvasAssignmentGroup } from "@/types/canvas";

const makeAssignment = (
  id: number,
  groupId: number,
  possible: number,
  score: number | null,
  extra: Partial<CanvasAssignment> = {}
): CanvasAssignment => ({
  id,
  name: `Assignment ${id}`,
  assignment_group_id: groupId,
  course_id: 2011,
  html_url: `https://canvas.test/courses/2011/assignments/${id}`,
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

describe("calculateCustomCourseGrades", () => {
  it("calculates weighted overall across user-defined groups summing to 100%", () => {
    const canvasAssignments = [
      makeAssignment(1, 10, 100, 90),
      makeAssignment(2, 20, 100, 80),
    ];
    const plan: CustomGradePlan = {
      groups: [
        { id: "g1", name: "Labs", weight: 40, dropLowest: 0 },
        { id: "g2", name: "Exams", weight: 60, dropLowest: 0 },
      ],
      items: [
        {
          id: "i1",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 1,
          name: "Assignment 1",
          score: null,
          pointsPossible: 100,
          included: true,
        },
        {
          id: "i2",
          groupId: "g2",
          source: "canvas",
          canvasAssignmentId: 2,
          name: "Assignment 2",
          score: null,
          pointsPossible: 100,
          included: true,
        },
      ],
      updatedAt: "2026-12-19T00:00:00Z",
    };

    const res = calculateCustomCourseGrades(plan, canvasAssignments);
    // 0.4 * 90 + 0.6 * 80 = 36 + 48 = 84%
    expect(res.percentage).toBeCloseTo(84, 2);
    expect(res.rawWeightedTotal).toBeCloseTo(84, 2);
    expect(res.totalConfiguredWeight).toBe(100);
    expect(res.activeWeightSum).toBe(100);
    expect(res.letterGrade).toBe("B");
    expect(res.hasOverrides).toBe(false);
  });

  it("mixes Canvas-tracked assignments and untracked manual scores in the same plan", () => {
    const canvasAssignments = [makeAssignment(1, 10, 50, 40)]; // 80%
    const plan: CustomGradePlan = {
      groups: [
        { id: "g1", name: "Coursework", weight: 50, dropLowest: 0 },
        { id: "g2", name: "Participation (Off-Canvas)", weight: 50, dropLowest: 0 },
      ],
      items: [
        {
          id: "i1",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 1,
          name: "Assignment 1",
          score: null,
          pointsPossible: 50,
          included: true,
        },
        {
          id: "i2",
          groupId: "g1",
          source: "manual",
          name: "Bonus Worksheet",
          score: 50,
          pointsPossible: 50,
          included: true,
        },
        {
          id: "i3",
          groupId: "g2",
          source: "manual",
          name: "Attendance",
          score: 10,
          pointsPossible: 10,
          included: true,
        },
      ],
      updatedAt: "2026-12-19T00:00:00Z",
    };

    const res = calculateCustomCourseGrades(plan, canvasAssignments);
    // g1: (40 + 50) / (50 + 50) = 90%; g2: 10 / 10 = 100% -> 0.5*90 + 0.5*100 = 95%
    expect(res.groups[0].percentage).toBeCloseTo(90, 2);
    expect(res.groups[1].percentage).toBeCloseTo(100, 2);
    expect(res.percentage).toBeCloseTo(95, 2);
    expect(res.letterGrade).toBe("A");
  });

  it("normalizes overall when total active weight is under 100% and tracks rawWeightedTotal", () => {
    const plan: CustomGradePlan = {
      groups: [
        { id: "g1", name: "Homework", weight: 40, dropLowest: 0 },
        { id: "g2", name: "Final Exam", weight: 40, dropLowest: 0 },
      ],
      items: [
        {
          id: "i1",
          groupId: "g1",
          source: "manual",
          name: "HW 1",
          score: 80,
          pointsPossible: 100,
          included: true,
        },
        {
          id: "i2",
          groupId: "g2",
          source: "manual",
          name: "Final",
          score: null, // ungraded yet
          pointsPossible: 100,
          included: true,
        },
      ],
      updatedAt: "2026-12-19T00:00:00Z",
    };

    const res = calculateCustomCourseGrades(plan, []);
    expect(res.totalConfiguredWeight).toBe(80);
    expect(res.activeWeightSum).toBe(40);
    expect(res.rawWeightedTotal).toBeCloseTo(32, 2);
    expect(res.percentage).toBeCloseTo(80, 2);
  });

  it("supports What-If score overrides on Canvas items, exclusions, and dropLowest rules", () => {
    const canvasAssignments = [
      makeAssignment(1, 10, 10, 4), // live 40%, overridden to 90%
      makeAssignment(2, 10, 10, 5), // 50% -> lowest, dropped!
      makeAssignment(3, 10, 10, 10), // 100%
      makeAssignment(4, 10, 10, 0), // excluded
    ];
    const plan: CustomGradePlan = {
      groups: [{ id: "g1", name: "Quizzes", weight: 100, dropLowest: 1 }],
      items: [
        {
          id: "i1",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 1,
          name: "Q1",
          score: 9,
          pointsPossible: 10,
          included: true,
        },
        {
          id: "i2",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 2,
          name: "Q2",
          score: null,
          pointsPossible: 10,
          included: true,
        },
        {
          id: "i3",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 3,
          name: "Q3",
          score: null,
          pointsPossible: 10,
          included: true,
        },
        {
          id: "i4",
          groupId: "g1",
          source: "canvas",
          canvasAssignmentId: 4,
          name: "Q4",
          score: null,
          pointsPossible: 10,
          included: false,
        },
      ],
      updatedAt: "2026-12-19T00:00:00Z",
    };

    const res = calculateCustomCourseGrades(plan, canvasAssignments);
    expect(res.hasOverrides).toBe(true);
    expect(res.groups[0].droppedItemIds).toEqual(["i2"]);
    // Kept: 9 + 10 = 19 / 20 = 95%
    expect(res.percentage).toBeCloseTo(95, 2);
  });

  it("seeds a plan from Canvas assignment groups and omits omit_from_final_grade items", () => {
    const groups: CanvasAssignmentGroup[] = [
      { id: 1, name: "Homework", position: 1, group_weight: 30, rules: { drop_lowest: 1 } },
      { id: 2, name: "Exams", position: 2, group_weight: 70 },
    ];
    const assignments = [
      makeAssignment(101, 1, 20, 18),
      makeAssignment(102, 1, 20, 10, { omit_from_final_grade: true }),
      makeAssignment(103, 2, 100, 88),
    ];

    const plan = seedPlanFromCanvas(groups, assignments);
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups[0]).toMatchObject({ name: "Homework", weight: 30, dropLowest: 1 });
    expect(plan.items).toHaveLength(2);
    expect(plan.items.map((i) => i.canvasAssignmentId)).toEqual([101, 103]);
  });

  it("calculates required remaining score to hit a goal when weights sum under 100%", () => {
    // Earned 60 weighted points out of 70% active weight -> 30% remaining
    const achievable = calculateRequiredRemainingScore(60, 70, 85);
    expect(achievable?.remainingWeight).toBe(30);
    expect(achievable?.requiredPercentage).toBeCloseTo(83.33, 2);
    expect(achievable?.status).toBe("achievable");

    const alreadyReached = calculateRequiredRemainingScore(60, 70, 55);
    expect(alreadyReached?.requiredPercentage).toBe(0);
    expect(alreadyReached?.status).toBe("reached");

    const impossible = calculateRequiredRemainingScore(50, 70, 90);
    expect(impossible?.requiredPercentage).toBeCloseTo(133.33, 2);
    expect(impossible?.status).toBe("exceeds_100");

    expect(calculateRequiredRemainingScore(85, 100, 90)).toBeNull();
    expect(calculateRequiredRemainingScore(60, 70, null)).toBeNull();

    const maxReach = calculateMaxReachableScore(73.3, 80);
    expect(maxReach?.remainingWeight).toBe(20);
    expect(maxReach?.maxReachable).toBeCloseTo(93.3, 2);
    expect(calculateMaxReachableScore(85, 100)).toBeNull();
  });
});

describe("custom grade persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("isolates saved plans by accountId and courseId and clears cleanly", () => {
    const planA: CustomGradePlan = {
      groups: [{ id: "g1", name: "Labs", weight: 100, dropLowest: 0 }],
      items: [],
      updatedAt: "2026-12-19T00:00:00Z",
    };
    const planB: CustomGradePlan = {
      groups: [{ id: "g2", name: "Essays", weight: 100, dropLowest: 0 }],
      items: [],
      updatedAt: "2026-12-19T00:00:00Z",
    };

    saveCustomGradePlan("acc-1", 100, planA);
    saveCustomGradePlan("acc-2", 100, planB);

    expect(loadCustomGradePlan("acc-1", 100)?.groups[0].name).toBe("Labs");
    expect(loadCustomGradePlan("acc-2", 100)?.groups[0].name).toBe("Essays");
    expect(loadCustomGradePlan("acc-1", 200)).toBeNull();

    clearCustomGradePlan("acc-1", 100);
    expect(loadCustomGradePlan("acc-1", 100)).toBeNull();
    expect(loadCustomGradePlan("acc-2", 100)?.groups[0].name).toBe("Essays");
  });

  it("returns null gracefully on corrupted JSON", () => {
    window.localStorage.setItem("canvas-desktop-custom-grades:acc-1:99", "{bad json");
    expect(loadCustomGradePlan("acc-1", 99)).toBeNull();
  });
});
