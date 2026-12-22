import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, RefreshCw, Trash2 } from "lucide-react";
import {
  NOTIFICATIONS_LIMIT,
  NOTIFICATIONS_QUERY_KEY,
  notifApi,
} from "@/lib/canvasApi";
import { formatRelative } from "@/lib/format";
import { isCourseHidden, isGradeHidden } from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { LabelPill } from "@/components/common/LinearGlyphs";
import { PageHeader } from "@/components/layout/PageHeader";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import {
  EmptyState,
  ErrorBanner,
  InlineFeedback,
  ListSkeleton,
} from "@/components/common/StateViews";

const CATEGORIES = [
  { id: "all", label: "All", color: "var(--text-3)" },
  { id: "grades", label: "Grades", color: "var(--label-teal)" },
  { id: "announcements", label: "Announcements", color: "var(--label-blue)" },
  { id: "assignments", label: "Assignments", color: "var(--label-purple)" },
  { id: "deadlines", label: "Deadlines", color: "var(--label-amber)" },
  { id: "inbox", label: "Inbox", color: "var(--label-pink)" },
];

function catColor(cat: string) {
  return CATEGORIES.find((c) => c.id === cat)?.color ?? "var(--text-3)";
}

export const NotificationsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const privacy = useAppStore((s) => s.privacy);
  const hideGrade = isGradeHidden(privacy);
  const hideCourse = isCourseHidden(privacy);

  const [filter, setFilter] = useState("all");
  const [confirmClearAccountId, setConfirmClearAccountId] = useState<string | null>(null);
  const [confirmMarkAllAccountId, setConfirmMarkAllAccountId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Cancel any open confirmation dialog immediately if the active account changes
  useEffect(() => {
    setConfirmClearAccountId(null);
    setConfirmMarkAllAccountId(null);
    setActionError(null);
  }, [accountId]);

  const notifQ = useQuery({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: () => notifApi.list(NOTIFICATIONS_LIMIT),
  });

  const pollMutation = useMutation({
    retry: false,
    mutationFn: () => notifApi.pollNow(),
    onSuccess: () => {
      setActionError(null);
      setStatusMessage("Checked for new notifications.");
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (err) => {
      setStatusMessage(null);
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const markAllMutation = useMutation({
    retry: false,
    mutationFn: (expectedAccountId: string) => notifApi.markAllRead(expectedAccountId),
    onSuccess: () => {
      setConfirmMarkAllAccountId(null);
      setActionError(null);
      setStatusMessage("Marked all notifications for this account as read.");
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const clearMutation = useMutation({
    retry: false,
    mutationFn: (expectedAccountId: string) => notifApi.clearAll(expectedAccountId),
    onSuccess: () => {
      setConfirmClearAccountId(null);
      setActionError(null);
      setStatusMessage("Cleared all notifications for this account.");
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const allItems = notifQ.data ?? [];
  const items = allItems.filter((n) => filter === "all" || n.category === filter);
  const allUnreadCount = allItems.filter((n) => !n.read).length;
  const unreadCount = items.filter((n) => !n.read).length;
  const activeCatLabel =
    CATEGORIES.find((c) => c.id === filter)?.label ?? filter;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Notifications"
        tabs={
          <SegmentedTabs
            ariaLabel="Notification category"
            className="notifications-cat-tabs"
            value={filter}
            onChange={setFilter}
            items={CATEGORIES.map((c) => ({ id: c.id, label: c.label }))}
          />
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => pollMutation.mutate()}
              disabled={pollMutation.isPending}
              className="linear-ghost-btn"
            >
              <RefreshCw
                size={13}
                className={pollMutation.isPending ? "animate-spin" : ""}
              />
              <span className="btn-label">
                {pollMutation.isPending ? "Checking…" : "Check now"}
              </span>
            </button>
            <button
              type="button"
              disabled={!accountId || allUnreadCount === 0 || markAllMutation.isPending}
              onClick={() => {
                setActionError(null);
                if (accountId) setConfirmMarkAllAccountId(accountId);
              }}
              className="linear-ghost-btn"
            >
              <CheckCheck size={14} />
              <span className="btn-label">Mark all read</span>
            </button>
            <button
              type="button"
              disabled={!accountId || allItems.length === 0 || clearMutation.isPending}
              onClick={() => {
                setActionError(null);
                if (accountId) setConfirmClearAccountId(accountId);
              }}
              className="linear-ghost-btn hover:text-[var(--status-urgent-text,var(--status-urgent))]"
            >
              <Trash2 size={13} />
              <span className="btn-label">Clear all notifications</span>
            </button>
          </>
        }
      />

      <div className="linear-fstrip">
        <select
          aria-label="Filter notifications by category"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="linear-input notifications-cat-select py-0.5 text-[12px]"
        >
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <span className="tabular-nums">
          {items.length} {items.length === 1 ? "notification" : "notifications"}
        </span>
        {unreadCount > 0 && (
          <>
            <span>·</span>
            <span className="text-[var(--accent-text)] tabular-nums">
              {unreadCount} unread
            </span>
          </>
        )}
      </div>

      {(actionError || statusMessage) && (
        <div className="border-b border-canvas-border px-4 py-2">
          {actionError ? (
            <InlineFeedback
              status="error"
              message={actionError}
              onDismiss={() => setActionError(null)}
            />
          ) : (
            <InlineFeedback
              status="success"
              message={statusMessage}
              onDismiss={() => setStatusMessage(null)}
            />
          )}
        </div>
      )}

      <div className="route-scroll">
        {notifQ.isLoading ? (
          <ListSkeleton rows={7} />
        ) : notifQ.isError ? (
          <div className="p-6">
            <ErrorBanner error={notifQ.error} onRetry={() => notifQ.refetch()} />
          </div>
        ) : allItems.length === 0 ? (
          <EmptyState
            icon={<Bell size={28} />}
            title="You're all caught up"
            description="New grade updates, announcements, deadlines, and inbox messages will show up here."
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell size={28} />}
            title={`No ${activeCatLabel.toLowerCase()} notifications`}
            description="No notifications match the selected category filter."
            action={
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="linear-ghost-btn bordered"
              >
                Show all categories
              </button>
            }
          />
        ) : (
          <div>
            {items.map((n) => {
              const redactGrade = hideGrade && n.category === "grades";
              const redactCourse = hideCourse && Boolean(n.course_id);
              const displayTitle = redactGrade
                ? "Grade update"
                : redactCourse
                  ? "Course notification"
                  : n.title;
              const displayBody = redactGrade
                ? "Open Grades to view this update."
                : n.body;

              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={async () => {
                    try {
                      if (!n.read) {
                        await notifApi.markRead(n.id);
                        queryClient.invalidateQueries({ queryKey: ["notifications"] });
                      }
                      if (n.deep_link) navigate(n.deep_link);
                    } catch (err) {
                      setActionError(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className={`linear-row min-h-[54px] items-start py-3 ${
                    n.read ? "" : "bg-[var(--bg-selected)]/40"
                  }`}
                >
                  <span className="mt-1.5 flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                    {!n.read && (
                      <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[13.5px] font-medium ${
                        n.read ? "text-canvas-secondary" : "text-canvas-text"
                      }`}
                    >
                      {displayTitle}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[12.5px] text-canvas-secondary">
                      {displayBody}
                    </p>
                  </div>
                  <div className="r-right mt-0.5">
                    <div className="r-pills">
                      <LabelPill
                        color={catColor(n.category)}
                        label={n.category}
                        className="capitalize"
                      />
                    </div>
                    <span className="r-date min-w-[74px]">
                      {formatRelative(n.created_at)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Confirm Clear All Notifications */}
      <ConfirmDialog
        open={confirmClearAccountId !== null}
        onCancel={() => {
          setConfirmClearAccountId(null);
          setActionError(null);
        }}
        onConfirm={() => {
          if (confirmClearAccountId) clearMutation.mutate(confirmClearAccountId);
        }}
        title="Clear all notifications?"
        description={
          filter !== "all"
            ? `This permanently deletes ALL notifications across every category for the active account — not only ${activeCatLabel}. This action cannot be undone.`
            : "This permanently deletes all notifications for the active account. This action cannot be undone."
        }
        confirmLabel="Clear all notifications"
        cancelLabel="Cancel"
        destructive
        pending={clearMutation.isPending}
        error={actionError}
      />

      {/* Confirm Mark All Read */}
      <ConfirmDialog
        open={confirmMarkAllAccountId !== null}
        onCancel={() => {
          setConfirmMarkAllAccountId(null);
          setActionError(null);
        }}
        onConfirm={() => {
          if (confirmMarkAllAccountId) markAllMutation.mutate(confirmMarkAllAccountId);
        }}
        title="Mark all notifications read?"
        description={
          filter !== "all"
            ? `This marks ALL notifications across every category for the active account as read — not only ${activeCatLabel}.`
            : "This marks all notifications for the active account as read."
        }
        confirmLabel="Mark all read"
        cancelLabel="Cancel"
        pending={markAllMutation.isPending}
        error={actionError}
      />
    </div>
  );
};
