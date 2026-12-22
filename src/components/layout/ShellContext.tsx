import { createContext, useContext } from "react";
import type { SyncStatusEvent } from "@/types/canvas";

export interface ShellContextValue {
  sidebarCollapsed: boolean;
  primarySidebarCollapsed: boolean;
  courseSidebarCollapsed: boolean;
  mobileOpen: boolean;
  toggleSidebar: () => void;
  togglePrimarySidebar: () => void;
  toggleCourseSidebar: () => void;
  openMobileSidebar: () => void;
  syncStatus: SyncStatusEvent;
  handleManualSync: () => Promise<void>;
  /** Opens the rename/recolour dialog for the course in view. */
  customizeActiveCourse?: () => void;
}

const noop = () => {};
const noopAsync = async () => {};

export const ShellContext = createContext<ShellContextValue>({
  sidebarCollapsed: false,
  primarySidebarCollapsed: false,
  courseSidebarCollapsed: false,
  mobileOpen: false,
  toggleSidebar: noop,
  togglePrimarySidebar: noop,
  toggleCourseSidebar: noop,
  openMobileSidebar: noop,
  syncStatus: { syncing: false, last_sync_at: null, error: null },
  handleManualSync: noopAsync,
});

export function useShell() {
  return useContext(ShellContext);
}
