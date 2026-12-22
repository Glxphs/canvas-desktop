import { describe, expect, it } from "vitest";
import { evaluateQueryCoverage } from "@/lib/queryCoverage";

describe("evaluateQueryCoverage", () => {
  it("reports pending when all required queries are loading with no data", () => {
    const res = evaluateQueryCoverage(
      [
        { isLoading: true, isError: false, data: undefined },
        { isLoading: true, isError: false, data: undefined },
      ],
      { rowCount: 0 }
    );
    expect(res.kind).toBe("pending");
    expect(res.canShowAllClear).toBe(false);
  });

  it("reports partial_loading when some data resolved and some is still pending", () => {
    const res = evaluateQueryCoverage(
      [
        { isLoading: false, isError: false, data: [{ id: 1 }] },
        { isLoading: true, isError: false, data: undefined },
      ],
      { rowCount: 1 }
    );
    expect(res.kind).toBe("partial_loading");
    expect(res.resolved).toBe(1);
    expect(res.pending).toBe(1);
    expect(res.canShowAllClear).toBe(false);
  });

  it("reports partial_error when 2 of 10 courses fail and never grants all-clear", () => {
    const queries = Array.from({ length: 10 }, (_, idx) => ({
      isLoading: false,
      isError: idx < 2,
      data: idx < 2 ? undefined : [],
      id: 101 + idx,
      label: `C${idx}`,
    }));
    const res = evaluateQueryCoverage(queries, { rowCount: 0 });
    expect(res.kind).toBe("partial_error");
    expect(res.resolved).toBe(8);
    expect(res.failed).toBe(2);
    expect(res.canShowAllClear).toBe(false);
  });

  it("reports error when all queries fail with no usable data", () => {
    const res = evaluateQueryCoverage(
      [
        { isLoading: false, isError: true, data: undefined },
        { isLoading: false, isError: true, data: undefined },
      ],
      { rowCount: 0 }
    );
    expect(res.kind).toBe("error");
    expect(res.canShowAllClear).toBe(false);
  });

  it("reports stale_cached when offline with cached data", () => {
    const res = evaluateQueryCoverage(
      [{ isLoading: false, isError: false, data: [], dataUpdatedAt: 1000 }],
      { rowCount: 0, isOffline: true }
    );
    expect(res.kind).toBe("stale_cached");
    expect(res.canShowAllClear).toBe(false);
  });

  it("distinguishes filtered_empty from genuine unfiltered empty", () => {
    const filtered = evaluateQueryCoverage(
      [{ isLoading: false, isError: false, data: [] }],
      { rowCount: 0, hasActiveFilter: true }
    );
    expect(filtered.kind).toBe("filtered_empty");
    expect(filtered.canShowAllClear).toBe(false);

    const empty = evaluateQueryCoverage(
      [{ isLoading: false, isError: false, data: [] }],
      { rowCount: 0, hasActiveFilter: false }
    );
    expect(empty.kind).toBe("empty");
    expect(empty.canShowAllClear).toBe(true);
  });
});
