import React from "react";
import type { ScoreStatistics } from "@/types/canvas";

export function hasScoreStats(
  stats?: ScoreStatistics | null
): stats is ScoreStatistics {
  if (!stats) return false;
  return (
    stats.min != null ||
    stats.max != null ||
    stats.mean != null ||
    stats.median != null ||
    stats.lower_q != null ||
    stats.upper_q != null
  );
}

function ringColor(pct: number | null | undefined): string {
  if (pct == null || Number.isNaN(pct)) return "var(--border-strong)";
  if (pct >= 60) return "var(--accent)";
  if (pct >= 40) return "var(--status-progress)";
  return "var(--status-urgent)";
}

/**
 * Hollow circular progress gauge with X% of the stroke highlighted
 * and the grade value centered inside the circle.
 */
export const GradeRing: React.FC<{
  percentage: number | null | undefined;
  size?: number;
  strokeWidth?: number;
  decimals?: number;
  label?: string;
  sublabel?: string;
  className?: string;
}> = ({
  percentage,
  size = 104,
  strokeWidth = 7,
  decimals = 1,
  label,
  sublabel,
  className = "",
}) => {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped =
    percentage != null && Number.isFinite(percentage)
      ? Math.max(0, Math.min(100, percentage))
      : 0;
  const dashOffset = circumference * (1 - clamped / 100);
  const stroke = ringColor(percentage);

  const displayText =
    label ??
    (percentage != null && Number.isFinite(percentage)
      ? `${percentage.toFixed(decimals)}%`
      : "—");

  const fontSize =
    size >= 96
      ? "text-[22px] font-semibold leading-none"
      : size >= 56
        ? "text-[13px] font-semibold leading-none"
        : "text-[11px] font-semibold leading-none";

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-label={
        label
          ? `Score ${label}${sublabel ? ` ${sublabel}` : ""}`
          : percentage != null
            ? `Grade ${percentage.toFixed(decimals)}%`
            : "No grade"
      }
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
      >
        {/* Hollow background track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth={strokeWidth}
          opacity={0.45}
        />
        {/* Highlighted X% arc */}
        {percentage != null && Number.isFinite(percentage) && clamped > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: "stroke-dashoffset 280ms ease, stroke 200ms ease" }}
          />
        )}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2 text-center tracking-tight tabular-nums">
        <span className={`text-canvas-text ${fontSize}`}>{displayText}</span>
        {sublabel && (
          <span className="mt-1 text-[11.5px] font-medium text-canvas-muted">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
};

function fmtStat(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/**
 * Compact class score distribution bar (Min, LQ, Median, Mean, UQ, Max + your score marker).
 */
export const ScoreStatsPanel: React.FC<{
  stats: ScoreStatistics;
  pointsPossible?: number | null;
  yourScore?: number | null;
  compact?: boolean;
  frameless?: boolean;
}> = ({ stats, pointsPossible, yourScore, compact = false, frameless = false }) => {
  const scaleMax = Math.max(
    pointsPossible ?? 0,
    stats.max ?? 0,
    yourScore ?? 0,
    1
  );
  const toPct = (v?: number | null) =>
    v != null && Number.isFinite(v)
      ? Math.max(0, Math.min(100, (v / scaleMax) * 100))
      : null;

  const minP = toPct(stats.min);
  const lqP = toPct(stats.lower_q);
  const medP = toPct(stats.median);
  const meanP = toPct(stats.mean);
  const uqP = toPct(stats.upper_q);
  const maxP = toPct(stats.max);
  const youP = toPct(yourScore);

  const items: Array<{ label: string; value: number | null | undefined }> = [
    { label: "Min", value: stats.min },
    { label: "LQ", value: stats.lower_q },
    { label: "Median", value: stats.median },
    { label: "Mean", value: stats.mean },
    { label: "UQ", value: stats.upper_q },
    { label: "Max", value: stats.max },
  ].filter((x) => x.value != null);

  return (
    <div
      className={
        frameless
          ? "space-y-2.5"
          : compact
            ? "space-y-2 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2.5"
            : "space-y-2.5 rounded-lg border border-canvas-border bg-[var(--bg-surface)] p-3.5"
      }
    >
      {/* Box-and-whisker distribution track */}
      <div className="relative h-5 w-full">
        {/* Full 0..max baseline */}
        <div className="absolute top-1/2 right-0 left-0 h-[2px] -translate-y-1/2 rounded-full bg-[var(--border-hair)]" />

        {/* Min..Max whisker */}
        {minP != null && maxP != null && (
          <div
            className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-canvas-muted/70"
            style={{
              left: `${minP}%`,
              width: `${Math.max(0.5, maxP - minP)}%`,
            }}
          />
        )}

        {/* Min & Max end ticks */}
        {minP != null && (
          <div
            className="absolute top-1/2 h-2.5 w-[1.5px] -translate-y-1/2 bg-canvas-muted"
            style={{ left: `${minP}%` }}
            title={`Min: ${fmtStat(stats.min)}`}
          />
        )}
        {maxP != null && (
          <div
            className="absolute top-1/2 h-2.5 w-[1.5px] -translate-y-1/2 bg-canvas-muted"
            style={{ left: `${maxP}%` }}
            title={`Max: ${fmtStat(stats.max)}`}
          />
        )}

        {/* LQ..UQ interquartile box */}
        {lqP != null && uqP != null && (
          <div
            className="absolute top-1/2 h-3 -translate-y-1/2 rounded-[3px] border border-[var(--accent)]/50 bg-[var(--accent-tint)]"
            style={{
              left: `${lqP}%`,
              width: `${Math.max(1, uqP - lqP)}%`,
            }}
            title={`IQR: ${fmtStat(stats.lower_q)} – ${fmtStat(stats.upper_q)}`}
          />
        )}

        {/* Median line */}
        {medP != null && (
          <div
            className="absolute top-1/2 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-canvas-text"
            style={{ left: `${medP}%` }}
            title={`Median: ${fmtStat(stats.median)}`}
          />
        )}

        {/* Mean marker (small diamond/tick if distinct from median) */}
        {meanP != null && (
          <div
            className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-canvas-secondary bg-[var(--bg-surface)]"
            style={{ left: `${meanP}%` }}
            title={`Mean: ${fmtStat(stats.mean)}`}
          />
        )}

        {/* Your score dot */}
        {youP != null && (
          <div
            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--bg-surface)] bg-[var(--accent-text)] shadow-sm"
            style={{ left: `${youP}%` }}
            title={`Your score: ${fmtStat(yourScore)}`}
          />
        )}
      </div>

      {/* Numeric stat pills */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] tabular-nums">
        {items.map((st) => (
          <span key={st.label} className="inline-flex items-baseline gap-1">
            <span className="text-canvas-muted">{st.label}</span>
            <span className="font-medium text-canvas-text">
              {fmtStat(st.value)}
            </span>
          </span>
        ))}
        {yourScore != null && (
          <span className="ml-auto inline-flex items-center gap-1.5 text-[var(--accent-text)]">
            <span className="h-2 w-2 rounded-full bg-[var(--accent-text)]" />
            <span className="font-medium">You: {fmtStat(yourScore)}</span>
          </span>
        )}
      </div>
    </div>
  );
};
