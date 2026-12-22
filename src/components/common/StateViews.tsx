import React from "react";
import { AlertCircle, Loader2 } from "lucide-react";

export const Spinner: React.FC<{ label?: string; className?: string }> = ({
  label,
  className = "",
}) => (
  <div
    role="status"
    className={`flex items-center justify-center gap-2 py-10 text-canvas-muted ${className}`}
  >
    <Loader2 className="h-4 w-4 animate-spin text-canvas-primary" />
    {label && <span className="text-[13px]">{label}</span>}
  </div>
);

export const ListSkeleton: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <div role="status" aria-label="Loading" className="divide-y divide-canvas-border">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex h-11 items-center gap-3 px-4">
        <div className="skeleton h-4 w-4 shrink-0 rounded" />
        <div
          className="skeleton h-3.5 rounded"
          style={{ width: `${36 + ((i * 19) % 36)}%` }}
        />
        <div className="skeleton ml-auto hidden h-5 w-16 rounded-full sm:block" />
        <div className="skeleton h-3 w-12 rounded" />
      </div>
    ))}
  </div>
);

export const CourseGridSkeleton: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div
    role="status"
    aria-label="Loading courses"
    className="overview-card-grid"
  >
    {Array.from({ length: count }, (_, i) => (
      <div
        key={i}
        className="flex flex-col overflow-hidden rounded-[8px] border border-canvas-border bg-[var(--bg-surface)]"
      >
        <div className="p-3.5">
          <div className="flex items-center gap-2">
            <div className="skeleton h-5 w-5 rounded-[5px]" />
            <div className="skeleton h-3 w-20 rounded" />
            <div className="skeleton ml-auto h-4 w-12 rounded" />
          </div>
          <div
            className="skeleton mt-3 h-4 rounded"
            style={{ width: `${72 + ((i * 11) % 24)}%` }}
          />
          <div className="skeleton mt-1.5 h-3 w-2/5 rounded" />
        </div>
        <div className="border-t border-canvas-border bg-[var(--bg-pill)] px-3.5 py-2">
          <div className="skeleton h-3 w-3/4 rounded" />
        </div>
        <div className="flex items-center gap-2 border-t border-canvas-border px-2.5 py-2">
          <div className="skeleton h-5 w-5 rounded" />
          <div className="skeleton h-5 w-5 rounded" />
          <div className="skeleton h-5 w-5 rounded" />
          <div className="skeleton ml-auto h-4 w-12 rounded" />
        </div>
      </div>
    ))}
  </div>
);

export const AgendaSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div
    role="status"
    aria-label="Loading summary"
    className="divide-y divide-canvas-border"
  >
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex items-center gap-2.5 px-3.5 py-3">
        <div className="skeleton h-3.5 w-3.5 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div
            className="skeleton h-3.5 rounded"
            style={{ width: `${58 + ((i * 13) % 30)}%` }}
          />
          <div className="skeleton h-2.5 w-1/2 rounded" />
        </div>
        <div className="skeleton h-4 w-10 shrink-0 rounded" />
      </div>
    ))}
  </div>
);

export const SidebarCoursesSkeleton: React.FC<{ count?: number }> = ({
  count = 5,
}) => (
  <div role="status" aria-label="Loading courses" className="space-y-1 px-1 py-1">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="flex items-center gap-2 px-1.5 py-1.5">
        <div className="skeleton h-4.5 w-4.5 shrink-0 rounded-[4px]" />
        <div className="min-w-0 flex-1 space-y-1">
          <div
            className="skeleton h-3 rounded"
            style={{ width: `${45 + ((i * 13) % 30)}%` }}
          />
          <div
            className="skeleton h-2.5 rounded"
            style={{ width: `${65 + ((i * 17) % 28)}%` }}
          />
        </div>
      </div>
    ))}
  </div>
);

export const GradesSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="Loading grades"
    className="flex h-full min-h-0 flex-col xl:flex-row"
  >
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="border-b border-canvas-border px-4 py-2.5">
        <div className="skeleton h-6 w-56 rounded" />
      </div>
      <ListSkeleton rows={8} />
    </div>
    <aside className="w-full shrink-0 border-t border-canvas-border bg-[var(--bg-sidebar)] p-5 xl:w-72 xl:border-t-0 xl:border-l">
      <div className="skeleton h-3 w-24 rounded" />
      <div className="mt-4 flex flex-col items-center">
        <div className="skeleton h-28 w-28 rounded-full" />
        <div className="skeleton mt-3 h-3 w-36 rounded" />
      </div>
      <div className="mt-6 space-y-3 border-t border-canvas-border pt-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-1.5">
            <div className="flex justify-between">
              <div className="skeleton h-3.5 w-28 rounded" />
              <div className="skeleton h-3.5 w-10 rounded" />
            </div>
            <div className="skeleton h-2.5 w-20 rounded" />
          </div>
        ))}
      </div>
    </aside>
  </div>
);

