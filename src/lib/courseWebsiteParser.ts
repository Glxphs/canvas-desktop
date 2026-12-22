import DOMPurify from "dompurify";
import { toExternalMediaProxyUrl } from "@/lib/htmlSanitizer";
import type { CanvasFile } from "@/types/canvas";

export type WebsiteSectionCategory =
  | "announcements"
  | "info"
  | "schedule"
  | "grading"
  | "lectures"
  | "labs"
  | "assignments"
  | "exams"
  | "videos"
  | "people"
  | "resources"
  | "other";

export interface WebsiteFileItem {
  id: string; // stable deterministic key (resolved URL)
  title: string;
  fileName: string;
  url: string;
  ext: string;
  mimeType: string;
  previewable: boolean;
  sectionId: string;
  sectionTitle: string;
}

export interface WebsiteSubpageItem {
  id: string; // resolved URL without hash
  title: string;
  url: string;
  sectionId: string;
  sectionTitle: string;
}

export interface ParsedWebsiteSection {
  id: string;
  title: string;
  category: WebsiteSectionCategory;
  /** Canvas tab id that this section overlaps with (null if Canvas doesn't have an equivalent tab). */
  canvasOverlap: string | null;
  /** True for decorative hero/banner-only sections with little standalone information. */
  isHeroOnly: boolean;
  html: string;
  textPreview: string;
  files: WebsiteFileItem[];
  subpages: WebsiteSubpageItem[];
}

export interface ParsedCourseWebsite {
  title: string;
  baseUrl: string;
  baseDirUrl: string;
  host: string;
  sections: ParsedWebsiteSection[];
  allFiles: WebsiteFileItem[];
  allSubpages: WebsiteSubpageItem[];
  detectedCanvasCourseId: number | null;
}

export interface ParsedExternalSubpage {
  title: string;
  url: string;
  html: string;
  files: WebsiteFileItem[];
  headings: Array<{ id: string; text: string; level: number }>;
}

const DOWNLOADABLE_EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
  "tar.gz": "application/gzip",
  tgz: "application/gzip",
  gz: "application/gzip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  py: "text/x-python",
  ipynb: "application/x-ipynb+json",
  cpp: "text/x-c++src",
  cc: "text/x-c++src",
  cxx: "text/x-c++src",
  c: "text/x-csrc",
  h: "text/x-chdr",
  hpp: "text/x-c++hdr",
  java: "text/x-java-source",
  js: "text/javascript",
  ts: "text/typescript",
  sql: "application/sql",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  txt: "text/plain",
  md: "text/markdown",
  asm: "text/plain",
  s: "text/plain",
  sh: "text/x-shellscript",
  json: "application/json",
  jar: "application/java-archive",
  exe: "application/octet-stream",
  bin: "application/octet-stream",
  out: "application/octet-stream",
  tex: "application/x-tex",
  bib: "text/x-bibtex",
  mat: "application/octet-stream",
  m: "text/plain",
  r: "text/plain",
  rmd: "text/markdown",
  yaml: "text/yaml",
  yml: "text/yaml",
  xml: "application/xml",
  v: "text/plain",
  sv: "text/plain",
};

const PREVIEWABLE_EXTS = new Set([
  "pdf",
  "mp4",
  "m4v",
  "webm",
  "mov",
  "mp3",
  "wav",
  "m4a",
  "ogg",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
]);

const GENERIC_LINK_LABELS = new Set([
  "pdf",
  "ppt",
  "pptx",
  "doc",
  "docx",
  "zip",
  "full",
  "4-page",
  "6-page",
  "2-page",
  "pdf-1-in-4",
  "1-in-4",
  "4-in-1",
  "summary",
  "slides",
  "notes",
  "note",
  "video",
  "recording",
  "code",
  "solution",
  "solutions",
  "sol",
  "ans",
  "answer",
  "answers",
  "skeleton",
  "starter",
  "here",
  "link",
  "download",
  "file",
  "handout",
  "paper",
  "exam",
  "sample",
  "demo",
  "template",
  "spec",
  "instructions",
  "rubric",
  "view",
  "open",
]);

