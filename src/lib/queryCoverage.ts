export interface QueryStatusInput {
  isLoading: boolean;
  isFetching?: boolean;
  isError: boolean;
  data: unknown;
  dataUpdatedAt?: number;
  label?: string;
  id?: string | number;
}

export type CoverageKind =
  | "pending"
  | "partial_loading"
  | "partial_error"
  | "error"
  | "stale_cached"
  | "filtered_empty"
  | "empty"
  | "complete";

export interface QueryCoverageResult {
  kind: CoverageKind;
  total: number;
  resolved: number;
  pending: number;
  failed: number;
  failedItems: Array<{ id?: string | number; label?: string }>;
  hasUsableData: boolean;
  oldestUpdatedAt: number | null;
  canShowAllClear: boolean;
}

export function evaluateQueryCoverage(
  queries: QueryStatusInput[],
  options: {
    rowCount: number;
    hasActiveFilter?: boolean;
    isOffline?: boolean;
    rootError?: boolean;
    rootLoading?: boolean;
  }
): QueryCoverageResult {
  const {
    rowCount,
    hasActiveFilter = false,
    isOffline = false,
    rootError = false,
    rootLoading = false,
  } = options;

  if (rootLoading) {
    return {
      kind: "pending",
      total: queries.length,
      resolved: 0,
      pending: Math.max(1, queries.length),
      failed: 0,
      failedItems: [],
      hasUsableData: false,
      oldestUpdatedAt: null,
      canShowAllClear: false,
    };
  }

  if (rootError && rowCount === 0) {
    return {
      kind: "error",
      total: Math.max(1, queries.length),
      resolved: 0,
      pending: 0,
      failed: Math.max(1, queries.length),
      failedItems: [{ label: "course list" }],
      hasUsableData: false,
      oldestUpdatedAt: null,
      canShowAllClear: false,
    };
  }

  const total = queries.length;
  let resolved = 0;
  let pending = 0;
  let failed = 0;
  const failedItems: Array<{ id?: string | number; label?: string }> = [];
  let oldestUpdatedAt: number | null = null;
  let hasAnyData = false;

  for (const q of queries) {
    const hasData = q.data !== undefined && q.data !== null;
    if (hasData) {
      hasAnyData = true;
      if (q.dataUpdatedAt && q.dataUpdatedAt > 0) {
        if (oldestUpdatedAt === null || q.dataUpdatedAt < oldestUpdatedAt) {
          oldestUpdatedAt = q.dataUpdatedAt;
        }
      }
    }
    if (q.isError) {
      failed += 1;
      failedItems.push({ id: q.id, label: q.label });
    } else if (q.isLoading && !hasData) {
      pending += 1;
    } else {
      resolved += 1;
    }
  }

  const hasUsableData = rowCount > 0 || (hasAnyData && resolved > 0);

  if (total === 0) {
    return {
      kind: hasActiveFilter ? "filtered_empty" : "empty",
      total: 0,
      resolved: 0,
      pending: 0,
      failed: 0,
      failedItems: [],
      hasUsableData: false,
      oldestUpdatedAt: null,
      canShowAllClear: !rootError && !isOffline,
    };
  }

  if (failed === total && !hasAnyData) {
    return {
      kind: "error",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData: false,
      oldestUpdatedAt,
      canShowAllClear: false,
    };
  }

  if (pending > 0 && !hasAnyData) {
    return {
      kind: "pending",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData: false,
      oldestUpdatedAt,
      canShowAllClear: false,
    };
  }

  if (pending > 0 && hasAnyData) {
    return {
      kind: "partial_loading",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData,
      oldestUpdatedAt,
      canShowAllClear: false,
    };
  }

  if (failed > 0 && hasAnyData) {
    return {
      kind: "partial_error",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData,
      oldestUpdatedAt,
      canShowAllClear: false,
    };
  }

  if (isOffline && hasAnyData) {
    return {
      kind: "stale_cached",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData,
      oldestUpdatedAt,
      canShowAllClear: false,
    };
  }

  if (rowCount === 0) {
    return {
      kind: hasActiveFilter ? "filtered_empty" : "empty",
      total,
      resolved,
      pending,
      failed,
      failedItems,
      hasUsableData,
      oldestUpdatedAt,
      canShowAllClear: !hasActiveFilter,
    };
  }

  return {
    kind: "complete",
    total,
    resolved,
    pending,
    failed,
    failedItems,
    hasUsableData,
    oldestUpdatedAt,
    canShowAllClear: true,
  };
}