export const ReaderSkeleton: React.FC<{ listOnly?: boolean }> = ({
  listOnly = false,
}) => (
  <div
    role="status"
    aria-label="Loading content"
    className={listOnly ? "w-full" : "reader-layout"}
  >
    <div className={listOnly ? "" : "reader-list"}>
      <div className="divide-y divide-canvas-border">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="space-y-1.5 px-4 py-3">
            <div
              className="skeleton h-3.5 rounded"
              style={{ width: `${55 + ((i * 15) % 35)}%` }}
            />
            <div className="skeleton h-2.5 w-2/3 rounded" />
          </div>
        ))}
      </div>
    </div>
    {!listOnly && (
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
        <div className="skeleton h-6 w-2/3 rounded" />
        <div className="skeleton h-3 w-1/3 rounded" />
        <div className="space-y-2.5 border-t border-canvas-border pt-5">
          <div className="skeleton h-3.5 w-full rounded" />
          <div className="skeleton h-3.5 w-11/12 rounded" />
          <div className="skeleton h-3.5 w-4/5 rounded" />
          <div className="skeleton h-3.5 w-9/12 rounded" />
        </div>
      </div>
    )}
  </div>
);

export const DetailPageSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="Loading page"
    className="mx-auto max-w-4xl space-y-5 p-6"
  >
    <div className="skeleton h-3.5 w-28 rounded" />
    <div className="space-y-2.5">
      <div className="skeleton h-7 w-2/3 rounded" />
      <div className="flex flex-wrap gap-3">
        <div className="skeleton h-3.5 w-28 rounded" />
        <div className="skeleton h-3.5 w-20 rounded" />
        <div className="skeleton h-3.5 w-24 rounded" />
      </div>
    </div>
    <div className="space-y-2.5 border-t border-canvas-border pt-5">
      <div className="skeleton h-3.5 w-full rounded" />
      <div className="skeleton h-3.5 w-11/12 rounded" />
      <div className="skeleton h-3.5 w-5/6 rounded" />
      <div className="skeleton h-3.5 w-3/4 rounded" />
    </div>
  </div>
);

export const CalendarGridSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="Loading calendar"
    className="flex min-w-0 flex-1 flex-col"
  >
    <div className="grid grid-cols-7 border-b border-canvas-border bg-[var(--bg-group-head)] py-2">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex justify-center">
          <div className="skeleton h-3 w-8 rounded" />
        </div>
      ))}
    </div>
    <div className="grid flex-1 grid-cols-7">
      {Array.from({ length: 35 }, (_, i) => (
        <div
          key={i}
          className="min-h-[104px] border-r border-b border-canvas-border p-2 last:border-r-0"
        >
          <div className="mb-2 flex justify-end">
            <div className="skeleton h-5 w-5 rounded-full" />
          </div>
          {i % 3 === 0 && <div className="skeleton h-4 w-4/5 rounded" />}
          {i % 5 === 1 && <div className="skeleton mt-1 h-4 w-3/5 rounded" />}
        </div>
      ))}
    </div>
  </div>
);

export const CourseLayoutSkeleton: React.FC = () => (
  <div
    role="status"
    aria-label="Loading course"
    className="flex h-full min-h-0 flex-col"
  >
    <div className="linear-header gap-2">
      <div className="skeleton h-4 w-4 rounded-[4px]" />
      <div className="skeleton h-3.5 w-24 rounded" />
      <div className="skeleton h-3.5 w-20 rounded" />
    </div>
    <ListSkeleton rows={7} />
  </div>
);

export const ErrorBanner: React.FC<{
  error: unknown;
  onRetry?: () => void;
}> = ({ error, onRetry }) => {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Something went wrong.";
  const message = rawMessage.replace(/^Error:\s*/i, "").trim() || "Something went wrong.";
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-md border border-[var(--status-urgent-border,rgba(220,63,63,0.34))] bg-[var(--status-urgent-bg,rgba(220,63,63,0.08))] px-3.5 py-2.5 text-[13px] text-[var(--status-urgent-text,#b42318)]"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="font-medium">Couldn't load this</p>
        <p className="mt-0.5 text-xs opacity-90">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-[var(--status-urgent-border,rgba(220,63,63,0.34))] px-2.5 py-1 text-xs font-medium hover:bg-[var(--status-urgent-bg,rgba(220,63,63,0.12))]"
        >
          Retry
        </button>
      )}
    </div>
  );
};

export type MutationFeedbackStatus =
  | "idle"
  | "pending"
  | "success"
  | "error"
  | "unknown";

export const InlineFeedback: React.FC<{
  status: MutationFeedbackStatus;
  message?: string | null;
  onDismiss?: () => void;
  onRetry?: () => void;
  className?: string;
}> = ({ status, message, onDismiss, onRetry, className = "" }) => {
  if (status === "idle" || !message) return null;
  const isError = status === "error" || status === "unknown";
  const tone =
    status === "success"
      ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
      : isError
        ? "border-[var(--status-urgent-border,var(--status-urgent))] bg-[var(--status-urgent-bg,transparent)] text-[var(--status-urgent-text,var(--status-urgent))]"
        : "border-canvas-border bg-[var(--bg-surface-alt)] text-canvas-secondary";

  return (
    <div
      role={isError ? "alert" : "status"}
      className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[12px] ${tone} ${className}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {status === "pending" && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
        <span className="wrap-anywhere">{message}</span>
      </div>
      {(onRetry || onDismiss) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded border border-current/30 px-2 py-0.5 text-[11px] font-medium hover:opacity-85"
            >
              Retry
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium hover:opacity-85"
            >
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
    {icon && <div className="mb-3 text-canvas-muted">{icon}</div>}
    <h3 className="text-[14px] font-medium text-canvas-text">{title}</h3>
    {description && (
      <p className="mt-1 max-w-sm text-[13px] text-canvas-muted">{description}</p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
