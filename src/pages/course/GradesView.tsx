import React, { useEffect, useMemo, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BarChart2,
  Calculator,
  ChevronDown,
  ChevronRight,
  Download,
  ListPlus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import {
  calculateCustomCourseGrades,
  calculateMaxReachableScore,
  calculateRequiredRemainingScore,
  clearCustomGradePlan,
  createBlankPlan,
  createId,
  loadCustomGradePlan,
  resolveItemScoreAndPossible,
  saveCustomGradePlan,
  seedPlanFromCanvas,
  type CustomGradeGroup,
  type CustomGradeItem,
  type CustomGradePlan,
} from "@/lib/customGrades";
import { AppDialog, ConfirmDialog } from "@/components/common/AppDialog";
import { PrivateValue } from "@/components/common/PrivateValue";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import { useAppStore } from "@/store/useAppStore";
import {
  GradeRing,
  hasScoreStats,
  ScoreStatsPanel,
} from "@/components/common/GradeRing";
import { LabelPill } from "@/components/common/LinearGlyphs";
import type { CanvasAssignment, CanvasCourse } from "@/types/canvas";
import {
  EmptyState,
  ErrorBanner,
  GradesSkeleton,
} from "@/components/common/StateViews";

type GradesMode = "canvas" | "custom";
type PickerScope = "all" | "unassigned" | `group:${number}`;

const GOAL_PRESETS = [90, 85, 80, 70] as const;

export const GradesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const { course } = useOutletContext<{ course: CanvasCourse }>();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const privacy = useAppStore((s) => s.privacy);
  const blurGrades = privacy.enabled && privacy.blurGrades;

  const [mode, setMode] = useState<GradesMode>("canvas");
  const [gradeSearch, setGradeSearch] = useState("");
  const [gradeFilter, setGradeFilter] = useState<"all" | "missing" | "graded" | "ungraded">("all");
  const [groupFilter, setGroupFilter] = useState<number | "all">("all");
  const [sortKey, setSortKey] = useState<"due" | "name" | "score">("due");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [expandedStats, setExpandedStats] = useState<Set<number>>(() => new Set());
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  // Custom Calculator state (persisted per account + course)
  const [customPlan, setCustomPlan] = useState<CustomGradePlan | null>(() =>
    loadCustomGradePlan(accountId, cid)
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set()
  );
  const [addingManualGroupId, setAddingManualGroupId] = useState<string | null>(
    null
  );
  const [manualName, setManualName] = useState("");
  const [manualScore, setManualScore] = useState("");
  const [manualPossible, setManualPossible] = useState("100");

  const [pickingCanvasGroupId, setPickingCanvasGroupId] = useState<string | null>(
    null
  );
  const [canvasSearch, setCanvasSearch] = useState("");
  const [pickerScope, setPickerScope] = useState<PickerScope>("all");
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "reset" }
    | { kind: "import" }
    | { kind: "delete-group"; groupId: string; groupName: string; itemCount: number }
    | null
  >(null);

  useEffect(() => {
    setCustomPlan(loadCustomGradePlan(accountId, cid));
    setAddingManualGroupId(null);
    setPickingCanvasGroupId(null);
    setCanvasSearch("");
    setPickerScope("all");
    setGroupFilter("all");
    setExpandedStats(new Set());
    setCollapsedGroups(new Set());
  }, [accountId, cid]);

  const updatePlan = (
    updater: (prev: CustomGradePlan) => CustomGradePlan
  ) => {
    setCustomPlan((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      saveCustomGradePlan(accountId, cid, next);
      return next;
    });
  };

  const groupsQ = useQuery({
    queryKey: ["assignment-groups", cid],
    queryFn: () => canvasApi.getAssignmentGroups(cid),
  });

  const assignmentsQ = useQuery({
    queryKey: ["assignments", cid],
    queryFn: () => canvasApi.getAssignments(cid),
  });

  const customSummary = useMemo(
    () =>
      customPlan
        ? calculateCustomCourseGrades(customPlan, assignmentsQ.data ?? [])
        : null,
    [customPlan, assignmentsQ.data]
  );

  const customDroppedSet = useMemo(() => {
    const s = new Set<string>();
    if (!customSummary) return s;
    for (const g of customSummary.groups) {
      for (const id of g.droppedItemIds) s.add(id);
    }
    return s;
  }, [customSummary]);

  const canvasMap = useMemo(
    () => new Map<number, CanvasAssignment>((assignmentsQ.data ?? []).map((a) => [a.id, a])),
    [assignmentsQ.data]
  );

  const assignments = useMemo(
    () =>
      (assignmentsQ.data ?? [])
        .slice()
        .sort((a, b) => (a.due_at ?? "9999").localeCompare(b.due_at ?? "9999")),
    [assignmentsQ.data]
  );

  const canvasGroups = groupsQ.data ?? [];
  const groupNameMap = useMemo(
    () => new Map(canvasGroups.map((g) => [g.id, g.name])),
    [canvasGroups]
  );

  const groupCountMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of assignments) {
      map.set(a.assignment_group_id, (map.get(a.assignment_group_id) ?? 0) + 1);
    }
    return map;
  }, [assignments]);

  const assignedGroupByCanvasId = useMemo(() => {
    const map = new Map<number, { groupId: string; groupName: string }>();
    if (!customPlan) return map;
    const gNames = new Map(customPlan.groups.map((g) => [g.id, g.name]));
    for (const it of customPlan.items) {
      if (it.source === "canvas" && it.canvasAssignmentId !== undefined) {
        map.set(it.canvasAssignmentId, {
          groupId: it.groupId,
          groupName: gNames.get(it.groupId) ?? "Group",
        });
      }
    }
    return map;
  }, [customPlan]);

  const unassignedCanvasCount = useMemo(
    () => assignments.filter((a) => !assignedGroupByCanvasId.has(a.id)).length,
    [assignments, assignedGroupByCanvasId]
  );

  const filteredPickerAssignments = useMemo(() => {
    const q = canvasSearch.trim().toLowerCase();
    return assignments.filter((a) => {
      if (pickerScope === "unassigned" && assignedGroupByCanvasId.has(a.id)) {
        return false;
      }
      if (pickerScope.startsWith("group:")) {
        const targetGid = Number(pickerScope.slice(6));
        if (a.assignment_group_id !== targetGid) return false;
      }
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [assignments, assignedGroupByCanvasId, canvasSearch, pickerScope]);

  const gradeCounts = useMemo(() => {
    let graded = 0;
    let missing = 0;
    let ungraded = 0;
    for (const a of assignments) {
      const sub = a.submission;
      const isGraded =
        sub?.workflow_state === "graded" ||
        (sub?.score !== null && sub?.score !== undefined);
      if (isGraded) graded++;
      else ungraded++;
      if (sub?.missing) missing++;
    }
    return { total: assignments.length, graded, missing, ungraded };
  }, [assignments]);

  const filteredCanvasAssignments = useMemo(() => {
    const q = gradeSearch.trim().toLowerCase();
    const list = assignments.filter((a) => {
      if (groupFilter !== "all" && a.assignment_group_id !== groupFilter) return false;
      if (q && !a.name.toLowerCase().includes(q)) return false;
      const sub = a.submission;
      const isGraded =
        sub?.workflow_state === "graded" ||
        (sub?.score !== null && sub?.score !== undefined);
      if (gradeFilter === "missing") return Boolean(sub?.missing);
      if (gradeFilter === "graded") return isGraded;
      if (gradeFilter === "ungraded") return !isGraded;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return list.slice().sort((a, b) => {
      if (sortKey === "name") {
        return a.name.localeCompare(b.name) * dir;
      }
      if (sortKey === "score") {
        const scoreOf = (item: CanvasAssignment) => {
          const val = item.submission?.score;
          if (val == null) return null;
          if (item.points_possible && item.points_possible > 0) {
            return val / item.points_possible;
          }
          return val;
        };
        const sa = scoreOf(a);
        const sb = scoreOf(b);
        if (sa === null && sb === null) return 0;
        if (sa === null) return 1;
        if (sb === null) return -1;
        return (sa - sb) * dir;
      }
      const da = a.due_at ?? "9999";
      const db = b.due_at ?? "9999";
      return da.localeCompare(db) * dir;
    });
  }, [assignments, gradeFilter, gradeSearch, groupFilter, sortDir, sortKey]);

  const visibleWithStats = useMemo(
    () => filteredCanvasAssignments.filter((a) => hasScoreStats(a.score_statistics)),
    [filteredCanvasAssignments]
  );
  const allVisibleStatsExpanded =
    visibleWithStats.length > 0 &&
    visibleWithStats.every((a) => expandedStats.has(a.id));

  const toggleAllVisibleStats = () => {
    setExpandedStats((prev) => {
      const next = new Set(prev);
      if (allVisibleStatsExpanded) {
        for (const a of visibleWithStats) next.delete(a.id);
      } else {
        for (const a of visibleWithStats) next.add(a.id);
      }
      return next;
    });
  };

  const toggleSort = (key: "due" | "name" | "score") => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "score" ? "desc" : "asc");
    }
  };

  const sortIcon = (key: "due" | "name" | "score") => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="opacity-45" />;
    return sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />;
  };

  const studentEnrollment =
    course?.enrollments?.find(
      (e) => e.type === "student" || e.type === "StudentEnrollment"
    ) ?? course?.enrollments?.find((e) => e.computed_current_score != null);
  const officialScore =
    studentEnrollment?.computed_current_score ?? studentEnrollment?.current_score ?? null;
  const officialGrade =
    studentEnrollment?.computed_current_grade ?? studentEnrollment?.current_grade ?? null;

  if (assignmentsQ.isLoading || groupsQ.isLoading) {
    return <GradesSkeleton />;
  }
  if (assignmentsQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner
          error={assignmentsQ.error}
          onRetry={() => {
            assignmentsQ.refetch();
            groupsQ.refetch();
          }}
        />
      </div>
    );
  }

  // Custom Calculator actions
  const handleSeedFromCanvas = () => {
    const seeded = seedPlanFromCanvas(canvasGroups, assignmentsQ.data ?? []);
    saveCustomGradePlan(accountId, cid, seeded);
    setCustomPlan(seeded);
    setAddingManualGroupId(null);
    setPickingCanvasGroupId(null);
  };

  const handleStartBlank = () => {
    const blank = createBlankPlan();
    saveCustomGradePlan(accountId, cid, blank);
    setCustomPlan(blank);
  };

  const handleResetPlan = () => {
    clearCustomGradePlan(accountId, cid);
    setCustomPlan(null);
    setAddingManualGroupId(null);
    setPickingCanvasGroupId(null);
  };

  const handleAddGroup = () => {
    if (!customPlan) {
      handleStartBlank();
      return;
    }
    const newGroup: CustomGradeGroup = {
      id: createId("grp"),
      name: `Group ${customPlan.groups.length + 1}`,
      weight: 0,
      dropLowest: 0,
    };
    updatePlan((prev) => ({
      ...prev,
      groups: [...prev.groups, newGroup],
    }));
  };

  const handleUpdateGroup = (
    groupId: string,
    patch: Partial<CustomGradeGroup>
  ) => {
    updatePlan((prev) => ({
      ...prev,
      groups: prev.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
    }));
  };

  const handleDeleteGroup = (groupId: string) => {
    updatePlan((prev) => ({
      ...prev,
      groups: prev.groups.filter((g) => g.id !== groupId),
      items: prev.items.filter((it) => it.groupId !== groupId),
    }));
  };

  const handleUpdateItem = (
    itemId: string,
    patch: Partial<CustomGradeItem>
  ) => {
    updatePlan((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
  };

  const handleDeleteItem = (itemId: string) => {
    updatePlan((prev) => ({
      ...prev,
      items: prev.items.filter((it) => it.id !== itemId),
    }));
  };

  const handleAddManualItem = (groupId: string) => {
    const trimmedName = manualName.trim();
    const possibleNum = Number(manualPossible);
    if (!trimmedName || Number.isNaN(possibleNum) || possibleNum <= 0) return;
    const scoreNum =
      manualScore.trim() === "" ? null : Number(manualScore);
    if (scoreNum !== null && (Number.isNaN(scoreNum) || scoreNum < 0)) return;

    const item: CustomGradeItem = {
      id: createId("man"),
      groupId,
      source: "manual",
      name: trimmedName,
      score: scoreNum,
      pointsPossible: possibleNum,
      included: true,
    };
    updatePlan((prev) => ({
      ...prev,
      items: [...prev.items, item],
    }));
    setManualName("");
    setManualScore("");
    setManualPossible("100");
    setAddingManualGroupId(null);
  };

  const handleAssignCanvasItems = (groupId: string, list: CanvasAssignment[]) => {
    if (list.length === 0) return;
    updatePlan((prev) => {
      const targetIds = new Set(list.map((a) => a.id));
      const existingByAsgId = new Map<number, CustomGradeItem>();
      for (const it of prev.items) {
        if (it.source === "canvas" && it.canvasAssignmentId !== undefined) {
          existingByAsgId.set(it.canvasAssignmentId, it);
        }
      }

      const updatedItems = prev.items.map((it) => {
        if (
          it.source === "canvas" &&
          it.canvasAssignmentId !== undefined &&
          targetIds.has(it.canvasAssignmentId)
        ) {
          return { ...it, groupId, included: true };
        }
        return it;
      });

      const additions: CustomGradeItem[] = [];
      for (const a of list) {
        if (!existingByAsgId.has(a.id)) {
          additions.push({
            id: `canvas-asg-${a.id}`,
            groupId,
            source: "canvas",
            canvasAssignmentId: a.id,
            name: a.name,
            score: null,
            pointsPossible: a.points_possible ?? 0,
            included: true,
          });
        }
      }

      return {
        ...prev,
        items: [...updatedItems, ...additions],
      };
    });
  };

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const weightIsExact =
    customSummary !== null &&
    Math.abs(customSummary.totalConfiguredWeight - 100) < 0.01;
  const weightIsOver =
    customSummary !== null && customSummary.totalConfiguredWeight > 100.01;
  const remainingConfigWeight =
    customSummary !== null
      ? Math.max(0, Number((100 - customSummary.totalConfiguredWeight).toFixed(2)))
      : 0;

  const remainingGoal =
    customPlan && customSummary && customSummary.activeWeightSum < 100
      ? calculateRequiredRemainingScore(
          customSummary.rawWeightedTotal,
          customSummary.activeWeightSum,
          customPlan.goalScore
        )
      : null;

  const maxReachable =
    customPlan &&
    customSummary &&
    customSummary.activeWeightSum < 100 &&
    !remainingGoal
      ? calculateMaxReachableScore(
          customSummary.rawWeightedTotal,
          customSummary.activeWeightSum
        )
      : null;

  const renderCustomSummaryContent = () => (
    <>
      <div className="border-b border-canvas-border px-5 py-5">
        <div className="text-[12.5px] font-semibold text-canvas-muted">
          Custom overall
        </div>
        <div className="mt-3 flex flex-col items-center">
          {blurGrades ? (
            <PrivateValue
              hidden
              placeholder="Hidden grade"
              allowReveal
              revealLabel="Reveal custom total temporarily"
            >
              <GradeRing
                percentage={customSummary?.percentage}
                size={112}
                strokeWidth={7}
                decimals={1}
              />
            </PrivateValue>
          ) : (
            <GradeRing
              percentage={customSummary?.percentage}
              size={112}
              strokeWidth={7}
              decimals={1}
            />
          )}
        </div>
        {customSummary && (
          <div className="mt-3 space-y-1 text-center text-[12px] text-canvas-muted tabular-nums">
            <div>
              Scored weight: {customSummary.activeWeightSum}% · Configured:{" "}
              {customSummary.totalConfiguredWeight}%
            </div>
            <div>
              Weighted earned:{" "}
              <PrivateValue hidden={blurGrades} placeholder="Hidden">
                {customSummary.rawWeightedTotal.toFixed(2)} /{" "}
                {customSummary.totalConfiguredWeight || 100}
              </PrivateValue>
            </div>
          </div>
        )}

        {/* Weight allocation progress bar */}
        {customSummary && customSummary.groups.length > 0 && (
          <div className="mt-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="text-canvas-muted">Syllabus weight</span>
              <span
                className={
                  weightIsExact
                    ? "font-medium text-[var(--status-success-text)]"
                    : weightIsOver
                      ? "font-medium text-[var(--status-urgent-text)]"
                      : "font-medium text-[var(--status-progress-text)]"
                }
              >
                {weightIsExact
                  ? "100% allocated"
                  : weightIsOver
                    ? `${customSummary.totalConfiguredWeight}% (over by ${(customSummary.totalConfiguredWeight - 100).toFixed(customSummary.totalConfiguredWeight % 1 === 0 ? 0 : 1)}%)`
                    : `${remainingConfigWeight}% remaining`}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-badge)]"
              role="progressbar"
              aria-valuenow={Math.min(100, Math.round(customSummary.totalConfiguredWeight))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Configured syllabus weight"
            >
              <div
                className="h-full rounded-full transition-[width] duration-200"
                style={{
                  width: `${Math.min(100, Math.max(0, customSummary.totalConfiguredWeight))}%`,
                  background: weightIsExact
                    ? "var(--status-success)"
                    : weightIsOver
                      ? "var(--status-urgent)"
                      : "var(--accent)",
                }}
              />
            </div>
          </div>
        )}

        {customPlan && customSummary && customSummary.activeWeightSum < 100 && (
          <div className="mt-3.5 border-t border-canvas-border pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="custom-goal-score"
                className="text-[12.5px] font-semibold text-canvas-muted"
              >
                Goal score
              </label>
              <div className="flex items-center gap-1">
                <input
                  id="custom-goal-score"
                  type="number"
                  step="any"
                  min="0"
                  max="100"
                  placeholder="e.g. 90"
                  value={customPlan.goalScore ?? ""}
                  onWheel={(e) => e.currentTarget.blur()}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (raw === "") {
                      updatePlan((prev) => ({ ...prev, goalScore: null }));
                      return;
                    }
                    const num = Number(raw);
                    if (!Number.isNaN(num) && num >= 0) {
                      updatePlan((prev) => ({ ...prev, goalScore: num }));
                    }
                  }}
                  className="linear-input w-20 px-2 py-0.5 text-right text-[12.5px] font-medium tabular-nums"
                />
                <span className="text-[12px] text-canvas-muted">%</span>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap gap-1">
              {GOAL_PRESETS.map((preset) => {
                const active = customPlan.goalScore === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      updatePlan((prev) => ({
                        ...prev,
                        goalScore: active ? null : preset,
                      }))
                    }
                    className={`rounded border px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent-text)]"
                        : "border-canvas-border text-canvas-muted hover:border-[var(--border-strong)] hover:text-canvas-text"
                    }`}
                  >
                    {preset}%
                  </button>
                );
              })}
            </div>

            {remainingGoal ? (
              <div className="mt-2.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2">
                <div className="text-[11.5px] text-canvas-muted tabular-nums">
                  Needed on remaining{" "}
                  <strong className="text-canvas-text">
                    {remainingGoal.remainingWeight.toFixed(
                      remainingGoal.remainingWeight % 1 === 0 ? 0 : 1
                    )}
                    %
                  </strong>
                </div>
                <div
                  className={`mt-0.5 text-[20px] font-semibold tabular-nums ${
                    remainingGoal.status === "reached"
                      ? "text-[var(--status-success-text,var(--status-success))]"
                      : remainingGoal.status === "exceeds_100"
                        ? "text-[var(--status-urgent-text,var(--status-urgent))]"
                        : "text-[var(--accent-text)]"
                  }`}
                >
                  <PrivateValue hidden={blurGrades} placeholder="Hidden">
                    {remainingGoal.status === "reached"
                      ? "Already reached"
                      : `${remainingGoal.requiredPercentage.toFixed(2)}%`}
                  </PrivateValue>
                </div>
                {remainingGoal.status === "exceeds_100" && (
                  <div className="mt-0.5 text-[11px] text-[var(--status-urgent-text,var(--status-urgent))]">
                    Exceeds 100% without extra credit
                  </div>
                )}
              </div>
            ) : maxReachable ? (
              <div className="mt-2.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2">
                <div className="text-[11.5px] text-canvas-muted tabular-nums">
                  Max reachable (with 100% on remaining{" "}
                  <strong className="text-canvas-text">
                    {maxReachable.remainingWeight.toFixed(
                      maxReachable.remainingWeight % 1 === 0 ? 0 : 1
                    )}
                    %
                  </strong>
                  )
                </div>
                <div className="mt-0.5 text-[20px] font-semibold text-canvas-text tabular-nums">
                  <PrivateValue hidden={blurGrades} placeholder="Hidden">
                    {`${maxReachable.maxReachable.toFixed(2)}%`}
                  </PrivateValue>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="px-5 py-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-[12.5px] font-semibold text-canvas-muted">
            Custom groups
          </h3>
          {unassignedCanvasCount > 0 && (
            <span className="text-[11px] text-canvas-muted tabular-nums">
              {unassignedCanvasCount} unassigned
            </span>
          )}
        </div>
        {!customSummary || customSummary.groups.length === 0 ? (
          <p className="text-[12px] text-canvas-muted">
            Create a custom plan to see per-group weights and contributions.
          </p>
        ) : (
          <div className="divide-y divide-canvas-border">
            {customSummary.groups.map((g) => (
              <div key={g.groupId} className="py-2.5 text-[12.5px]">
                <div className="flex items-center justify-between gap-2 font-medium text-canvas-text">
                  <span className="truncate">{g.name}</span>
                  <PrivateValue hidden={blurGrades} placeholder="Hidden" className="tabular-nums">
                    {g.percentage !== null ? `${g.percentage.toFixed(1)}%` : "—"}
                  </PrivateValue>
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[11.5px] text-canvas-muted tabular-nums">
                  <span>
                    Weight: {g.weight}%
                    {!blurGrades && g.weightedContribution !== null
                      ? ` (+${g.weightedContribution.toFixed(1)}%)`
                      : ""}
                  </span>
                  <PrivateValue hidden={blurGrades} placeholder="—">
                    {g.earned.toFixed(1)} / {g.possible.toFixed(1)}
                  </PrivateValue>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );

  const compactPctText =
    customSummary?.percentage != null
      ? `${customSummary.percentage.toFixed(1)}%`
      : "No scores yet";

  const compactPtsText = customSummary
    ? `Weight: ${customSummary.activeWeightSum}% / ${customSummary.totalConfiguredWeight}%`
    : "";

  const hasCanvasFilter =
    Boolean(gradeSearch.trim()) || gradeFilter !== "all" || groupFilter !== "all";

  return (
    <div className="grades-layout">
      {/* Compact Summary Bar (only for Custom calculator on narrow panes) */}
      {mode === "custom" && (
        <div className="grades-summary-compact shrink-0 flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--bg-sidebar)] px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-[12.5px] font-semibold text-canvas-muted">
              Custom
            </span>
            <PrivateValue
              hidden={blurGrades}
              placeholder="Hidden grade"
              allowReveal
              revealLabel="Reveal grade temporarily"
              className="font-semibold text-canvas-text tabular-nums"
            >
              <span>{compactPctText}</span>
            </PrivateValue>
            {compactPtsText && !blurGrades && (
              <span className="text-[11.5px] text-canvas-muted tabular-nums">
                · {compactPtsText}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setBreakdownOpen(true)}
            className="linear-ghost-btn bordered px-3 text-[12.5px]"
          >
            View breakdown
          </button>
        </div>
      )}

      {/* Left Main Content (full width in Canvas mode; flexible alongside rail in Custom mode) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="linear-fstrip justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <SegmentedTabs
              ariaLabel="Grades mode"
              className="shrink-0"
              value={mode}
              onChange={setMode}
              items={[
                { id: "canvas", label: "Canvas" },
                {
                  id: "custom",
                  label: "Custom calculator",
                  icon: <Calculator size={13} />,
                },
              ]}
            />

            {mode === "canvas" && (
              <>
                <div className="flex h-8 items-center gap-1.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] px-2.5">
                  <Search size={13} className="shrink-0 text-canvas-muted" />
                  <input
                    aria-label="Filter grades"
                    value={gradeSearch}
                    onChange={(e) => setGradeSearch(e.target.value)}
                    placeholder="Filter grades…"
                    className="w-28 bg-transparent text-[12.5px] text-canvas-text outline-none placeholder:text-canvas-muted sm:w-36"
                  />
                  {gradeSearch && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setGradeSearch("")}
                      className="text-canvas-muted hover:text-canvas-text"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
                <div
                  className="linear-seg grades-filter-tabs"
                  role="group"
                  aria-label="Filter grades by status"
                >
                  {(
                    [
                      ["all", "All"],
                      ["missing", "Missing"],
                      ["graded", "Graded"],
                      ["ungraded", "Ungraded"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={gradeFilter === id}
                      onClick={() => setGradeFilter(id)}
                      className={`linear-seg-tab ${
                        gradeFilter === id ? "active" : ""
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Filter grades by status"
                  value={gradeFilter}
                  onChange={(e) =>
                    setGradeFilter(
                      e.target.value as "all" | "missing" | "graded" | "ungraded"
                    )
                  }
                  className="linear-input grades-filter-select py-1 text-[12.5px]"
                >
                  <option value="all">All</option>
                  <option value="missing">Missing</option>
                  <option value="graded">Graded</option>
                  <option value="ungraded">Ungraded</option>
                </select>
                {canvasGroups.length > 1 && (
                  <select
                    aria-label="Filter by assignment group"
                    value={groupFilter === "all" ? "all" : String(groupFilter)}
                    onChange={(e) =>
                      setGroupFilter(
                        e.target.value === "all" ? "all" : Number(e.target.value)
                      )
                    }
                    className="linear-input max-w-[140px] py-0.5 text-[12px]"
                  >
                    <option value="all">All groups</option>
                    {canvasGroups.map((g) => (
                      <option key={g.id} value={String(g.id)}>
                        {g.name} ({groupCountMap.get(g.id) ?? 0})
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}

            {mode === "custom" && customSummary && (
              <LabelPill
                color={
                  weightIsExact
                    ? "var(--status-success)"
                    : weightIsOver
                      ? "var(--status-urgent)"
                      : "var(--status-progress)"
                }
                label={`Weight: ${customSummary.totalConfiguredWeight}%`}
              />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {mode === "canvas" && visibleWithStats.length > 0 && (
              <button
                type="button"
                onClick={toggleAllVisibleStats}
                className="linear-ghost-btn bordered h-[24px] px-2 text-[11.5px]"
              >
                <BarChart2 size={12} />
                <span className="btn-label">
                  {allVisibleStatsExpanded ? "Collapse stats" : "Expand stats"}
                </span>
              </button>
            )}

            {mode === "custom" && customPlan && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (customPlan.groups.length > 0 || customPlan.items.length > 0) {
                      setConfirmAction({ kind: "import" });
                    } else {
                      handleSeedFromCanvas();
                    }
                  }}
                  title="Replace custom plan with Canvas groups and assignments"
                  className="linear-ghost-btn bordered h-[24px] px-2 text-[11.5px]"
                >
                  <Download size={12} />
                  <span className="btn-label">Import Canvas</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction({ kind: "reset" })}
                  title="Clear saved custom calculator plan"
                  className="linear-ghost-btn h-[24px] px-2 text-[11.5px] hover:text-[var(--status-urgent-text)]"
                >
                  <RotateCcw size={12} />
                  <span className="btn-label">Reset</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddGroup}
                  className="linear-primary-btn h-[24px] px-2 text-[11.5px]"
                >
                  <Plus size={12} />
                  <span>Add group</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Truthful Canvas Official Summary Strip (no inaccurate local grade math) */}
        {mode === "canvas" && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-canvas-border bg-[var(--bg-sidebar)] px-4 py-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {officialScore != null || officialGrade ? (
                <div className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] tabular-nums">
                  <span className="text-canvas-muted">Canvas official:</span>
                  <PrivateValue
                    hidden={blurGrades}
                    placeholder="Hidden grade"
                    allowReveal
                    revealLabel="Reveal Canvas official grade temporarily"
                    className="font-semibold text-canvas-text"
                  >
                    <span>
                      {officialGrade ? `${officialGrade} · ` : ""}
                      {officialScore != null ? `${officialScore.toFixed(1)}%` : ""}
                    </span>
                  </PrivateValue>
                </div>
              ) : (
                <span className="text-canvas-muted">
                  Official total not published by instructor
                </span>
              )}

              <span className="text-canvas-muted tabular-nums">
                Graded:{" "}
                <span className="font-medium text-canvas-text">
                  {gradeCounts.graded} / {gradeCounts.total}
                </span>
              </span>

              {gradeCounts.missing > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setGradeFilter((prev) => (prev === "missing" ? "all" : "missing"))
                  }
                  aria-pressed={gradeFilter === "missing"}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium tabular-nums transition-colors ${
                    gradeFilter === "missing"
                      ? "border-[var(--status-urgent)] bg-[var(--status-urgent-bg)] text-[var(--status-urgent-text)]"
                      : "border-[var(--status-urgent-border)] bg-[var(--status-urgent-bg)] text-[var(--status-urgent-text)] hover:border-[var(--status-urgent)]"
                  }`}
                >
                  <span>Missing: {gradeCounts.missing}</span>
                </button>
              )}

              <span className="text-canvas-muted tabular-nums">
                Ungraded: {gradeCounts.ungraded}
              </span>
            </div>

            {officialScore == null && !officialGrade && (
              <button
                type="button"
                onClick={() => setMode("custom")}
                title="Canvas totals are not calculated locally here. Open Custom calculator to model syllabus weights and What-If scores."
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-tint)]"
              >
                <Calculator size={12} />
                <span>Calculate in Custom</span>
                <ArrowRight size={12} />
              </button>
            )}
          </div>
        )}

        {mode === "canvas" ? (
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            {filteredCanvasAssignments.length === 0 && assignments.length > 0 ? (
              <EmptyState
                title="No matching assignments"
                description="No gradebook items match your current search or filter."
                action={
                  hasCanvasFilter ? (
                    <button
                      type="button"
                      onClick={() => {
                        setGradeSearch("");
                        setGradeFilter("all");
                        setGroupFilter("all");
                      }}
                      className="linear-ghost-btn bordered"
                    >
                      Clear filters
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <table className="w-full text-left text-[13px]">
                <thead className="sticky top-0 z-[1] border-b border-canvas-border bg-[var(--bg-group-head)] text-[12.5px] font-semibold text-canvas-muted backdrop-blur-sm">
                  <tr>
                    <th
                      className="px-4 py-2.5"
                      aria-sort={
                        sortKey === "name"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort("name")}
                        className="inline-flex items-center gap-1 hover:text-canvas-text"
                      >
                        <span>Assignment</span>
                        {sortIcon("name")}
                      </button>
                    </th>
                    <th
                      className="px-4 py-2.5"
                      aria-sort={
                        sortKey === "due"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort("due")}
                        className="inline-flex items-center gap-1 hover:text-canvas-text"
                      >
                        <span>Due</span>
                        {sortIcon("due")}
                      </button>
                    </th>
                    <th className="px-4 py-2.5">Status</th>
                    <th
                      className="px-4 py-2.5 text-right"
                      aria-sort={
                        sortKey === "score"
                          ? sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort("score")}
                        className="inline-flex items-center justify-end gap-1 hover:text-canvas-text"
                      >
                        <span>Score</span>
                        {sortIcon("score")}
                      </button>
                    </th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Out of</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-canvas-border">
                  {filteredCanvasAssignments.map((a) => {
                    const sub = a.submission;
                    const rawScore = sub?.score;
                    const hasScore = rawScore !== null && rawScore !== undefined;
                    const itemPct =
                      hasScore && a.points_possible && a.points_possible > 0
                        ? (rawScore / a.points_possible) * 100
                        : null;
                    const statsAvailable = hasScoreStats(a.score_statistics);
                    const statsOpen = expandedStats.has(a.id);

                    return (
                      <React.Fragment key={a.id}>
                        <tr className="transition-colors hover:bg-[var(--bg-hover)]">
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/courses/${cid}/assignments/${a.id}`)
                              }
                              className="block max-w-full text-left font-medium text-canvas-text hover:text-[var(--accent-text)] hover:underline"
                            >
                              {a.name}
                            </button>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-canvas-muted">
                              <span>
                                {groupNameMap.get(a.assignment_group_id) ?? "Assignments"}
                                {a.omit_from_final_grade ? " · Not counted" : ""}
                              </span>
                              {statsAvailable && a.score_statistics && (
                                <span className="tabular-nums">
                                  {a.score_statistics.median != null
                                    ? `· Med ${Number(a.score_statistics.median.toFixed(1))}`
                                    : a.score_statistics.mean != null
                                      ? `· Mean ${Number(a.score_statistics.mean.toFixed(1))}`
                                      : ""}
                                </span>
                              )}
                              {statsAvailable && (
                                <button
                                  type="button"
                                  aria-expanded={statsOpen}
                                  onClick={() =>
                                    setExpandedStats((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(a.id)) next.delete(a.id);
                                      else next.add(a.id);
                                      return next;
                                    })
                                  }
                                  title="Toggle class score statistics (Min, LQ, Median, Mean, UQ, Max)"
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0 text-[11px] font-medium transition-colors ${
                                    statsOpen
                                      ? "border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent-text)]"
                                      : "border-canvas-border text-canvas-secondary hover:text-canvas-text"
                                  }`}
                                >
                                  <BarChart2 size={10} />
                                  <span>Stats</span>
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap text-[12px] text-canvas-muted tabular-nums">
                            {formatDateShort(a.due_at)}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {sub?.excused ? (
                              <LabelPill color="var(--text-3)" label="Excused" />
                            ) : sub?.missing ? (
                              <LabelPill color="var(--status-urgent)" label="Missing" />
                            ) : sub?.late ? (
                              <LabelPill color="var(--label-amber)" label="Late" />
                            ) : sub?.workflow_state === "graded" ? (
                              <LabelPill color="var(--status-done)" label="Graded" />
                            ) : sub?.workflow_state === "submitted" ? (
                              <LabelPill color="var(--label-blue)" label="Submitted" />
                            ) : (
                              <span className="text-[12px] text-canvas-muted">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">
                            {hasScore ? (
                              <PrivateValue
                                hidden={blurGrades}
                                placeholder="Hidden"
                                allowReveal
                                revealLabel={`Reveal score for ${a.name}`}
                              >
                                <div className="inline-flex flex-col items-end">
                                  <span className="text-[13px] font-semibold text-canvas-text">
                                    {Number(rawScore.toFixed(2))}
                                  </span>
                                  {itemPct !== null && (
                                    <span className="text-[11px] text-canvas-muted">
                                      {itemPct.toFixed(1)}%
                                    </span>
                                  )}
                                </div>
                              </PrivateValue>
                            ) : sub?.grade ? (
                              <PrivateValue
                                hidden={blurGrades}
                                placeholder="Hidden"
                                allowReveal
                                revealLabel={`Reveal grade for ${a.name}`}
                              >
                                <span className="text-[13px] font-semibold text-canvas-text">
                                  {sub.grade}
                                </span>
                              </PrivateValue>
                            ) : (
                              <span className="text-[12.5px] text-canvas-muted">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[12px] text-canvas-muted tabular-nums">
                            {a.points_possible ?? "—"}
                          </td>
                        </tr>
                        {statsAvailable && statsOpen && a.score_statistics && (
                          <tr className="bg-[var(--bg-pill)]">
                            <td colSpan={5} className="px-4 py-2.5">
                              <ScoreStatsPanel
                                stats={a.score_statistics}
                                pointsPossible={a.points_possible}
                                yourScore={blurGrades ? null : rawScore}
                                compact
                              />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : !customPlan ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon={<Calculator size={28} />}
              title="Custom grade calculator"
              description="Define your own grading groups and weights, pull in tracked Canvas assignments, and add off-Canvas scores like participation or exams."
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleSeedFromCanvas}
                    className="linear-primary-btn"
                  >
                    <Download size={13} />
                    <span>Start from Canvas groups</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleStartBlank}
                    className="linear-ghost-btn bordered"
                  >
                    <Plus size={13} />
                    <span>Start blank</span>
                  </button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {customPlan.groups.length === 0 ? (
              <EmptyState
                title="No groups yet"
                description="Add a grading group with a weight percentage to start calculating your overall grade."
                action={
                  <button
                    type="button"
                    onClick={handleAddGroup}
                    className="linear-primary-btn"
                  >
                    <Plus size={13} />
                    <span>Add group</span>
                  </button>
                }
              />
            ) : (
              customPlan.groups.map((g) => {
                const gSummary = customSummary?.groups.find(
                  (s) => s.groupId === g.id
                );
                const gItems = customPlan.items.filter(
                  (it) => it.groupId === g.id
                );
                const isCollapsed = collapsedGroups.has(g.id);
                const isAddingManual = addingManualGroupId === g.id;
                const isPickingCanvas = pickingCanvasGroupId === g.id;

                // Bulk "Add all" / "Move all" calculation for picker
                const unassignedMatching = isPickingCanvas
                  ? filteredPickerAssignments.filter(
                      (a) => !assignedGroupByCanvasId.has(a.id)
                    )
                  : [];
                const movableMatching = isPickingCanvas
                  ? filteredPickerAssignments.filter(
                      (a) => assignedGroupByCanvasId.get(a.id)?.groupId !== g.id
                    )
                  : [];
                const bulkTargets =
                  unassignedMatching.length > 0 ? unassignedMatching : movableMatching;
                const bulkIsMove =
                  unassignedMatching.length === 0 && movableMatching.length > 0;

                return (
                  <section key={g.id} className="border-b border-canvas-border">
                    {/* Group Header */}
                    <div className="linear-group-head flex-wrap gap-2">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${g.name}`}
                        onClick={() => toggleGroupCollapsed(g.id)}
                        className="linear-icon-btn h-6 w-6"
                      >
                        {isCollapsed ? (
                          <ChevronRight size={13} />
                        ) : (
                          <ChevronDown size={13} />
                        )}
                      </button>

                      <input
                        value={g.name}
                        aria-label="Group name"
                        onChange={(e) =>
                          handleUpdateGroup(g.id, { name: e.target.value })
                        }
                        className="min-w-[110px] flex-1 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[13px] font-medium text-canvas-text outline-none hover:border-canvas-border focus:border-canvas-primary focus:bg-[var(--bg-surface)]"
                      />

                      <div className="flex shrink-0 flex-wrap items-center gap-2 text-[12px] text-canvas-muted">
                        <label className="inline-flex items-center gap-1">
                          <span className="hidden sm:inline">Weight</span>
                          <input
                            type="number"
                            min="0"
                            max="200"
                            step="any"
                            aria-label={`Weight for ${g.name}`}
                            value={g.weight}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              handleUpdateGroup(g.id, {
                                weight: Number.isNaN(v) ? 0 : Math.max(0, v),
                              });
                            }}
                            className="linear-input w-14 px-1.5 py-0.5 text-right text-[12px] font-medium tabular-nums"
                          />
                          <span>%</span>
                        </label>

                        {remainingConfigWeight > 0 && g.weight === 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateGroup(g.id, {
                                weight: remainingConfigWeight,
                              })
                            }
                            title={`Assign remaining ${remainingConfigWeight}% weight to ${g.name}`}
                            className="rounded border border-canvas-border bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)] tabular-nums hover:border-[var(--accent)]"
                          >
                            +{remainingConfigWeight}%
                          </button>
                        )}

                        <label
                          className="inline-flex items-center gap-1"
                          title="Drop lowest N scored items in this group"
                        >
                          <span>Drop</span>
                          <input
                            type="number"
                            min="0"
                            max="20"
                            step="1"
                            aria-label={`Drop lowest for ${g.name}`}
                            value={g.dropLowest}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => {
                              const v = Math.floor(Number(e.target.value));
                              handleUpdateGroup(g.id, {
                                dropLowest: Number.isNaN(v) ? 0 : Math.max(0, v),
                              });
                            }}
                            className="linear-input w-11 px-1.5 py-0.5 text-right text-[12px] tabular-nums"
                          />
                        </label>

                        <span className="w-14 text-right font-medium text-canvas-text tabular-nums">
                          <PrivateValue hidden={blurGrades} placeholder="Hidden">
                            {gSummary?.percentage != null
                              ? `${gSummary.percentage.toFixed(1)}%`
                              : "—"}
                          </PrivateValue>
                        </span>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              kind: "delete-group",
                              groupId: g.id,
                              groupName: g.name,
                              itemCount: gItems.length,
                            })
                          }
                          title={`Delete group ${g.name}`}
                          aria-label={`Delete group ${g.name}`}
                          className="linear-icon-btn h-6 w-6 hover:text-[var(--status-urgent-text)]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    {/* Group Items */}
                    {!isCollapsed && (
                      <div>
                        {gItems.length === 0 ? (
                          <div className="border-b border-canvas-border px-11 py-3 text-[12px] text-canvas-muted">
                            No scores in this group yet. Add a Canvas assignment or a manual score below.
                          </div>
                        ) : (
                          gItems.map((it) => {
                            const resolved = resolveItemScoreAndPossible(
                              it,
                              canvasMap
                            );
                            const isDropped = customDroppedSet.has(it.id);

                            return (
                              <div
                                key={it.id}
                                className={`linear-row gap-2.5 ${
                                  !it.included || isDropped ? "bg-[var(--bg-pill)]" : ""
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={it.included}
                                  aria-label={`Include ${it.name}`}
                                  onChange={(e) =>
                                    handleUpdateItem(it.id, {
                                      included: e.target.checked,
                                    })
                                  }
                                  className="shrink-0"
                                />

                                <div className="min-w-0 flex-1">
                                  {it.source === "canvas" &&
                                  it.canvasAssignmentId !== undefined ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        navigate(
                                          `/courses/${cid}/assignments/${it.canvasAssignmentId}`
                                        )
                                      }
                                      className={`block max-w-full truncate text-left text-[13px] font-medium hover:text-[var(--accent-text)] hover:underline ${
                                        !it.included || isDropped
                                          ? "text-canvas-muted"
                                          : "text-canvas-text"
                                      } ${isDropped ? "line-through" : ""}`}
                                    >
                                      {resolved.canvasAssignment?.name ?? it.name}
                                    </button>
                                  ) : (
                                    <input
                                      value={it.name}
                                      aria-label="Manual item name"
                                      onChange={(e) =>
                                        handleUpdateItem(it.id, {
                                          name: e.target.value,
                                        })
                                      }
                                      className={`w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[13px] font-medium outline-none hover:border-canvas-border focus:border-canvas-primary focus:bg-[var(--bg-surface)] ${
                                        !it.included || isDropped
                                          ? "text-canvas-muted"
                                          : "text-canvas-text"
                                      } ${isDropped ? "line-through" : ""}`}
                                    />
                                  )}
                                </div>

                                <div className="r-right">
                                  <div className="r-pills">
                                    {isDropped && (
                                      <LabelPill
                                        color="var(--text-3)"
                                        label="Dropped"
                                      />
                                    )}
                                    {resolved.hasOverride && (
                                      <LabelPill
                                        color="var(--status-progress)"
                                        label="Override"
                                      />
                                    )}
                                    <LabelPill
                                      color={
                                        it.source === "canvas"
                                          ? "var(--label-blue)"
                                          : "var(--label-amber)"
                                      }
                                      label={
                                        it.source === "canvas" ? "Canvas" : "Manual"
                                      }
                                    />
                                  </div>

                                  <div className="flex items-center gap-1">
                                    {blurGrades && !resolved.hasOverride ? (
                                      <PrivateValue
                                        hidden
                                        placeholder="Hidden"
                                        allowReveal
                                        revealLabel={`Reveal score for ${it.name}`}
                                      >
                                        <input
                                          type="number"
                                          step="any"
                                          min="0"
                                          value={resolved.score ?? ""}
                                          placeholder="—"
                                          aria-label={`Score for ${it.name}`}
                                          onWheel={(e) => e.currentTarget.blur()}
                                          onChange={(e) => {
                                            const raw = e.target.value.trim();
                                            if (raw === "") {
                                              handleUpdateItem(it.id, { score: null });
                                              return;
                                            }
                                            const num = Number(raw);
                                            if (!Number.isNaN(num) && num >= 0) {
                                              handleUpdateItem(it.id, { score: num });
                                            }
                                          }}
                                          className="linear-input w-[72px] px-2 py-0.5 text-right text-[12.5px] font-medium tabular-nums"
                                        />
                                      </PrivateValue>
                                    ) : (
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={resolved.score ?? ""}
                                        placeholder="—"
                                        aria-label={`Score for ${it.name}`}
                                        onWheel={(e) => e.currentTarget.blur()}
                                        onChange={(e) => {
                                          const raw = e.target.value.trim();
                                          if (raw === "") {
                                            handleUpdateItem(it.id, { score: null });
                                            return;
                                          }
                                          const num = Number(raw);
                                          if (!Number.isNaN(num) && num >= 0) {
                                            handleUpdateItem(it.id, { score: num });
                                          }
                                        }}
                                        className={`linear-input w-[72px] px-2 py-0.5 text-right text-[12.5px] font-medium tabular-nums ${
                                          resolved.hasOverride
                                            ? "border-[var(--status-progress)] bg-[var(--status-progress)]/10"
                                            : ""
                                        }`}
                                      />
                                    )}
                                    <span className="text-[12px] text-canvas-muted">
                                      /
                                    </span>
                                    {it.source === "manual" ? (
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={it.pointsPossible}
                                        aria-label={`Points possible for ${it.name}`}
                                        onWheel={(e) => e.currentTarget.blur()}
                                        onChange={(e) => {
                                          const num = Number(e.target.value);
                                          if (!Number.isNaN(num) && num >= 0) {
                                            handleUpdateItem(it.id, {
                                              pointsPossible: num,
                                            });
                                          }
                                        }}
                                        className="linear-input w-[60px] px-2 py-0.5 text-right text-[12px] text-canvas-muted tabular-nums"
                                      />
                                    ) : (
                                      <span className="w-[60px] pr-1 text-right text-[12px] text-canvas-muted tabular-nums">
                                        {resolved.possible || "—"}
                                      </span>
                                    )}

                                    {resolved.hasOverride && (
                                      <button
                                        type="button"
                                        title="Revert to live Canvas score"
                                        aria-label={`Revert ${it.name} to live Canvas score`}
                                        onClick={() =>
                                          handleUpdateItem(it.id, { score: null })
                                        }
                                        className="linear-icon-btn h-6 w-6 text-[var(--status-progress-text)]"
                                      >
                                        <RotateCcw size={12} />
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      title="Remove item"
                                      aria-label={`Remove ${it.name}`}
                                      onClick={() => handleDeleteItem(it.id)}
                                      className="linear-icon-btn h-6 w-6 hover:text-[var(--status-urgent-text)]"
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}

                        {/* Inline Add Manual Score Form */}
                        {isAddingManual && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddManualItem(g.id);
                            }}
                            className="flex flex-wrap items-center gap-2 border-b border-canvas-border bg-[var(--bg-pill)] px-4 py-2.5"
                          >
                            <input
                              autoFocus
                              required
                              value={manualName}
                              onChange={(e) => setManualName(e.target.value)}
                              placeholder="Score name (e.g., Participation, Oral Exam)"
                              className="linear-input min-w-[180px] flex-1 py-1 text-[12.5px]"
                            />
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={manualScore}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => setManualScore(e.target.value)}
                              placeholder="Score"
                              className="linear-input w-20 py-1 text-right text-[12.5px] tabular-nums"
                            />
                            <span className="text-[12px] text-canvas-muted">/</span>
                            <input
                              type="number"
                              step="any"
                              min="0.01"
                              required
                              value={manualPossible}
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => setManualPossible(e.target.value)}
                              placeholder="Out of"
                              className="linear-input w-20 py-1 text-right text-[12.5px] tabular-nums"
                            />
                            <button
                              type="submit"
                              className="linear-primary-btn h-[26px] px-2.5 text-[12px]"
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => setAddingManualGroupId(null)}
                              className="linear-ghost-btn h-[26px] px-2 text-[12px]"
                            >
                              Cancel
                            </button>
                          </form>
                        )}

                        {/* Inline Canvas Assignment Picker with Group Filter & Add All */}
                        {isPickingCanvas && (
                          <div className="border-b border-canvas-border bg-[var(--bg-pill)] px-4 py-3">
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              <div className="flex min-w-[180px] flex-1 items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
                                <Search size={12} className="shrink-0 text-canvas-muted" />
                                <input
                                  autoFocus
                                  aria-label="Search Canvas assignments"
                                  value={canvasSearch}
                                  onChange={(e) => setCanvasSearch(e.target.value)}
                                  placeholder="Search Canvas assignments to add or move here…"
                                  className="w-full bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
                                />
                                {canvasSearch && (
                                  <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={() => setCanvasSearch("")}
                                    className="text-canvas-muted hover:text-canvas-text"
                                  >
                                    <X size={12} />
                                  </button>
                                )}
                              </div>

                              <select
                                aria-label="Filter Canvas assignments by group"
                                value={pickerScope}
                                onChange={(e) =>
                                  setPickerScope(e.target.value as PickerScope)
                                }
                                className="linear-input max-w-[190px] py-1 text-[12px]"
                              >
                                <option value="all">
                                  All Canvas ({assignments.length})
                                </option>
                                <option value="unassigned">
                                  Unassigned only ({unassignedCanvasCount})
                                </option>
                                {canvasGroups.map((cg) => (
                                  <option key={cg.id} value={`group:${cg.id}`}>
                                    {cg.name} ({groupCountMap.get(cg.id) ?? 0})
                                  </option>
                                ))}
                              </select>

                              <button
                                type="button"
                                disabled={bulkTargets.length === 0}
                                onClick={() => handleAssignCanvasItems(g.id, bulkTargets)}
                                title={
                                  bulkTargets.length === 0
                                    ? "All matching assignments are already in this group"
                                    : bulkIsMove
                                      ? `Move ${bulkTargets.length} matching assignment${bulkTargets.length === 1 ? "" : "s"} into ${g.name}`
                                      : `Add ${bulkTargets.length} unassigned matching assignment${bulkTargets.length === 1 ? "" : "s"} to ${g.name}`
                                }
                                className="linear-primary-btn h-[26px] shrink-0 px-2.5 text-[12px] tabular-nums"
                              >
                                <ListPlus size={13} />
                                <span>
                                  {bulkTargets.length === 0
                                    ? "All added"
                                    : bulkIsMove
                                      ? `Move all (${bulkTargets.length})`
                                      : `Add all (${bulkTargets.length})`}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setPickingCanvasGroupId(null);
                                  setCanvasSearch("");
                                  setPickerScope("all");
                                }}
                                className="linear-ghost-btn h-[26px] shrink-0 px-2 text-[12px]"
                              >
                                Done
                              </button>
                            </div>
                            <div className="max-h-52 overflow-y-auto rounded-md border border-canvas-border bg-[var(--bg-surface)]">
                              {filteredPickerAssignments.length === 0 ? (
                                <p className="p-3 text-center text-[12px] text-canvas-muted">
                                  No Canvas assignments match this filter.
                                </p>
                              ) : (
                                filteredPickerAssignments.map((a) => {
                                  const existing = assignedGroupByCanvasId.get(a.id);
                                  const alreadyHere = existing?.groupId === g.id;
                                  return (
                                    <button
                                      key={a.id}
                                      type="button"
                                      disabled={alreadyHere}
                                      onClick={() =>
                                        handleAssignCanvasItems(g.id, [a])
                                      }
                                      className="flex w-full items-center justify-between gap-3 border-b border-canvas-border px-3 py-2 text-left text-[12.5px] last:border-b-0 hover:bg-[var(--bg-hover)] disabled:opacity-50"
                                    >
                                      <span className="min-w-0 flex-1 truncate font-medium text-canvas-text">
                                        {a.name}
                                      </span>
                                      <span className="shrink-0 text-[11.5px] text-canvas-muted tabular-nums">
                                        <PrivateValue
                                          hidden={blurGrades && a.submission?.score != null}
                                          placeholder="Hidden"
                                        >
                                          {a.submission?.score != null
                                            ? `${a.submission.score} / ${a.points_possible ?? "—"}`
                                            : `${a.points_possible ?? "—"} pts`}
                                        </PrivateValue>
                                      </span>
                                      <span className="shrink-0 text-[11px] font-medium text-[var(--accent-text)]">
                                        {alreadyHere
                                          ? "In group"
                                          : existing
                                            ? `Move from ${existing.groupName}`
                                            : "+ Add"}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}

                        {/* Group Footer Actions */}
                        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
                          <button
                            type="button"
                            onClick={() => {
                              setPickingCanvasGroupId(null);
                              setAddingManualGroupId(isAddingManual ? null : g.id);
                              setManualName("");
                              setManualScore("");
                              setManualPossible("100");
                            }}
                            className="linear-ghost-btn h-[26px] px-2 text-[12px]"
                          >
                            <Plus size={12} />
                            <span>Add manual score</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAddingManualGroupId(null);
                              setPickingCanvasGroupId(
                                isPickingCanvas ? null : g.id
                              );
                              setCanvasSearch("");
                              setPickerScope("all");
                            }}
                            className="linear-ghost-btn h-[26px] px-2 text-[12px]"
                          >
                            <Plus size={12} />
                            <span>Add Canvas assignment</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Wide-mode Right Summary Sidebar (Custom Calculator only) */}
      {mode === "custom" && (
        <aside className="grades-summary-rail" aria-label="Grade summary">
          {renderCustomSummaryContent()}
        </aside>
      )}

      {/* Compact-mode Breakdown Dialog */}
      <AppDialog
        open={breakdownOpen && mode === "custom"}
        onClose={() => setBreakdownOpen(false)}
        title="Custom grade breakdown"
        size="md"
        bodyClassName="p-0"
        footer={
          <button
            type="button"
            onClick={() => setBreakdownOpen(false)}
            className="linear-primary-btn"
          >
            Done
          </button>
        }
      >
        {renderCustomSummaryContent()}
      </AppDialog>

      <ConfirmDialog
        open={confirmAction !== null}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (!confirmAction) return;
          if (confirmAction.kind === "reset") {
            handleResetPlan();
          } else if (confirmAction.kind === "import") {
            handleSeedFromCanvas();
          } else if (confirmAction.kind === "delete-group") {
            handleDeleteGroup(confirmAction.groupId);
          }
          setConfirmAction(null);
        }}
        destructive={confirmAction?.kind !== "import"}
        title={
          confirmAction?.kind === "reset"
            ? "Reset custom calculator?"
            : confirmAction?.kind === "import"
              ? "Replace plan with Canvas data?"
              : confirmAction?.kind === "delete-group"
                ? `Delete "${confirmAction.groupName}"?`
                : ""
        }
        description={
          confirmAction?.kind === "reset"
            ? "This permanently clears all custom grade groups, weights, and manually entered scores for this course."
            : confirmAction?.kind === "import"
              ? "Importing from Canvas will overwrite your current custom groups, weights, and manual scores."
              : confirmAction?.kind === "delete-group"
                ? confirmAction.itemCount > 0
                  ? `This will remove "${confirmAction.groupName}" and its ${confirmAction.itemCount} ${confirmAction.itemCount === 1 ? "item" : "items"} from your custom plan.`
                  : `This will remove the empty group "${confirmAction.groupName}" from your custom plan.`
                : ""
        }
        confirmLabel={
          confirmAction?.kind === "reset"
            ? "Reset plan"
            : confirmAction?.kind === "import"
              ? "Replace & import"
              : "Delete group"
        }
      />
    </div>
  );
};
