import type { CanvasAssignment, CanvasAssignmentGroup } from "@/types/canvas";
import {
  applyDropRules,
  scoreToLetter,
  type GradedEntry,
} from "./whatIfGrades";

export interface CustomGradeGroup {
  id: string;
  name: string;
  weight: number;
  dropLowest: number;
}

export interface CustomGradeItem {
  id: string;
  groupId: string;
  source: "canvas" | "manual";
  canvasAssignmentId?: number;
  name: string;
  /** For manual items: actual score (null = ungraded). For canvas items: optional What-If override (null = use live Canvas score). */
  score: number | null;
  pointsPossible: number;
  included: boolean;
}

export interface CustomGradePlan {
  groups: CustomGradeGroup[];
  items: CustomGradeItem[];
  goalScore?: number | null;
  updatedAt: string;
}

export interface RemainingGoalResult {
  remainingWeight: number;
  requiredPercentage: number;
  status: "reached" | "achievable" | "exceeds_100";
}

export function calculateMaxReachableScore(
  rawWeightedTotal: number,
  activeWeightSum: number
): { remainingWeight: number; maxReachable: number } | null {
  const remainingWeight = 100 - activeWeightSum;
  if (remainingWeight <= 0) return null;
  return {
    remainingWeight,
    maxReachable: rawWeightedTotal + remainingWeight,
  };
}

export function calculateRequiredRemainingScore(
  rawWeightedTotal: number,
  activeWeightSum: number,
  goalScore: number | null | undefined
): RemainingGoalResult | null {
  if (goalScore === null || goalScore === undefined || !Number.isFinite(goalScore)) {
    return null;
  }
  const remainingWeight = 100 - activeWeightSum;
  if (remainingWeight <= 0) return null;
  const requiredPercentage = ((goalScore - rawWeightedTotal) / remainingWeight) * 100;
  const status: RemainingGoalResult["status"] =
    requiredPercentage <= 0
      ? "reached"
      : requiredPercentage > 100
        ? "exceeds_100"
        : "achievable";
  return {
    remainingWeight,
    requiredPercentage: Math.max(0, requiredPercentage),
    status,
  };
}

export interface CustomGroupSummary {
  groupId: string;
  name: string;
  weight: number;
  dropLowest: number;
  earned: number;
  possible: number;
  percentage: number | null;
  weightedContribution: number | null;
  droppedItemIds: string[];
  includedCount: number;
}

export interface CustomCourseGradeSummary {
  groups: CustomGroupSummary[];
  totalEarned: number;
  totalPossible: number;
  /** Normalized overall percentage across groups with scored items (matches Canvas convention). */
  percentage: number | null;
  /** Raw weighted points earned out of 100 (sum of groupPct% * groupWeight / 100). */
  rawWeightedTotal: number;
  totalConfiguredWeight: number;
  activeWeightSum: number;
  letterGrade: string;
  hasOverrides: boolean;
}

export function createId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function customGradesStorageKey(
  accountId: string | undefined | null,
  courseId: number
): string {
  return `canvas-desktop-custom-grades:${accountId || "default"}:${courseId}`;
}

