import DOMPurify from "dompurify";

/** Converts a Canvas file/image URL to Tauri's Windows WebView2 custom scheme proxy URL. */
export function toMediaProxyUrl(targetUrl: string): string {
  return `http://canvas-media.localhost/proxy?url=${encodeURIComponent(targetUrl)}`;
}

/** Maps internal Canvas web paths to Canvas Desktop React Router routes. */
export function mapCanvasPathToRoute(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, "");

  const encodeSegment = (value: string) => {
    try {
      return encodeURIComponent(decodeURIComponent(value));
    } catch {
      return encodeURIComponent(value);
    }
  };

  const patterns: Array<[RegExp, (...m: string[]) => string]> = [
    [/^\/courses\/(\d+)\/assignments\/(\d+)$/, (c, a) => `/courses/${c}/assignments/${a}`],
    [/^\/courses\/(\d+)\/assignments$/, (c) => `/courses/${c}/assignments`],
    [/^\/courses\/(\d+)\/pages\/([^/]+)$/, (c, slug) => `/courses/${c}/pages/${encodeSegment(slug)}`],
    [/^\/courses\/(\d+)\/pages$/, (c) => `/courses/${c}/pages`],
    [/^\/courses\/(\d+)\/discussion_topics\/(\d+)$/, (c, t) => `/courses/${c}/discussions/${t}`],
    [/^\/courses\/(\d+)\/discussion_topics$/, (c) => `/courses/${c}/discussions`],
    [/^\/courses\/(\d+)\/announcements$/, (c) => `/courses/${c}/announcements`],
    [/^\/courses\/(\d+)\/quizzes\/(\d+)$/, (c, q) => `/courses/${c}/quizzes/${q}`],
    [/^\/courses\/(\d+)\/quizzes$/, (c) => `/courses/${c}/quizzes`],
    [/^\/courses\/(\d+)\/modules$/, (c) => `/courses/${c}/modules`],
    [/^\/courses\/(\d+)\/grades$/, (c) => `/courses/${c}/grades`],
    [/^\/courses\/(\d+)\/files$/, (c) => `/courses/${c}/files`],
    [/^\/courses\/(\d+)\/syllabus$/, (c) => `/courses/${c}/syllabus`],
    [/^\/courses\/(\d+)\/users$/, (c) => `/courses/${c}/people`],
    [/^\/courses\/(\d+)$/, (c) => `/courses/${c}`],
  ];

  for (const [re, builder] of patterns) {
    const match = clean.match(re);
    if (match) return builder(...match.slice(1));
  }
  return null;
}

export function sanitizeAndRewriteCanvasHtml(
  html: string,
  baseUrl?: string | null
): string {
  if (!html) return "";

  const sanitized = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target", "rel", "data-canvas-route"],
  });

  if (typeof DOMParser === "undefined") return sanitized;

  const doc = new DOMParser().parseFromString(sanitized, "text/html");
  let baseHost = "";
  let cleanBase = "";
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      baseHost = parsed.host.toLowerCase();
      cleanBase = baseUrl.replace(/\/+$/, "");
    } catch {
      // ignore invalid base url
    }
  }

  // Rewrite authenticated Canvas images
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    const src = img.getAttribute("src");
    if (!src) continue;
    if (src.startsWith("/") && cleanBase) {
      img.setAttribute("src", toMediaProxyUrl(`${cleanBase}${src}`));
    } else if (baseHost && src.startsWith("http")) {
      try {
        const u = new URL(src);
        if (u.host.toLowerCase() === baseHost && (u.pathname.includes("/files/") || u.pathname.includes("/images/"))) {
          img.setAttribute("src", toMediaProxyUrl(src));
        }
      } catch {
        // leave src as-is
      }
    }
  }

  // Rewrite internal Canvas links
  for (const a of Array.from(doc.querySelectorAll("a"))) {
    const href = a.getAttribute("href");
    if (!href) continue;

    if (href.startsWith("/")) {
      const route = mapCanvasPathToRoute(href.split("?")[0].split("#")[0]);
      if (route) {
        a.setAttribute("data-canvas-route", route);
        a.setAttribute("href", `#${route}`);
      } else if (cleanBase) {
        a.setAttribute("href", `${cleanBase}${href}`);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
      }
      continue;
    }

    if (baseHost && href.startsWith("http")) {
      try {
        const u = new URL(href);
        if (u.host.toLowerCase() === baseHost) {
          const route = mapCanvasPathToRoute(u.pathname);
          if (route) {
            a.setAttribute("data-canvas-route", route);
            a.setAttribute("href", `#${route}`);
            continue;
          }
        }
      } catch {
        // ignore
      }
    }

    if (href.startsWith("http")) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    }
  }

  return doc.body.innerHTML;
}