/**
 * Computes the normalized base directory prefix for a course website URL.
 * e.g. "https://course.cse.ust.hk/comp2211/index.html" -> "https://course.cse.ust.hk/comp2211/"
 */
export function computeBaseDirectoryUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    u.search = "";
    const pathname = u.pathname;
    if (pathname.endsWith("/")) {
      return u.toString();
    }
    const lastSeg = pathname.split("/").pop() ?? "";
    if (lastSeg.includes(".")) {
      // Strip filename like index.html
      u.pathname = pathname.slice(0, pathname.lastIndexOf("/") + 1);
    } else {
      u.pathname = `${pathname}/`;
    }
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}

/**
 * Returns true if `resolvedUrl` is a same-base-URL subpage under `baseDirUrl`
 * (not the root course page itself and not a downloadable file).
 */
export function isSameBaseSubpageUrl(
  resolvedUrl: string,
  baseDirUrl: string
): boolean {
  if (!baseDirUrl) return false;
  try {
    const target = new URL(resolvedUrl);
    const base = new URL(baseDirUrl);
    if (target.origin.toLowerCase() !== base.origin.toLowerCase()) return false;
    const basePath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
    if (!target.pathname.startsWith(basePath)) return false;
    // Ignore links pointing back to the root course page itself (or root index.html)
    const rel = target.pathname.slice(basePath.length);
    if (!rel || /^index\.html?$/i.test(rel)) return false;
    const ext = extractExtensionFromUrl(resolvedUrl);
    if (ext && ext in DOWNLOADABLE_EXT_MIME) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a parsed external website file into a synthetic `CanvasFile` compatible
 * with `FilePreviewPanel` (uses deterministic negative IDs so they never collide with Canvas IDs).
 */
export function websiteFileToCanvasFile(
  f: WebsiteFileItem,
  idx = 0
): CanvasFile {
  let hash = 0;
  for (let i = 0; i < f.url.length; i++) {
    hash = (hash * 31 + f.url.charCodeAt(i)) | 0;
  }
  const negId = -(Math.abs(hash) + idx + 1);
  return {
    id: negId,
    display_name: f.title,
    filename: f.fileName,
    "content-type": f.mimeType,
    content_type: f.mimeType,
    url: f.url,
    size: 0,
    is_external: true,
  };
}

/**
 * Suggests an HKUST CSE course website URL when a Canvas course looks like COMPxxxx.
 * e.g. "COMP 3511 (L1)" or "COMP2012H" -> "https://course.cse.ust.hk/comp3511/"
 */
export function suggestCourseWebsiteUrl(
  courseCode?: string | null,
  courseName?: string | null
): string | null {
  const haystack = `${courseCode ?? ""} ${courseName ?? ""}`;
  const match = haystack.match(/\b(COMP)\s*[-_]?\s*(\d{4}[A-Z]?)\b/i);
  if (!match) return null;
  const slug = `${match[1]}${match[2]}`.toLowerCase();
  return `https://course.cse.ust.hk/${slug}/`;
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function slugifySectionId(raw: string, fallbackIdx: number): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `section-${fallbackIdx + 1}`;
}

function resolveUrlSafe(raw: string, baseUrl: string): string | null {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("data:")
  ) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
}

function extractExtensionFromUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const pathname = decodeURIComponent(u.pathname).toLowerCase();
    if (pathname.endsWith(".tar.gz")) return "tar.gz";
    const lastSegment = pathname.split("/").pop() ?? "";
    const dot = lastSegment.lastIndexOf(".");
    if (dot <= 0 || dot === lastSegment.length - 1) return "";
    return lastSegment.slice(dot + 1);
  } catch {
    return "";
  }
}

function extractFileNameFromUrl(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const seg = u.pathname.split("/").filter(Boolean).pop() ?? "file";
    return decodeURIComponent(seg);
  } catch {
    return "file";
  }
}

