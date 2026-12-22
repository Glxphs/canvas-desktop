import type { CanvasAssignment, CanvasAssignmentGroup } from "@/types/canvas";

export type WhatIfGradeMap = Record<number, number | null>;

export interface GroupGradeSummary {
  groupId: number;
  name: string;
  weight: number;
  earned: number;
  possible: number;
  percentage: number | null;
  droppedIds: number[];
  includedCount: number;
}

export interface CourseGradeSummary {
  groups: GroupGradeSummary[];
  totalEarned: number;
  totalPossible: number;
  percentage: number | null;
  weighted: boolean;
  letterGrade: string;
  isWhatIf: boolean;
}

export function scoreToLetter(pct: number | null): string {
  if (pct === null || Number.isNaN(pct)) return "—";
  if (pct >= 93) return "A";
  if (pct >= 90) return "A-";
  if (pct >= 87) return "B+";
  if (pct >= 83) return "B";
  if (pct >= 80) return "B-";
  if (pct >= 77) return "C+";
  if (pct >= 73) return "C";
  if (pct >= 70) return "C-";
  if (pct >= 67) return "D+";
  if (pct >= 63) return "D";
  if (pct >= 60) return "D-";
  return "F";
}

export interface GradedEntry {
  id: number;
  score: number;
  possible: number;
  ratio: number;
  neverDrop: boolean;
}

export function applyDropRules(
  entries: GradedEntry[],
  dropLowest: number,
  dropHighest: number
): { kept: GradedEntry[]; droppedIds: number[] } {
  const dropped = new Set<number>();

  const droppable = entries
    .filter((e) => !e.neverDrop)
    .sort((a, b) => a.ratio - b.ratio || a.score - b.score);

  if (dropLowest > 0) {
    let remaining = dropLowest;
    for (const e of droppable) {
      if (remaining <= 0 || entries.length - dropped.size <= 1) break;
      dropped.add(e.id);
      remaining--;
    }
  }

  if (dropHighest > 0) {
    let remaining = dropHighest;
    for (let i = droppable.length - 1; i >= 0; i--) {
      const e = droppable[i];
      if (remaining <= 0 || entries.length - dropped.size <= 1) break;
      if (!dropped.has(e.id)) {
        dropped.add(e.id);
        remaining--;
      }
    }
  }

  return {
    kept: entries.filter((e) => !dropped.has(e.id)),
    droppedIds: Array.from(dropped),
  };
}

export function calculateCourseGrades(
  groups: CanvasAssignmentGroup[],
  assignments: CanvasAssignment[],
  weighted: boolean,
  whatIfScores: WhatIfGradeMap = {}
): CourseGradeSummary {
  const byGroup = new Map<number, CanvasAssignment[]>();
  for (const a of assignments) {
    const list = byGroup.get(a.assignment_group_id) ?? [];
    list.push(a);
    byGroup.set(a.assignment_group_id, list);
  }

  const groupSummaries: GroupGradeSummary[] = [];
  let totalEarned = 0;
  let totalPossible = 0;
  let weightSum = 0;
  let weightedAccum = 0;
  const isWhatIf = Object.keys(whatIfScores).length > 0;

  for (const g of groups) {
    const groupAssignments = byGroup.get(g.id) ?? g.assignments ?? [];
    const neverDropSet = new Set(g.rules?.never_drop ?? []);
    const entries: GradedEntry[] = [];

    for (const a of groupAssignments) {
      if (a.omit_from_final_grade) continue;
      if (a.submission?.excused && !(a.id in whatIfScores)) continue;
      const possible = a.points_possible ?? 0;
      if (possible <= 0) continue;

      const hasOverride = a.id in whatIfScores;
      const score = hasOverride ? whatIfScores[a.id] : a.submission?.score;
      if (score === null || score === undefined) continue;

      entries.push({
        id: a.id,
        score,
        possible,
        ratio: score / possible,
        neverDrop: neverDropSet.has(a.id),
      });
    }

    const { kept, droppedIds } = applyDropRules(
      entries,
      g.rules?.drop_lowest ?? 0,
      g.rules?.drop_highest ?? 0
    );

    const earned = kept.reduce((s, e) => s + e.score, 0);
    const possible = kept.reduce((s, e) => s + e.possible, 0);
    const pct = possible > 0 ? (earned / possible) * 100 : null;

    groupSummaries.push({
      groupId: g.id,
      name: g.name,
      weight: g.group_weight ?? 0,
      earned,
      possible,
      percentage: pct,
      droppedIds,
      includedCount: kept.length,
    });

    totalEarned += earned;
    totalPossible += possible;

    if (weighted && pct !== null && (g.group_weight ?? 0) > 0) {
      weightedAccum += (pct / 100) * g.group_weight;
      weightSum += g.group_weight;
    }
  }

  let finalPct: number | null;
  if (weighted && weightSum > 0) {
    finalPct = (weightedAccum / weightSum) * 100;
  } else {
    finalPct = totalPossible > 0 ? (totalEarned / totalPossible) * 100 : null;
  }

  return {
    groups: groupSummaries,
    totalEarned,
    totalPossible,
    percentage: finalPct,
    weighted,
    letterGrade: scoreToLetter(finalPct),
    isWhatIf,
  };
}

export function validateUploadFile(
  fileName: string,
  allowedExtensions?: string[]
): string | null {
  if (!allowedExtensions || allowedExtensions.length === 0) return null;
  const dot = fileName.lastIndexOf(".");
  if (dot === -1) {
    return `File must have one of these extensions: ${allowedExtensions.join(", ")}`;
  }
  const ext = fileName.slice(dot + 1).toLowerCase();
  const normalized = allowedExtensions.map((e) => e.replace(/^\./, "").toLowerCase());
  if (!normalized.includes(ext)) {
    return `".${ext}" is not allowed. Accepted: ${normalized.join(", ")}`;
  }
  return null;
}

export function validateSubmissionUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Please enter a URL.";
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return "URL must start with http:// or https://";
    }
    return null;
  } catch {
    return "Please enter a valid URL (e.g., https://example.com).";
  }
}
