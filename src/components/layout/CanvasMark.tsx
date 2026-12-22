export function CanvasMark({ size = 22 }: { size?: number }) {
  const gradId = `canvas-mark-grad-${size}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3558cc" />
          <stop offset="100%" stopColor="#1a3490" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx={size <= 16 ? 7 : 8} fill={`url(#${gradId})`} />
      {Array.from({ length: 8 }, (_, i) => (
        <g key={i} transform={`rotate(${45 * i} 16 16)`} fill="white">
          <circle cx="16" cy="6.6" r="1.35" />
          <circle cx="16" cy="10.8" r="2" />
        </g>
      ))}
    </svg>
  );
}