function classifySection(
  id: string,
  title: string
): { category: WebsiteSectionCategory; canvasOverlap: string | null } {
  const key = `${id} ${title}`.toLowerCase();

  if (/\b(home|intro|welcome|banner|hero)\b/.test(key)) {
    return { category: "info", canvasOverlap: "home" };
  }
  if (/\b(announcements?|news|updates?)\b/.test(key)) {
    return { category: "announcements", canvasOverlap: "announcements" };
  }
  if (/\b(people|team|staff|instructors?|teaching\s*assistants?|tas?)\b/.test(key)) {
    return { category: "people", canvasOverlap: "people" };
  }
  if (/\b(course\s*details?|course\s*info|course_information|syllabus|overview)\b/.test(key)) {
    return { category: "info", canvasOverlap: "syllabus" };
  }
  if (/\b(lectures?|slides?|notes?|class\s*notes?)\b/.test(key) && !/\b(videos?|recordings?)\b/.test(key)) {
    return { category: "lectures", canvasOverlap: null };
  }
  if (/\b(videos?|recordings?|panopto|rvc)\b/.test(key)) {
    return { category: "videos", canvasOverlap: null };
  }
  if (/\b(labs?|tutorials?)\b/.test(key)) {
    return { category: "labs", canvasOverlap: null };
  }
  if (/\b(exams?|midterms?|finals?|past\s*exams?|past\s*papers?)\b/.test(key)) {
    return { category: "exams", canvasOverlap: null };
  }
  if (/\b(schedules?|calendars?|timetables?|tentative)\b/.test(key)) {
    return { category: "schedule", canvasOverlap: null };
  }
  if (/\b(grading|grade|rubrics?|assessments?|marking|honor\s*code|academic\s*integrity)\b/.test(key)) {
    return { category: "grading", canvasOverlap: null };
  }
  if (/\b(homeworks?|hw|projects?|programming\s*assignments?|pa\d*)\b/.test(key)) {
    return { category: "assignments", canvasOverlap: null };
  }
  if (/\b(assignments?)\b/.test(key)) {
    return { category: "assignments", canvasOverlap: "assignments" };
  }
  if (/\b(self\s*-?\s*learning|faqs?|references?|resources?|books?|readings?)\b/.test(key)) {
    return { category: "resources", canvasOverlap: null };
  }
  return { category: "other", canvasOverlap: null };
}

function isPlaceholderClickLabel(label: string): boolean {
  const norm = label.toLowerCase().replace(/[[\]().,:!?]+/g, "").trim();
  if (!norm) return true;
  if (
    /^(?:please\s+)?click\s+here(?:\s+to\s+\w+(?:\s+\w+){0,3})?$/i.test(norm) ||
    /^(?:here|this\s+link|link|download|download\s+here|download\s+file|view|open|file)$/i.test(
      norm
    )
  ) {
    return true;
  }
  return false;
}

function isGenericLabel(label: string): boolean {
  if (isPlaceholderClickLabel(label)) return true;
  const norm = label.toLowerCase().replace(/[[\]().,:!?]+/g, "").trim();
  if (!norm || norm.length <= 5) return true;
  if (GENERIC_LINK_LABELS.has(norm)) return true;
  // Patterns like "PDF (4-in-1)", "PPT slides", "Lab 1 PDF" -> keep if it already has topic words
  if (/^(pdf|ppt|pptx|zip|doc|full|slides?|notes?|video|code|here|link)\b/.test(norm) && norm.length < 16) {
    return true;
  }
  return false;
}

function buildFileDisplayTitle(
  anchor: Element,
  rawLabel: string,
  fileName: string,
  sectionTitle: string
): string {
  if (isPlaceholderClickLabel(rawLabel)) {
    return fileName;
  }
  if (isGenericLabel(rawLabel)) {
    const ctx = findContextForLink(anchor, sectionTitle);
    if (ctx) {
      return rawLabel ? `${ctx} — ${rawLabel}` : fileName;
    }
    return fileName;
  }
  return rawLabel || fileName;
}

