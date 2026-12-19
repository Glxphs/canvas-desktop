import React from "react";
import { AlertCircle, Loader2 } from "lucide-react";

export const Spinner: React.FC<{ label?: string; className?: string }> = ({
  label,
  className = "",
}) => (
  <div className={`flex items-center justify-center gap-2 py-8 text-canvas-muted ${className}`}>
    <Loader2 className="h-5 w-5 animate-spin text-canvas-primary" />
    {label && <span className="text-sm">{label}</span>}
  </div>
);

export const ErrorBanner: React.FC<{
  error: unknown;
  onRetry?: () => void;
}> = ({ error, onRetry }) => {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Something went wrong.";
  return (
    <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">Unable to load data</p>
        <p className="mt-0.5 opacity-90">{message}</p>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="rounded-md border border-red-300 px-3 py-1 text-xs font-medium hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-900/50"
        >
          Retry
        </button>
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
  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-canvas-border bg-canvas-surface px-6 py-12 text-center">
    {icon && <div className="mb-3 text-canvas-muted">{icon}</div>}
    <h3 className="text-base font-semibold text-canvas-text">{title}</h3>
    {description && (
      <p className="mt-1 max-w-md text-sm text-canvas-muted">{description}</p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
