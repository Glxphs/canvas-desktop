import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { sanitizeAndRewriteCanvasHtml } from "@/lib/htmlSanitizer";
import { authApi } from "@/lib/canvasApi";
import { LectureVideoPlayer } from "@/components/common/LectureVideoPlayer";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  html?: string | null;
  className?: string;
}

export const CanvasHtmlRenderer: React.FC<Props> = ({ html, className = "" }) => {
  const navigate = useNavigate();
  const baseUrl = useAppStore((s) => s.activeAccount?.base_url);

  const processed = useMemo(
    () => sanitizeAndRewriteCanvasHtml(html ?? "", baseUrl, { allowEmbeds: true }),
    [html, baseUrl]
  );

  // HKUST lecture recordings: the sanitizer leaves `data-rvc-path` slots, which get
  // the app's own player mounted into them.
  const containerRef = useRef<HTMLDivElement>(null);
  const [videoSlots, setVideoSlots] = useState<{ el: HTMLElement; path: string }[]>([]);
  useLayoutEffect(() => {
    const root = containerRef.current;
    setVideoSlots(
      root
        ? Array.from(root.querySelectorAll<HTMLElement>("[data-rvc-path]")).map((el) => ({
            el,
            path: el.dataset.rvcPath ?? "",
          }))
        : []
    );
  }, [processed]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement)?.closest("a");
    if (!target) return;
    const embedUrl = target.getAttribute("data-embed-open");
    if (embedUrl) {
      e.preventDefault();
      authApi.openAuthenticatedWindow(embedUrl, "Video").catch(() => {});
      return;
    }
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
    <>
      <div
        ref={containerRef}
        className={`canvas-prose text-sm text-canvas-text ${className}`}
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: processed }}
      />
      {videoSlots.map((slot, i) =>
        createPortal(<LectureVideoPlayer path={slot.path} />, slot.el, `${slot.path}-${i}`)
      )}
    </>
  );
};