function buildSubpageDisplayTitle(
  anchor: Element,
  rawLabel: string,
  resolvedUrl: string,
  sectionTitle: string
): string {
  const fallbackName = extractFileNameFromUrl(resolvedUrl);
  if (isPlaceholderClickLabel(rawLabel) || isGenericLabel(rawLabel)) {
    const ctx = findContextForLink(anchor, sectionTitle);
    return ctx || fallbackName;
  }
  return rawLabel || fallbackName;
}

function findContextForLink(anchor: Element, sectionTitle: string): string {
  // 1. If inside a table row, grab the most descriptive earlier cell in the same <tr>
  const row = anchor.closest("tr");
  if (row) {
    const cells = Array.from(row.querySelectorAll("td, th"));
    const anchorCell = anchor.closest("td, th");
    const anchorIdx = anchorCell ? cells.indexOf(anchorCell) : cells.length;
    const candidates: string[] = [];
    for (let i = 0; i < cells.length; i++) {
      if (i === anchorIdx) continue;
      const cell = cells[i];
      // Clone and remove links if the cell is just another link column, keep plain text
      const txt = cleanWhitespace(cell.textContent ?? "");
      if (!txt) continue;
      // Skip pure week/index numbers like "1", "W1", "Feb 3" if there's a longer title cell
      candidates.push(txt);
    }
    const descriptive = candidates.find(
      (c) =>
        c.length >= 6 &&
        !/^(week\s*\d+|\d{1,2}|[a-z]{3}\s+\d{1,2}|\d{1,2}\/\d{1,2})$/i.test(c)
    );
    if (descriptive) {
      return descriptive.slice(0, 80);
    }
    if (candidates[0]) {
      return candidates[0].slice(0, 60);
    }
  }

  // 2. If inside a list item, use text before the link
  const li = anchor.closest("li");
  if (li) {
    const full = cleanWhitespace(li.textContent ?? "");
    const linkTxt = cleanWhitespace(anchor.textContent ?? "");
    const stripped = cleanWhitespace(full.replace(linkTxt, "")).replace(/[:\-–—\s]+$/, "");
    if (stripped.length >= 4 && stripped.length <= 80) {
      return stripped;
    }
  }

  // 3. Nearest preceding heading inside the same container
  let cur: Element | null = anchor;
  while (cur && cur.tagName !== "SECTION" && cur.tagName !== "BODY") {
    let prev = cur.previousElementSibling;
    while (prev) {
      if (/^H[1-6]$/.test(prev.tagName)) {
        const h = cleanWhitespace(prev.textContent ?? "");
        if (h && h.toLowerCase() !== sectionTitle.toLowerCase()) {
          return h.slice(0, 70);
        }
      }
      prev = prev.previousElementSibling;
    }
    cur = cur.parentElement;
  }

  return "";
}