export function loadCustomGradePlan(
  accountId: string | undefined | null,
  courseId: number
): CustomGradePlan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(
      customGradesStorageKey(accountId, courseId)
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomGradePlan>;
    if (!Array.isArray(parsed.groups) || !Array.isArray(parsed.items)) {
      return null;
    }
    return {
      groups: parsed.groups.map((g) => ({
        id: String(g.id),
        name: String(g.name ?? "Untitled Group"),
        weight: Number.isFinite(Number(g.weight)) ? Math.max(0, Number(g.weight)) : 0,
        dropLowest: Number.isFinite(Number(g.dropLowest))
          ? Math.max(0, Math.floor(Number(g.dropLowest)))
          : 0,
      })),
      items: parsed.items.map((it) => ({
        id: String(it.id),
        groupId: String(it.groupId),
        source: it.source === "canvas" ? "canvas" : "manual",
        canvasAssignmentId:
          it.source === "canvas" && Number.isFinite(Number(it.canvasAssignmentId))
            ? Number(it.canvasAssignmentId)
            : undefined,
        name: String(it.name ?? "Untitled"),
        score:
          it.score === null || it.score === undefined || Number.isNaN(Number(it.score))
            ? null
            : Number(it.score),
        pointsPossible: Number.isFinite(Number(it.pointsPossible))
          ? Math.max(0, Number(it.pointsPossible))
          : 0,
        included: it.included !== false,
      })),
      goalScore:
        parsed.goalScore === null ||
        parsed.goalScore === undefined ||
        Number.isNaN(Number(parsed.goalScore))
          ? null
          : Number(parsed.goalScore),
      updatedAt:
        typeof parsed.updatedAt === "string"
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveCustomGradePlan(
  accountId: string | undefined | null,
  courseId: number,
  plan: CustomGradePlan
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      customGradesStorageKey(accountId, courseId),
      JSON.stringify({
        ...plan,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCustomGradePlan(
  accountId: string | undefined | null,
  courseId: number
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(customGradesStorageKey(accountId, courseId));
  } catch {
    // Ignore storage errors
  }
}

export function createBlankPlan(): CustomGradePlan {
  return {
    groups: [
      {
        id: createId("grp"),
        name: "Assignments",
        weight: 100,
        dropLowest: 0,
      },
    ],
    items: [],
    updatedAt: new Date().toISOString(),
  };
}

export function seedPlanFromCanvas(
  canvasGroups: CanvasAssignmentGroup[],
  canvasAssignments: CanvasAssignment[]
): CustomGradePlan {
  const groupIdMap = new Map<number, string>();
  const groups: CustomGradeGroup[] = canvasGroups.map((g) => {
    const id = `canvas-grp-${g.id}`;
    groupIdMap.set(g.id, id);
    return {
      id,
      name: g.name,
      weight: Math.max(0, g.group_weight ?? 0),
      dropLowest: Math.max(0, g.rules?.drop_lowest ?? 0),
    };
  });

  if (groups.length === 0) {
    groups.push({
      id: createId("grp"),
      name: "Assignments",
      weight: 100,
      dropLowest: 0,
    });
  }

  const fallbackGroupId = groups[0].id;
  const items: CustomGradeItem[] = [];

  for (const a of canvasAssignments) {
    if (a.omit_from_final_grade) continue;
    const mappedGroupId = groupIdMap.get(a.assignment_group_id) ?? fallbackGroupId;
    items.push({
      id: `canvas-asg-${a.id}`,
      groupId: mappedGroupId,
      source: "canvas",
      canvasAssignmentId: a.id,
      name: a.name,
      score: null,
      pointsPossible: a.points_possible ?? 0,
      included: !a.submission?.excused,
    });
  }

  return {
    groups,
    items,
    updatedAt: new Date().toISOString(),
  };
}

export function resolveItemScoreAndPossible(
  item: CustomGradeItem,
  canvasMap: Map<number, CanvasAssignment>
): {
  score: number | null;
  possible: number;
  hasOverride: boolean;
  liveScore: number | null;
  canvasAssignment?: CanvasAssignment;
} {
  if (item.source === "canvas" && item.canvasAssignmentId !== undefined) {
    const ca = canvasMap.get(item.canvasAssignmentId);
    const liveScore =
      ca?.submission?.score !== null && ca?.submission?.score !== undefined
        ? ca.submission.score
        : null;
    const possible = ca?.points_possible ?? item.pointsPossible;
    const hasOverride = item.score !== null;
    return {
      score: hasOverride ? item.score : liveScore,
      possible,
      hasOverride,
      liveScore,
      canvasAssignment: ca,
    };
  }
  return {
    score: item.score,
    possible: item.pointsPossible,
    hasOverride: false,
    liveScore: null,
  };
}

export function calculateCustomCourseGrades(
  plan: CustomGradePlan,
  canvasAssignments: CanvasAssignment[]
): CustomCourseGradeSummary {
  const canvasMap = new Map<number, CanvasAssignment>(
    canvasAssignments.map((a) => [a.id, a])
  );

  const itemsByGroup = new Map<string, CustomGradeItem[]>();
  for (const item of plan.items) {
    const list = itemsByGroup.get(item.groupId) ?? [];
    list.push(item);
    itemsByGroup.set(item.groupId, list);
  }

  const groupSummaries: CustomGroupSummary[] = [];
  let totalEarned = 0;
  let totalPossible = 0;
  let totalConfiguredWeight = 0;
  let activeWeightSum = 0;
  let rawWeightedTotal = 0;
  let hasOverrides = false;

  for (const g of plan.groups) {
    const weight = Math.max(0, Number.isFinite(g.weight) ? g.weight : 0);
    const dropLowest = Math.max(0, Math.floor(g.dropLowest || 0));
    totalConfiguredWeight += weight;

    const groupItems = itemsByGroup.get(g.id) ?? [];
    const indexToItemId = new Map<number, string>();
    const entries: GradedEntry[] = [];

    groupItems.forEach((item, idx) => {
      if (!item.included) return;
      const resolved = resolveItemScoreAndPossible(item, canvasMap);
      if (resolved.hasOverride) hasOverrides = true;
      if (resolved.possible <= 0) return;
      if (resolved.score === null || resolved.score === undefined) return;

      indexToItemId.set(idx, item.id);
      entries.push({
        id: idx,
        score: resolved.score,
        possible: resolved.possible,
        ratio: resolved.score / resolved.possible,
        neverDrop: false,
      });
    });

    const { kept, droppedIds } = applyDropRules(entries, dropLowest, 0);
    const droppedItemIds = droppedIds
      .map((idx) => indexToItemId.get(idx))
      .filter((id): id is string => Boolean(id));

    const earned = kept.reduce((sum, e) => sum + e.score, 0);
    const possible = kept.reduce((sum, e) => sum + e.possible, 0);
    const pct = possible > 0 ? (earned / possible) * 100 : null;
    const weightedContribution =
      pct !== null && weight > 0 ? (pct / 100) * weight : null;

    groupSummaries.push({
      groupId: g.id,
      name: g.name,
      weight,
      dropLowest,
      earned,
      possible,
      percentage: pct,
      weightedContribution,
      droppedItemIds,
      includedCount: kept.length,
    });

    totalEarned += earned;
    totalPossible += possible;

    if (weightedContribution !== null) {
      rawWeightedTotal += weightedContribution;
      activeWeightSum += weight;
    }
  }

  let percentage: number | null;
  if (activeWeightSum > 0) {
    percentage = (rawWeightedTotal / activeWeightSum) * 100;
  } else if (totalConfiguredWeight === 0 && totalPossible > 0) {
    percentage = (totalEarned / totalPossible) * 100;
  } else {
    percentage = null;
  }

  return {
    groups: groupSummaries,
    totalEarned,
    totalPossible,
    percentage,
    rawWeightedTotal,
    totalConfiguredWeight,
    activeWeightSum,
    letterGrade: scoreToLetter(percentage),
    hasOverrides,
  };
}
