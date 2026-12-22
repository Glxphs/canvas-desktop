import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bell,
  CalendarDays,
  Clock,
  Copy,
  Inbox,
  LayoutDashboard,
  LogIn,
  Minus,
  Plus,
  RotateCcw,
  Settings,
  Square,
  X,
} from "lucide-react";
import type {
  WorkspaceTab,
  WorkspaceTabKind,
  WorkspaceTabMeta,
} from "@/lib/workspaceTabs";
import { resolveWorkspaceTabMeta } from "@/lib/workspaceTabs";
import { notifApi } from "@/lib/canvasApi";
import { hasActivePendingWork } from "@/hooks/usePendingWork";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { CourseGlyph } from "@/components/common/LinearGlyphs";
import { CanvasMark } from "./CanvasMark";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface DisplayWorkspaceTab extends WorkspaceTab {
  meta?: WorkspaceTabMeta;
}

interface WindowTitleBarProps {
  tabs?: DisplayWorkspaceTab[];
  activeTabId?: string;
  canReopenClosed?: boolean;
  onSelectTab?: (tabId: string) => void;
  onCreateTab?: () => void;
  onCloseTab?: (tabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
  onCloseOtherTabs?: (tabId: string) => void;
  onCloseTabsToRight?: (tabId: string) => void;
  onReopenClosedTab?: () => void;
  onReorderTabs?: (fromId: string, toId: string) => void;
}

function renderTabGlyph(meta: WorkspaceTabMeta): React.ReactNode {
  if (meta.kind === "course") {
    return (
      <CourseGlyph
        code={meta.courseCode}
        name={meta.courseName}
        color={meta.courseColor ?? "#1f3fa8"}
        size={14}
      />
    );
  }
  const iconProps = {
    size: 13,
    strokeWidth: 1.8,
    className: "workspace-tab-icon",
    "aria-hidden": true as const,
  };
  const icons: Record<Exclude<WorkspaceTabKind, "course">, React.ReactNode> = {
    home: <LayoutDashboard {...iconProps} />,
    deadlines: <Clock {...iconProps} />,
    calendar: <CalendarDays {...iconProps} />,
    inbox: <Inbox {...iconProps} />,
    notifications: <Bell {...iconProps} />,
    settings: <Settings {...iconProps} />,
    login: <LogIn {...iconProps} />,
  };
  return icons[meta.kind];
}

export const WindowTitleBar: React.FC<WindowTitleBarProps> = ({
  tabs = [],
  activeTabId,
  canReopenClosed = false,
  onSelectTab,
  onCreateTab,
  onCloseTab,
  onDuplicateTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onReopenClosedTab,
  onReorderTabs,
}) => {
  const [maximized, setMaximized] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    tabId: string;
    side: "before" | "after";
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  const stripRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasActivePendingWork()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    let active = true;

    const syncMaximized = () => {
      win
        .isMaximized()
        .then((v) => {
          if (active) setMaximized(v);
        })
        .catch(() => {});
    };

    syncMaximized();
    const unlistenPromise = win.onResized(syncMaximized);
    return () => {
      active = false;
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  // Keep active tab scrolled into view when tabs overflow
  useEffect(() => {
    if (!activeTabId || !stripRef.current) return;
    const activeEl = stripRef.current.querySelector<HTMLElement>(
      `[data-tab-id="${CSS.escape(activeTabId)}"]`,
    );
    activeEl?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [activeTabId, tabs.length]);

  // Dismiss tab context menu on Escape or outside pointer
  useEffect(() => {
    if (!contextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [contextMenu]);

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    if (!isTauriRuntime()) return;
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = async () => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    if (hasActivePendingWork()) {
      let hidesToTray = false;
      if (win.label === "main") {
        try {
          const settings = await notifApi.getSettings();
          hidesToTray = Boolean(settings.minimize_to_tray);
        } catch {
          hidesToTray = false;
        }
      }
      if (!hidesToTray) {
        setConfirmCloseOpen(true);
        return;
      }
    }
    win.close().catch(() => {});
  };

  const handleDragMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || !isTauriRuntime()) return;
    if (e.detail === 2) {
      handleToggleMaximize();
      return;
    }
    getCurrentWindow().startDragging().catch(() => {});
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (tabs.length <= 1) return;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const targetTab = tabs[nextIndex];
    if (!targetTab) return;
    onSelectTab?.(targetTab.id);
    const btn = stripRef.current?.querySelector<HTMLButtonElement>(
      `[data-tab-id="${CSS.escape(targetTab.id)}"] .workspace-tab-select`,
    );
    btn?.focus();
  };

  const menuTabIndex = contextMenu
    ? tabs.findIndex((t) => t.id === contextMenu.tabId)
    : -1;
  const menuTab = menuTabIndex >= 0 ? tabs[menuTabIndex] : null;
  const canCloseTabs = tabs.length > 1;
  const canCloseRight = menuTabIndex >= 0 && menuTabIndex < tabs.length - 1;

  return (
    <>
      <div className="window-titlebar" data-tauri-drag-region>
        <div
          className="window-titlebar-brand"
          data-tauri-drag-region
          onMouseDown={handleDragMouseDown}
          title="Canvas Desktop"
        >
          <CanvasMark size={16} />
          <span className="window-titlebar-wordmark">Canvas Desktop</span>
        </div>

        {tabs.length > 0 ? (
          <div className="workspace-tab-bar">
            <div
              ref={stripRef}
              className="workspace-tab-strip"
              role="tablist"
              aria-label="Workspace tabs"
              onWheel={(e) => {
                const strip = stripRef.current;
                if (!strip || strip.scrollWidth <= strip.clientWidth) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  e.preventDefault();
                  strip.scrollLeft += e.deltaY;
                }
              }}
            >
              {tabs.map((tab, index) => {
                const active = tab.id === activeTabId;
                const nextActive = tabs[index + 1]?.id === activeTabId;
                const meta = tab.meta ?? resolveWorkspaceTabMeta(tab.path);
                const dropSide =
                  dropTarget?.tabId === tab.id ? dropTarget.side : undefined;

                return (
                  <div
                    key={tab.id}
                    data-tab-id={tab.id}
                    data-drop-side={dropSide}
                    draggable={tabs.length > 1 && Boolean(onReorderTabs)}
                    className={[
                      "workspace-tab",
                      active ? "is-active" : "",
                      nextActive ? "before-active" : "",
                      dragTabId === tab.id ? "is-dragging" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    role="presentation"
                    onMouseDown={(event) => {
                      if (event.button === 1 && canCloseTabs) {
                        event.preventDefault();
                        onCloseTab?.(tab.id);
                      }
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      const clampedX = Math.min(event.clientX, window.innerWidth - 216);
                      setContextMenu({
                        tabId: tab.id,
                        x: Math.max(8, clampedX),
                        y: Math.max(36, event.clientY),
                      });
                    }}
                    onDragStart={(event) => {
                      setDragTabId(tab.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", tab.id);
                    }}
                    onDragOver={(event) => {
                      if (!dragTabId || dragTabId === tab.id) return;
                      event.preventDefault();
                      const rect = event.currentTarget.getBoundingClientRect();
                      const side =
                        event.clientX < rect.left + rect.width / 2
                          ? "before"
                          : "after";
                      setDropTarget({ tabId: tab.id, side });
                    }}
                    onDragLeave={() => {
                      setDropTarget((cur) => (cur?.tabId === tab.id ? null : cur));
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragTabId && dragTabId !== tab.id) {
                        onReorderTabs?.(dragTabId, tab.id);
                      }
                      setDragTabId(null);
                      setDropTarget(null);
                    }}
                    onDragEnd={() => {
                      setDragTabId(null);
                      setDropTarget(null);
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-controls="workspace-active-panel"
                      className="workspace-tab-select"
                      onClick={() => onSelectTab?.(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, index)}
                      title={meta.tooltip}
                    >
                      <span className="workspace-tab-glyph">
                        {renderTabGlyph(meta)}
                      </span>
                      <span className="workspace-tab-label">
                        {meta.prefix ? (
                          <>
                            <span className="workspace-tab-prefix">
                              {meta.prefix}
                            </span>
                            <span className="workspace-tab-sep" aria-hidden="true">
                              ·
                            </span>
                            <span className="workspace-tab-detail">
                              {meta.detail}
                            </span>
                          </>
                        ) : (
                          <span className="workspace-tab-detail">
                            {meta.detail}
                          </span>
                        )}
                      </span>
                    </button>
                    {canCloseTabs && (
                      <button
                        type="button"
                        className="workspace-tab-close"
                        aria-label={`Close ${meta.title} tab`}
                        title={`Close ${meta.title} (Ctrl+W)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab?.(tab.id);
                        }}
                      >
                        <X size={11.5} strokeWidth={1.9} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="workspace-new-tab"
              onClick={onCreateTab}
              aria-label="New tab"
              title="New tab (Ctrl+T)"
            >
              <Plus size={14} strokeWidth={1.85} />
            </button>
          </div>
        ) : null}

        <div
          className="window-titlebar-drag"
          data-tauri-drag-region
          onMouseDown={handleDragMouseDown}
        />

        <div className="window-controls">
          <button
            type="button"
            className="win-btn"
            onClick={handleMinimize}
            aria-label="Minimize window"
            title="Minimize"
          >
            <Minus size={13} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="win-btn"
            onClick={handleToggleMaximize}
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={maximized ? "Restore" : "Maximize"}
          >
            {maximized ? (
              <Copy size={11} strokeWidth={1.8} className="scale-x-[-1]" />
            ) : (
              <Square size={10.5} strokeWidth={1.8} />
            )}
          </button>
          <button
            type="button"
            className="win-btn win-btn-close"
            onClick={handleClose}
            aria-label="Close window"
            title="Close"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {contextMenu && menuTab && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Tab actions"
          className="linear-menu fixed z-[90] w-[204px] p-1 text-[12px]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            className="nav-item"
            onClick={() => {
              setContextMenu(null);
              onDuplicateTab?.(menuTab.id);
            }}
          >
            <Copy size={13} />
            <span className="flex-1 text-left">Duplicate tab</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canCloseTabs}
            className="nav-item disabled:opacity-40"
            onClick={() => {
              setContextMenu(null);
              onCloseTab?.(menuTab.id);
            }}
          >
            <X size={13} />
            <span className="flex-1 text-left">Close tab</span>
            <kbd className="linear-kbd text-[11px]">Ctrl W</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canCloseTabs}
            className="nav-item disabled:opacity-40"
            onClick={() => {
              setContextMenu(null);
              onCloseOtherTabs?.(menuTab.id);
            }}
          >
            <span className="w-[13px]" aria-hidden="true" />
            <span className="flex-1 text-left">Close other tabs</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canCloseRight}
            className="nav-item disabled:opacity-40"
            onClick={() => {
              setContextMenu(null);
              onCloseTabsToRight?.(menuTab.id);
            }}
          >
            <span className="w-[13px]" aria-hidden="true" />
            <span className="flex-1 text-left">Close tabs to right</span>
          </button>
          <div className="my-1 border-t border-canvas-border" />
          <button
            type="button"
            role="menuitem"
            disabled={!canReopenClosed}
            className="nav-item disabled:opacity-40"
            onClick={() => {
              setContextMenu(null);
              onReopenClosedTab?.();
            }}
          >
            <RotateCcw size={13} />
            <span className="flex-1 text-left">Reopen closed</span>
            <kbd className="linear-kbd text-[11px]">Ctrl ⇧ T</kbd>
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmCloseOpen}
        onCancel={() => setConfirmCloseOpen(false)}
        onConfirm={() => {
          setConfirmCloseOpen(false);
          if (isTauriRuntime()) {
            getCurrentWindow().close().catch(() => {});
          }
        }}
        title="Close window with unsaved work?"
        description="You have unsaved changes or an active quiz attempt in this window. Closing now may lose them."
        confirmLabel="Close anyway"
        cancelLabel="Stay open"
        destructive
      />
    </>
  );
};