function buildNavLabelMap(doc: Document): Map<string, string> {
  const map = new Map<string, string>();
  const selectors = [
    "nav a[href^='#']",
    "#sidebar a[href^='#']",
    ".sidebar a[href^='#']",
    ".navbar a[href^='#']",
    "header a[href^='#']",
    "aside a[href^='#']",
  ];
  for (const sel of selectors) {
    for (const a of Array.from(doc.querySelectorAll(sel))) {
      const href = a.getAttribute("href") ?? "";
      const id = href.replace(/^#/, "").trim();
      const label = cleanWhitespace(a.textContent ?? "");
      if (id && label && !map.has(id.toLowerCase())) {
        map.set(id.toLowerCase(), label);
      }
    }
  }
  return map;
}

function extractSectionTitle(
  el: Element,
  rawId: string,
  navLabels: Map<string, string>
): string {
  const fromNav = navLabels.get(rawId.toLowerCase());
  if (fromNav && fromNav.length <= 48) {
    return fromNav;
  }
  const heading = el.querySelector("h1, h2, h3");
  if (heading) {
    const text = cleanWhitespace(heading.textContent ?? "");
    if (text && text.length <= 72) {
      return text;
    }
  }
  // Fallback: humanize id (e.g. "lecture_notes" -> "Lecture Notes")
  return rawId
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim() || "Section";
}

function processSectionElement(
  rawEl: Element,
  rawId: string,
  idx: number,
  baseUrl: string,
  baseDirUrl: string,
  siteHost: string,
  navLabels: Map<string, string>,
  seenUrlsGlobal: Set<string>
): ParsedWebsiteSection {
  const id = slugifySectionId(rawId, idx);
  const title = extractSectionTitle(rawEl, rawId, navLabels);
  const { category, canvasOverlap } = classifySection(rawId, title);

  const clone = rawEl.cloneNode(true) as Element;

  // Strip noisy/non-content elements
  for (const junk of Array.from(
    clone.querySelectorAll("script, style, noscript, iframe, form, .navbar, nav")
  )) {
    junk.remove();
  }

  // Remove the redundant top-level section title heading if it duplicates `title`
  const firstHeading = clone.querySelector("h1, h2");
  if (firstHeading) {
    const hText = cleanWhitespace(firstHeading.textContent ?? "").toLowerCase();
    if (hText === title.toLowerCase()) {
      firstHeading.remove();
    }
  }

  const files: WebsiteFileItem[] = [];
  const subpages: WebsiteSubpageItem[] = [];
  const seenInSection = new Set<string>();
  const seenSubpages = new Set<string>();

  // Rewrite links, extract downloadable files, and tag same-base subpages
  for (const a of Array.from(clone.querySelectorAll("a"))) {
    const href = a.getAttribute("href");
    if (!href) continue;

    if (href.startsWith("#")) {
      const targetId = href.slice(1).trim();
      if (targetId) {
        a.setAttribute("data-website-section", slugifySectionId(targetId, 0));
      }
      continue;
    }

    const resolved = resolveUrlSafe(href, baseUrl);
    if (!resolved) continue;

    a.setAttribute("href", resolved);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");

    const ext = extractExtensionFromUrl(resolved);
    if (ext && ext in DOWNLOADABLE_EXT_MIME) {
      const fileName = extractFileNameFromUrl(resolved);
      const mimeType = DOWNLOADABLE_EXT_MIME[ext];
      const previewable = PREVIEWABLE_EXTS.has(ext);

      a.setAttribute("data-ext-file-url", resolved);
      a.setAttribute("data-ext-file-name", fileName);
      a.setAttribute("data-ext-file-mime", mimeType);

      if (!seenInSection.has(resolved)) {
        seenInSection.add(resolved);
        seenUrlsGlobal.add(resolved);

        const rawLabel = cleanWhitespace(a.textContent ?? "");
        const displayTitle = buildFileDisplayTitle(a, rawLabel, fileName, title);

        files.push({
          id: resolved,
          title: displayTitle,
          fileName,
          url: resolved,
          ext,
          mimeType,
          previewable,
          sectionId: id,
          sectionTitle: title,
        });
      }
    } else if (isSameBaseSubpageUrl(resolved, baseDirUrl)) {
      const rawLabel = cleanWhitespace(a.textContent ?? "");
      const displayTitle = buildSubpageDisplayTitle(a, rawLabel, resolved, title);
      a.setAttribute("data-ext-subpage-url", resolved);
      a.setAttribute("data-ext-subpage-title", displayTitle);

      const cleanKey = resolved.split("#")[0];
      if (!seenSubpages.has(cleanKey)) {
        seenSubpages.add(cleanKey);
        subpages.push({
          id: cleanKey,
          title: displayTitle,
          url: resolved,
          sectionId: id,
          sectionTitle: title,
        });
      }
    }
  }

  // Rewrite images so protected same-host images load via our authenticated proxy
  for (const img of Array.from(clone.querySelectorAll("img"))) {
    const src = img.getAttribute("src");
    if (!src) continue;
    const resolved = resolveUrlSafe(src, baseUrl);
    if (!resolved) continue;
    try {
      const u = new URL(resolved);
      if (u.host.toLowerCase() === siteHost) {
        img.setAttribute("src", toExternalMediaProxyUrl(resolved));
      } else {
        img.setAttribute("src", resolved);
      }
    } catch {
      img.setAttribute("src", resolved);
    }
    img.setAttribute("loading", "lazy");
  }

  const sanitizedHtml = DOMPurify.sanitize(clone.innerHTML, {
    USE_PROFILES: { html: true },
    ADD_ATTR: [
      "target",
      "rel",
      "loading",
      "data-ext-file-url",
      "data-ext-file-name",
      "data-ext-file-mime",
      "data-ext-subpage-url",
      "data-ext-subpage-title",
      "data-website-section",
      "colspan",
      "rowspan",
    ],
  });

  const textContent = cleanWhitespace(clone.textContent ?? "");
  const isHeroOnly =
    (canvasOverlap === "home" || /^(intro|home|banner|hero)$/i.test(rawId)) &&
    files.length === 0 &&
    textContent.length < 220;

  return {
    id,
    title,
    category,
    canvasOverlap,
    isHeroOnly,
    html: sanitizedHtml,
    textPreview: textContent.slice(0, 180),
    files,
    subpages,
  };
}

/**
 * Smartly parses an external course website HTML document (such as HKUST CSE
 * `course.cse.ust.hk/compXXXX/` sites) into structured sections + downloadable files.
 */
export function parseCourseWebsiteHtml(
  html: string,
  baseUrl: string
): ParsedCourseWebsite {
  let normalizedBase = baseUrl.trim();
  let siteHost = "";
  try {
    const parsed = new URL(normalizedBase);
    siteHost = parsed.host.toLowerCase();
    normalizedBase = parsed.toString();
  } catch {
    // keep raw
  }
  const baseDirUrl = computeBaseDirectoryUrl(normalizedBase);

  if (typeof DOMParser === "undefined" || !html.trim()) {
    return {
      title: siteHost || "Course Website",
      baseUrl: normalizedBase,
      baseDirUrl,
      host: siteHost,
      sections: [],
      allFiles: [],
      allSubpages: [],
      detectedCanvasCourseId: null,
    };
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  const title = cleanWhitespace(doc.querySelector("title")?.textContent ?? "") || siteHost || "Course Website";

  // Detect any direct Canvas course link embedded in the page (e.g. canvas.ust.hk/courses/71995)
  let detectedCanvasCourseId: number | null = null;
  for (const a of Array.from(doc.querySelectorAll("a[href*='canvas']"))) {
    const href = a.getAttribute("href") ?? "";
    const m = href.match(/\/courses\/(\d+)/);
    if (m) {
      const cid = Number(m[1]);
      if (Number.isFinite(cid) && cid > 0) {
        detectedCanvasCourseId = cid;
        break;
      }
    }
  }

  const navLabels = buildNavLabelMap(doc);
  const seenUrlsGlobal = new Set<string>();
  const sections: ParsedWebsiteSection[] = [];

  // Primary strategy: semantic <section id="..."> blocks (used by all HKUST CSE course templates)
  const sectionEls = Array.from(doc.querySelectorAll("section[id]"));
  if (sectionEls.length > 0) {
    const usedIds = new Set<string>();
    sectionEls.forEach((el, idx) => {
      const rawId = el.getAttribute("id") || `section-${idx + 1}`;
      const sec = processSectionElement(
        el,
        rawId,
        idx,
        normalizedBase,
        baseDirUrl,
        siteHost,
        navLabels,
        seenUrlsGlobal
      );
      if (!sec.textPreview && sec.files.length === 0) return;
      let uniqueId = sec.id;
      let suffix = 2;
      while (usedIds.has(uniqueId)) {
        uniqueId = `${sec.id}-${suffix++}`;
      }
      usedIds.add(uniqueId);
      sections.push({ ...sec, id: uniqueId });
    });
  } else {
    // Fallback strategy: split <main> or <body> by <h2> headings
    const root = doc.querySelector("main") ?? doc.body;
    if (root) {
      const headings = Array.from(root.querySelectorAll("h2"));
      if (headings.length >= 2) {
        headings.forEach((h2, idx) => {
          const wrapper = doc.createElement("div");
          const headingText = cleanWhitespace(h2.textContent ?? "") || `Section ${idx + 1}`;
          let sib: Element | null = h2.nextElementSibling;
          while (sib && sib.tagName !== "H2") {
            wrapper.appendChild(sib.cloneNode(true));
            sib = sib.nextElementSibling;
          }
          const rawId = h2.getAttribute("id") || headingText;
          const sec = processSectionElement(
            wrapper,
            rawId,
            idx,
            normalizedBase,
            baseDirUrl,
            siteHost,
            navLabels,
            seenUrlsGlobal
          );
          if (sec.textPreview || sec.files.length > 0) {
            sections.push({ ...sec, title: headingText });
          }
        });
      } else {
        const sec = processSectionElement(
          root,
          "overview",
          0,
          normalizedBase,
          baseDirUrl,
          siteHost,
          navLabels,
          seenUrlsGlobal
        );
        if (sec.textPreview || sec.files.length > 0) {
          sections.push({ ...sec, title: "Overview", isHeroOnly: false });
        }
      }
    }
  }

  // Deduplicate allFiles and allSubpages across sections
  const allFilesMap = new Map<string, WebsiteFileItem>();
  const allSubpagesMap = new Map<string, WebsiteSubpageItem>();
  for (const sec of sections) {
    for (const f of sec.files) {
      if (!allFilesMap.has(f.url)) {
        allFilesMap.set(f.url, f);
      }
    }
    for (const sp of sec.subpages) {
      if (!allSubpagesMap.has(sp.id)) {
        allSubpagesMap.set(sp.id, sp);
      }
    }
  }

  return {
    title,
    baseUrl: normalizedBase,
    baseDirUrl,
    host: siteHost,
    sections,
    allFiles: Array.from(allFilesMap.values()),
    allSubpages: Array.from(allSubpagesMap.values()),
    detectedCanvasCourseId,
  };
}

/**
 * Parses a same-base-URL external subpage (e.g. `.../comp2211/labs/lab1/`) for clean
 * rendering inside `WebPagePanel`, extracting headings, downloadable files, and same-base links.
 */
export function parseExternalSubpageHtml(
  html: string,
  pageUrl: string,
  courseBaseUrl: string
): ParsedExternalSubpage {
  const baseDirUrl = computeBaseDirectoryUrl(courseBaseUrl || pageUrl);
  let siteHost = "";
  try {
    siteHost = new URL(pageUrl).host.toLowerCase();
  } catch {
    // ignore
  }

  if (typeof DOMParser === "undefined" || !html.trim()) {
    return {
      title: extractFileNameFromUrl(pageUrl),
      url: pageUrl,
      html: "",
      files: [],
      headings: [],
    };
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  const titleFromTag = cleanWhitespace(doc.querySelector("title")?.textContent ?? "");
  const h1Text = cleanWhitespace(doc.querySelector("h1")?.textContent ?? "");
  const title = h1Text || titleFromTag || extractFileNameFromUrl(pageUrl);

  const rootCandidate =
    doc.querySelector("main") ??
    doc.querySelector("article") ??
    doc.querySelector(".content, #content, .main-content") ??
    doc.body;

  const clone = (rootCandidate ? rootCandidate.cloneNode(true) : doc.createElement("div")) as Element;

  // Strip navigation chrome, scripts, styles, forms, and footers
  for (const junk of Array.from(
    clone.querySelectorAll(
      "script, style, noscript, nav, .navbar, #sidebar, .sidebar, footer, .footer"
    )
  )) {
    junk.remove();
  }

  const headings: Array<{ id: string; text: string; level: number }> = [];
  const usedHeadingIds = new Set<string>();
  for (const h of Array.from(clone.querySelectorAll("h1, h2, h3"))) {
    const text = cleanWhitespace(h.textContent ?? "");
    if (!text) continue;
    const level = Number(h.tagName.slice(1));
    let id = h.getAttribute("id") || slugifySectionId(text, headings.length);
    let suffix = 2;
    while (usedHeadingIds.has(id)) {
      id = `${id}-${suffix++}`;
    }
    usedHeadingIds.add(id);
    h.setAttribute("id", id);
    headings.push({ id, text, level });
  }

  const files: WebsiteFileItem[] = [];
  const seenFiles = new Set<string>();

  for (const a of Array.from(clone.querySelectorAll("a"))) {
    const href = a.getAttribute("href");
    if (!href) continue;

    if (href.startsWith("#")) {
      a.setAttribute("data-subpage-anchor", href.slice(1).trim());
      continue;
    }

    const resolved = resolveUrlSafe(href, pageUrl);
    if (!resolved) continue;

    a.setAttribute("href", resolved);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");

    const ext = extractExtensionFromUrl(resolved);
    if (ext && ext in DOWNLOADABLE_EXT_MIME) {
      const fileName = extractFileNameFromUrl(resolved);
      const mimeType = DOWNLOADABLE_EXT_MIME[ext];
      const previewable = PREVIEWABLE_EXTS.has(ext);
      a.setAttribute("data-ext-file-url", resolved);
      a.setAttribute("data-ext-file-name", fileName);
      a.setAttribute("data-ext-file-mime", mimeType);

      if (!seenFiles.has(resolved)) {
        seenFiles.add(resolved);
        const rawLabel = cleanWhitespace(a.textContent ?? "");
        const displayTitle = buildFileDisplayTitle(a, rawLabel, fileName, title);
        files.push({
          id: resolved,
          title: displayTitle,
          fileName,
          url: resolved,
          ext,
          mimeType,
          previewable,
          sectionId: "subpage",
          sectionTitle: title,
        });
      }
    } else if (isSameBaseSubpageUrl(resolved, baseDirUrl)) {
      const rawLabel = cleanWhitespace(a.textContent ?? "");
      const displayTitle = buildSubpageDisplayTitle(a, rawLabel, resolved, title);
      a.setAttribute("data-ext-subpage-url", resolved);
      a.setAttribute("data-ext-subpage-title", displayTitle);
    }
  }

  for (const img of Array.from(clone.querySelectorAll("img"))) {
    const src = img.getAttribute("src");
    if (!src) continue;
    const resolved = resolveUrlSafe(src, pageUrl);
    if (!resolved) continue;
    try {
      const u = new URL(resolved);
      if (u.host.toLowerCase() === siteHost) {
        img.setAttribute("src", toExternalMediaProxyUrl(resolved));
      } else {
        img.setAttribute("src", resolved);
      }
    } catch {
      img.setAttribute("src", resolved);
    }
    img.setAttribute("loading", "lazy");
  }

  const sanitizedHtml = DOMPurify.sanitize(clone.innerHTML, {
    USE_PROFILES: { html: true },
    ADD_ATTR: [
      "id",
      "target",
      "rel",
      "loading",
      "data-ext-file-url",
      "data-ext-file-name",
      "data-ext-file-mime",
      "data-ext-subpage-url",
      "data-ext-subpage-title",
      "data-subpage-anchor",
      "colspan",
      "rowspan",
    ],
  });

  return {
    title,
    url: pageUrl,
    html: sanitizedHtml,
    files,
    headings,
  };
}

/**
 * Filters parsed website sections down to the additional sections that Canvas doesn't
 * already provide (unless `showOverlapping` is enabled), excluding decorative hero banners
 * and user-hidden sections.
 */
export function selectAdditionalWebsiteSections(
  sections: ParsedWebsiteSection[],
  visibleCanvasTabIds: Set<string>,
  options?: {
    showOverlapping?: boolean;
    hiddenSectionIds?: string[];
  }
): ParsedWebsiteSection[] {
  const hidden = new Set(options?.hiddenSectionIds ?? []);
  const showOverlapping = options?.showOverlapping ?? false;

  return sections.filter((sec) => {
    if (hidden.has(sec.id)) return false;
    if (sec.isHeroOnly) return false;
    if (!showOverlapping && sec.canvasOverlap && visibleCanvasTabIds.has(sec.canvasOverlap)) {
      return false;
    }
    return true;
  });
}
