import React, { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";

export interface PrivateValueProps {
  hidden: boolean;
  placeholder: string;
  children: React.ReactNode;
  allowReveal?: boolean;
  className?: string;
  inline?: boolean;
  revealLabel?: string;
}

/**
 * Renders neutral placeholder text instead of CSS-blurred DOM text when hidden,
 * preventing leaks via tooltips, accessible names, or screen scraping.
 * Temporary reveal is explicit & keyboard-operable and re-masks on blur,
 * window deactivation, route change, or account switch.
 */
export const PrivateValue: React.FC<PrivateValueProps> = ({
  hidden,
  placeholder,
  children,
  allowReveal = false,
  className = "",
  inline = true,
  revealLabel = "Reveal hidden value temporarily",
}) => {
  const [revealed, setRevealed] = useState(false);
  const { pathname } = useLocation();
  const accountId = useAppStore((s) => s.activeAccount?.id);

  useEffect(() => {
    setRevealed(false);
  }, [hidden, pathname, accountId]);

  useEffect(() => {
    if (!revealed) return;
    const remask = () => setRevealed(false);
    window.addEventListener("blur", remask);
    return () => window.removeEventListener("blur", remask);
  }, [revealed]);

  if (!hidden) {
    return inline ? <span className={className}>{children}</span> : <div className={className}>{children}</div>;
  }

  const Tag = inline ? "span" : "div";

  return (
    <Tag
      className={`inline-flex items-center gap-1 ${className}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setRevealed(false);
        }
      }}
    >
      {revealed ? (
        children
      ) : (
        <span
          className="rounded bg-[var(--bg-badge)] px-1.5 py-0.5 text-[11.5px] font-medium text-canvas-muted select-none"
          data-private-masked="true"
        >
          {placeholder}
        </span>
      )}
      {allowReveal && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setRevealed((v) => !v);
          }}
          aria-pressed={revealed}
          aria-label={revealed ? "Hide value" : revealLabel}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-canvas-muted hover:bg-[var(--bg-hover)] hover:text-canvas-text"
        >
          {revealed ? <EyeOff size={11} /> : <Eye size={11} />}
        </button>
      )}
    </Tag>
  );
};
