import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Calendar,
  Bell,
  Inbox,
  LayoutDashboard,
  Search,
  Settings,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { useAppStore } from "@/store/useAppStore";

interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  route: string;
  icon: React.ReactNode;
}

export const CommandPalette: React.FC = () => {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const { data: courses = [] } = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
    enabled: open,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useAppStore.getState().commandPaletteOpen);
      } else if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const base: CommandItem[] = [
      { id: "dash", label: "Dashboard", subtitle: "Courses & To-Do", route: "/", icon: <LayoutDashboard size={16} /> },
      { id: "cal", label: "Calendar", subtitle: "Events & deadlines", route: "/calendar", icon: <Calendar size={16} /> },
      { id: "inbox", label: "Inbox", subtitle: "Conversations", route: "/inbox", icon: <Inbox size={16} /> },
      { id: "notif", label: "Notifications", subtitle: "Grade & announcement alerts", route: "/notifications", icon: <Bell size={16} /> },
      { id: "settings", label: "Settings", subtitle: "Accounts, polling & theme", route: "/settings", icon: <Settings size={16} /> },
    ];
    for (const c of courses) {
      base.push({
        id: `c-${c.id}`,
        label: c.name,
        subtitle: c.course_code,
        route: `/courses/${c.id}`,
        icon: <BookOpen size={16} />,
      });
      base.push({
        id: `cg-${c.id}`,
        label: `${c.course_code ?? c.name} — Grades`,
        subtitle: "Gradebook & What-If Calculator",
        route: `/courses/${c.id}/grades`,
        icon: <BookOpen size={16} />,
      });
      base.push({
        id: `ca-${c.id}`,
        label: `${c.course_code ?? c.name} — Assignments`,
        subtitle: "Assignments & Submissions",
        route: `/courses/${c.id}/assignments`,
        icon: <BookOpen size={16} />,
      });
    }
    const q = query.trim().toLowerCase();
    if (!q) return base.slice(0, 14);
    return base
      .filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          (i.subtitle?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 20);
  }, [courses, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-24 backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-canvas-border px-4 py-3">
          <Search size={18} className="text-canvas-muted" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a course, grades, assignments, calendar..."
            className="w-full bg-transparent text-sm text-canvas-text outline-none placeholder:text-canvas-muted"
          />
          <kbd className="rounded bg-canvas-surface-alt px-1.5 py-0.5 text-[10px] text-canvas-muted">
            ESC
          </kbd>
        </div>
        <div className="max-h-80 overflow-y-auto py-1.5">
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-canvas-muted">
              No matching commands or courses
            </p>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  navigate(item.route);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-canvas-surface-alt"
              >
                <span className="text-canvas-muted">{item.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-canvas-text">
                    {item.label}
                  </div>
                  {item.subtitle && (
                    <div className="truncate text-xs text-canvas-muted">
                      {item.subtitle}
                    </div>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
