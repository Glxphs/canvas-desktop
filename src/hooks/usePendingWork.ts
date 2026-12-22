import { useEffect } from "react";

export interface PendingWorkEntry {
  id: string;
  label: string;
  isDirty: boolean;
  onSave?: () => Promise<boolean> | boolean;
  onDiscard?: () => void;
}

const registry = new Map<string, PendingWorkEntry>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

export function subscribePendingWork(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActivePendingWork(): PendingWorkEntry[] {
  return Array.from(registry.values()).filter((e) => e.isDirty);
}

export function hasActivePendingWork(): boolean {
  for (const e of registry.values()) {
    if (e.isDirty) return true;
  }
  return false;
}

export function usePendingWork(entry: PendingWorkEntry): void {
  const { id, label, isDirty, onSave, onDiscard } = entry;
  useEffect(() => {
    if (isDirty) {
      registry.set(id, { id, label, isDirty, onSave, onDiscard });
    } else {
      registry.delete(id);
    }
    notify();
    return () => {
      registry.delete(id);
      notify();
    };
  }, [id, isDirty, label, onDiscard, onSave]);
}
