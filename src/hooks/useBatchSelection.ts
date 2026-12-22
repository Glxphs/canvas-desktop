import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export function useBatchSelection<K extends string | number, M>(
  scopeKey: string,
  visibleItems: Array<{ id: K; meta: M; selectable?: boolean }>
) {
  const [selectedMap, setSelectedMap] = useState<Map<K, M>>(() => new Map());
  const anchorIdRef = useRef<K | null>(null);
  const prevScopeRef = useRef(scopeKey);

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setSelectedMap(new Map());
      anchorIdRef.current = null;
    }
  }, [scopeKey]);

  const selectableVisible = useMemo(
    () => visibleItems.filter((item) => item.selectable !== false),
    [visibleItems]
  );

  // Reset shift-range anchor whenever the visible ordering changes
  const visibleOrderKey = useMemo(
    () => selectableVisible.map((i) => String(i.id)).join(","),
    [selectableVisible]
  );
  useEffect(() => {
    anchorIdRef.current = null;
  }, [visibleOrderKey]);

  const toggleItem = useCallback(
    (id: K, meta: M, shiftKey = false) => {
      setSelectedMap((prev) => {
        const next = new Map(prev);
        if (shiftKey && anchorIdRef.current !== null) {
          const orderedIds = selectableVisible.map((item) => item.id);
          const a = orderedIds.indexOf(anchorIdRef.current);
          const b = orderedIds.indexOf(id);
          if (a !== -1 && b !== -1) {
            const [start, end] = a < b ? [a, b] : [b, a];
            const shouldSelect = !prev.has(id);
            for (let i = start; i <= end; i++) {
              const target = selectableVisible[i];
              if (shouldSelect) next.set(target.id, target.meta);
              else next.delete(target.id);
            }
            anchorIdRef.current = id;
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.set(id, meta);
        anchorIdRef.current = id;
        return next;
      });
    },
    [selectableVisible]
  );

  const selectVisible = useCallback(() => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const item of selectableVisible) {
        next.set(item.id, item.meta);
      }
      return next;
    });
  }, [selectableVisible]);

  const clearVisible = useCallback(() => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const item of selectableVisible) {
        next.delete(item.id);
      }
      return next;
    });
  }, [selectableVisible]);

  const removeItem = useCallback((id: K) => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setSelectedMap(new Map());
    anchorIdRef.current = null;
  }, []);

  const visibleIdSet = useMemo(
    () => new Set(selectableVisible.map((i) => i.id)),
    [selectableVisible]
  );

  const visibleSelectedCount = useMemo(() => {
    let count = 0;
    for (const id of selectedMap.keys()) {
      if (visibleIdSet.has(id)) count += 1;
    }
    return count;
  }, [selectedMap, visibleIdSet]);

  const totalSelectedCount = selectedMap.size;
  const hiddenSelectedCount = Math.max(0, totalSelectedCount - visibleSelectedCount);

  const allVisibleSelected =
    selectableVisible.length > 0 && visibleSelectedCount === selectableVisible.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && !allVisibleSelected;

  const selectedEntries = useMemo(
    () => Array.from(selectedMap.entries()).map(([id, meta]) => ({ id, meta })),
    [selectedMap]
  );

  return {
    selectedMap,
    selectedEntries,
    totalSelectedCount,
    visibleSelectedCount,
    hiddenSelectedCount,
    allVisibleSelected,
    someVisibleSelected,
    toggleItem,
    selectVisible,
    clearVisible,
    removeItem,
    clearAll,
  };
}

export function deduplicateFilename(fileName: string, usedNames: Set<string>): string {
  const lower = fileName.toLowerCase();
  if (!usedNames.has(lower)) {
    usedNames.add(lower);
    return fileName;
  }
  const dotIdx = fileName.lastIndexOf(".");
  const base = dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
  const ext = dotIdx > 0 ? fileName.slice(dotIdx) : "";
  let n = 2;
  while (usedNames.has(`${base} (${n})${ext}`.toLowerCase())) {
    n += 1;
  }
  const candidate = `${base} (${n})${ext}`;
  usedNames.add(candidate.toLowerCase());
  return candidate;
}
