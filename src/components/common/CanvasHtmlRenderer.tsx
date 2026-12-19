import React, { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { sanitizeAndRewriteCanvasHtml } from "@/lib/htmlSanitizer";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  html?: string | null;
  className?: string;
}

export const CanvasHtmlRenderer: React.FC<Props> = ({ html, className = "" }) => {
  const navigate = useNavigate();
  const baseUrl = useAppStore((s) => s.activeAccount?.base_url);

  const processed = useMemo(
    () => sanitizeAndRewriteCanvasHtml(html ?? "", baseUrl),
    [html, baseUrl]
  );

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement)?.closest("a");
    if (!target) return;
    const internalRoute = target.getAttribute("data-canvas-route");
    if (internalRoute) {
      e.preventDefault();
      navigate(internalRoute);
      return;
    }
    const href = target.getAttribute("href");
    if (href && (href.startsWith("http://") || href.startsWith("https://"))) {
      e.preventDefault();
      openUrl(href).catch(() => window.open(href, "_blank", "noopener,noreferrer"));
    }
  };

  if (!processed) {
    return null;
  }

  return (
    <div
      className={`canvas-prose text-sm text-canvas-text ${className}`}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: processed }}
    />
  );
};
