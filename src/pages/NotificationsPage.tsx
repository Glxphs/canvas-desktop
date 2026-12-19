import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CalendarClock,
  CheckCheck,
  ClipboardList,
  GraduationCap,
  Inbox,
  Megaphone,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { notifApi } from "@/lib/canvasApi";
import { formatRelative } from "@/lib/format";
import { EmptyState, Spinner } from "@/components/common/StateViews";

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "grades", label: "Grades" },
  { id: "announcements", label: "Announcements" },
  { id: "assignments", label: "Assignments" },
  { id: "deadlines", label: "Deadlines" },
  { id: "inbox", label: "Inbox" },
];

function catIcon(cat: string) {
  switch (cat) {
    case "grades":
      return <GraduationCap size={17} className="text-emerald-600" />;
    case "announcements":
      return <Megaphone size={17} className="text-blue-600" />;
    case "assignments":
      return <ClipboardList size={17} className="text-purple-600" />;
    case "deadlines":
      return <CalendarClock size={17} className="text-amber-600" />;
    case "inbox":
      return <Inbox size={17} className="text-cyan-600" />;
    default:
      return <Bell size={17} className="text-canvas-muted" />;
  }
}

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("all");

  const notifQ = useQuery({
    queryKey: ["notifications"],
    queryFn: () => notifApi.list(200),
  });

  const pollMutation = useMutation({
    mutationFn: () => notifApi.pollNow(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const markAllMutation = useMutation({
    mutationFn: () => notifApi.markAllRead(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const clearMutation = useMutation({
    mutationFn: () => notifApi.clearAll(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const items = (notifQ.data ?? []).filter(
    (n) => filter === "all" || n.category === filter
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
          <p className="text-xs text-canvas-muted">
            Automatic background alerts for grade changes, announcements, deadlines, and messages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => pollMutation.mutate()}
            disabled={pollMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border bg-canvas-surface px-3 py-1.5 text-xs font-semibold hover:bg-canvas-surface-alt disabled:opacity-60"
          >
            <RefreshCw size={13} className={pollMutation.isPending ? "animate-spin" : ""} />
            Check Now
          </button>
          <button
            onClick={() => markAllMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border bg-canvas-surface px-3 py-1.5 text-xs font-medium hover:bg-canvas-surface-alt"
          >
            <CheckCheck size={13} /> Mark all read
          </button>
          <button
            onClick={() => clearMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border bg-canvas-surface px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
          >
            <Trash2 size={13} /> Clear
          </button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            onClick={() => setFilter(c.id)}
            className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
              filter === c.id
                ? "bg-canvas-primary text-white"
                : "border border-canvas-border bg-canvas-surface text-canvas-muted hover:text-canvas-text"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {notifQ.isLoading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell size={32} />}
          title="You're all caught up"
          description="New grade updates, announcements, upcoming deadlines, and inbox messages will show up here and as Windows toast notifications."
        />
      ) : (
        <div className="divide-y divide-canvas-border overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
          {items.map((n) => (
            <button
              key={n.id}
              onClick={async () => {
                if (!n.read) {
                  await notifApi.markRead(n.id);
                  queryClient.invalidateQueries({ queryKey: ["notifications"] });
                }
                if (n.deep_link) navigate(n.deep_link);
              }}
              className={`flex w-full items-start gap-3.5 px-5 py-3.5 text-left transition hover:bg-canvas-surface-alt ${
                n.read ? "opacity-75" : "bg-canvas-primary/[0.03]"
              }`}
            >
              <div className="mt-0.5 shrink-0">{catIcon(n.category)}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {!n.read && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-canvas-primary" />
                  )}
                  <span className="text-sm font-semibold">{n.title}</span>
                </div>
                <p className="mt-0.5 text-xs text-canvas-text">{n.body}</p>
                <div className="mt-1 text-[11px] text-canvas-muted">
                  {formatRelative(n.created_at)}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
