export type FileCategory =
  | "pdf"
  | "video"
  | "audio"
  | "image"
  | "slides"
  | "sheet"
  | "doc"
  | "code"
  | "archive"
  | "text"
  | "other";

export interface FileTypeInput {
  display_name?: string | null;
  filename?: string | null;
  title?: string | null;
  url?: string | null;
  ext?: string | null;
  content_type?: string | null;
  "content-type"?: string | null;
}

export interface FileTypeInfo {
  category: FileCategory;
  /** Lowercase normalized extension without leading dot (e.g. "pdf", "tar.gz", "mp4"). */
  ext: string;
  /** Short uppercase badge text (e.g. "PDF", "MP4", "TGZ"). Empty when unknown. */
  extLabel: string;
  /** Human-readable category label (e.g. "PDF document", "Video"). */
  label: string;
  /** Whether the built-in preview panel can render this file directly without a blank iframe. */
  inlinePreviewSupported: boolean;
}

const COMPOUND_EXTENSIONS = ["tar.gz", "tar.bz2", "tar.xz", "tar.zst"] as const;

const EXT_TO_CATEGORY: Record<string, FileCategory> = {
  // PDF
  pdf: "pdf",

  // Video
  mp4: "video",
  m4v: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  wmv: "video",
  flv: "video",
  ogv: "video",

  // Audio
  mp3: "audio",
  wav: "audio",
  m4a: "audio",
  aac: "audio",
  ogg: "audio",
  oga: "audio",
  flac: "audio",
  opus: "audio",
  wma: "audio",

  // Image
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  heic: "image",
  avif: "image",
  tif: "image",
  tiff: "image",

  // Presentations / Slides
  ppt: "slides",
  pptx: "slides",
  pps: "slides",
  ppsx: "slides",
  key: "slides",
  odp: "slides",

  // Spreadsheets
  xls: "sheet",
  xlsx: "sheet",
  xlsm: "sheet",
  csv: "sheet",
  tsv: "sheet",
  ods: "sheet",
  numbers: "sheet",

  // Documents
  doc: "doc",
  docx: "doc",
  rtf: "doc",
  odt: "doc",
  pages: "doc",
  epub: "doc",

  // Code & notebooks
  py: "code",
  ipynb: "code",
  js: "code",
  mjs: "code",
  cjs: "code",
  jsx: "code",
  ts: "code",
  tsx: "code",
  c: "code",
  h: "code",
  cc: "code",
  cpp: "code",
  cxx: "code",
  hpp: "code",
  java: "code",
  kt: "code",
  scala: "code",
  cs: "code",
  go: "code",
  rs: "code",
  rb: "code",
  php: "code",
  swift: "code",
  m: "code",
  r: "code",
  sql: "code",
  sh: "code",
  bash: "code",
  zsh: "code",
  ps1: "code",
  bat: "code",
  asm: "code",
  s: "code",
  v: "code",
  sv: "code",
  vhd: "code",
  vhdl: "code",
  json: "code",
  xml: "code",
  yaml: "code",
  yml: "code",
  toml: "code",
  ini: "code",
  cfg: "code",
  html: "code",
  htm: "code",
  css: "code",
  scss: "code",
  less: "code",
  tex: "code",
  bib: "code",
  makefile: "code",
  cmake: "code",
  dockerfile: "code",
  matlab: "code",

  // Archives & packaged binaries
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  tar: "archive",
  gz: "archive",
  tgz: "archive",
  bz2: "archive",
  xz: "archive",
  "tar.gz": "archive",
  "tar.bz2": "archive",
  "tar.xz": "archive",
  "tar.zst": "archive",
  jar: "archive",
  war: "archive",
  iso: "archive",
  dmg: "archive",

  // Plain text / notes
  txt: "text",
  md: "text",
  markdown: "text",
  log: "text",
  rst: "text",
  org: "text",
};

const CATEGORY_LABELS: Record<FileCategory, string> = {
  pdf: "PDF document",
  video: "Video",
  audio: "Audio",
  image: "Image",
  slides: "Presentation",
  sheet: "Spreadsheet",
  doc: "Document",
  code: "Code / data",
  archive: "Archive",
  text: "Text file",
  other: "File",
};

const INLINE_PREVIEW_EXTS = new Set([
  "pdf",
  "mp4",
  "m4v",
  "webm",
  "mov",
  "ogv",
  "mp3",
  "wav",
  "m4a",
  "aac",
  "ogg",
  "oga",
  "flac",
  "opus",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
  "avif",
  "txt",
  "md",
  "markdown",
  "log",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "html",
  "htm",
  "css",
  "js",
  "ts",
  "py",
  "c",
  "h",
  "cpp",
  "hpp",
  "java",
  "sql",
  "sh",
  "tex",
  "rs",
  "go",
  "asm",
  "s",
]);

const NON_PREVIEW_MIMES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/x-tar",
  "application/gzip",
  "application/x-gzip",
  "application/x-7z-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/java-archive",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.presentation",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/x-msdownload",
  "application/x-executable",
  "application/octet-stream",
]);

function stripUrlNoise(raw: string): string {
  const withoutHash = raw.split("#", 1)[0];
  const withoutQuery = withoutHash.split("?", 1)[0];
  try {
    return decodeURIComponent(withoutQuery);
  } catch {
    return withoutQuery;
  }
}

function extFromCandidate(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = stripUrlNoise(raw).trim();
  if (!cleaned) return "";

  const segment = cleaned.split(/[\\/]/).filter(Boolean).pop() ?? "";
  if (!segment) return "";

  const lower = segment.toLowerCase();
  for (const compound of COMPOUND_EXTENSIONS) {
    if (lower.endsWith(`.${compound}`)) return compound;
  }

  const lastDot = lower.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === lower.length - 1) return "";
  const ext = lower.slice(lastDot + 1);
  // Ignore invalid or overly long pseudo-extensions (e.g. "Week 1.5 Introduction")
  if (!/^[a-z0-9]{1,10}$/.test(ext)) return "";
  // Avoid treating Canvas/download endpoints or pure numeric fragments as file extensions
  if (/^\d+$/.test(ext)) return "";
  return ext;
}

export function extractFileExtension(input: FileTypeInput): string {
  const direct = (input.ext ?? "").trim().replace(/^\.+/, "").toLowerCase();
  if (direct && /^[a-z0-9.]{1,12}$/.test(direct)) return direct;

  return (
    extFromCandidate(input.filename) ||
    extFromCandidate(input.display_name) ||
    extFromCandidate(input.title) ||
    extFromCandidate(input.url)
  );
}

function categoryFromMime(rawMime: string): FileCategory | null {
  const mime = rawMime.split(";", 1)[0].trim().toLowerCase();
  if (!mime) return null;
  if (mime === "application/pdf" || mime.includes("pdf")) return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  if (
    mime.includes("presentation") ||
    mime.includes("powerpoint") ||
    mime === "application/vnd.oasis.opendocument.presentation"
  ) {
    return "slides";
  }
  if (
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    mime === "text/csv" ||
    mime === "text/tab-separated-values" ||
    mime === "application/vnd.oasis.opendocument.spreadsheet"
  ) {
    return "sheet";
  }
  if (
    mime === "application/msword" ||
    mime.includes("wordprocessingml") ||
    mime === "application/rtf" ||
    mime === "application/vnd.oasis.opendocument.text" ||
    mime === "application/epub+zip"
  ) {
    return "doc";
  }
  if (
    mime === "application/zip" ||
    mime.includes("compressed") ||
    mime.includes("tar") ||
    mime.includes("gzip") ||
    mime.includes("rar") ||
    mime === "application/java-archive"
  ) {
    return "archive";
  }
  if (
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "application/xml" ||
    mime === "text/xml" ||
    mime === "text/html" ||
    mime === "text/css" ||
    mime === "text/x-python" ||
    mime === "text/x-c" ||
    mime === "text/x-java-source"
  ) {
    return "code";
  }
  if (mime.startsWith("text/")) return "text";
  return null;
}

function defaultExtForCategory(category: FileCategory, mime: string): string {
  if (category === "pdf") return "pdf";
  if (category === "video" && mime.includes("mp4")) return "mp4";
  if (category === "video" && mime.includes("webm")) return "webm";
  if (category === "video" && mime.includes("quicktime")) return "mov";
  if (category === "audio" && mime.includes("mpeg")) return "mp3";
  if (category === "audio" && mime.includes("wav")) return "wav";
  if (category === "image" && mime.includes("png")) return "png";
  if (category === "image" && mime.includes("jpeg")) return "jpg";
  if (category === "image" && mime.includes("svg")) return "svg";
  if (category === "image" && mime.includes("webp")) return "webp";
  if (category === "archive" && mime.includes("zip")) return "zip";
  return "";
}

function formatExtLabel(ext: string): string {
  if (!ext) return "";
  if (ext === "tar.gz") return "TGZ";
  if (ext === "tar.bz2") return "TBZ2";
  if (ext === "tar.xz") return "TXZ";
  if (ext === "tar.zst") return "TZST";
  if (ext === "jpeg") return "JPG";
  if (ext === "markdown") return "MD";
  return ext.toUpperCase().slice(0, 5);
}

export function classifyFileType(input: FileTypeInput): FileTypeInfo {
  const rawMime = (input["content-type"] ?? input.content_type ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const extractedExt = extractFileExtension(input);
  const extCategory = extractedExt ? EXT_TO_CATEGORY[extractedExt] : undefined;
  const mimeCategory = categoryFromMime(rawMime);

  const category: FileCategory = extCategory ?? mimeCategory ?? "other";
  const ext = extractedExt || defaultExtForCategory(category, rawMime);

  const mimePreviewable =
    rawMime === "application/pdf" ||
    rawMime.startsWith("video/") ||
    rawMime.startsWith("audio/") ||
    rawMime.startsWith("image/") ||
    (rawMime.startsWith("text/") && rawMime !== "text/csv");

  const inlinePreviewSupported =
    category === "pdf" ||
    category === "video" ||
    category === "audio" ||
    category === "image"
      ? true
      : category === "archive" ||
          category === "slides" ||
          category === "doc" ||
          category === "sheet"
        ? false
        : rawMime && NON_PREVIEW_MIMES.has(rawMime)
          ? false
          : (extractedExt ? INLINE_PREVIEW_EXTS.has(extractedExt) : false) ||
            mimePreviewable;

  return {
    category,
    ext,
    extLabel: formatExtLabel(ext),
    label: CATEGORY_LABELS[category],
    inlinePreviewSupported,
  };
}

export type FileTypeFilterId =
  | "all"
  | "pdf_slides"
  | "pdf"
  | "slides"
  | "video"
  | "image"
  | "code"
  | "docs";

export const FILE_TYPE_COMPACT_FILTERS: ReadonlyArray<{
  id: FileTypeFilterId;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "pdf_slides", label: "PDF & Slides" },
  { id: "video", label: "Video" },
  { id: "code", label: "Code & Zip" },
];

export const FILE_TYPE_FILTERS: ReadonlyArray<{
  id: FileTypeFilterId;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "pdf_slides", label: "PDF & Slides" },
  { id: "pdf", label: "PDF" },
  { id: "slides", label: "Slides" },
  { id: "video", label: "Video" },
  { id: "image", label: "Images" },
  { id: "code", label: "Code & Zip" },
  { id: "docs", label: "Docs" },
];

export function matchesFileTypeFilter(
  info: FileTypeInfo,
  filterId: FileTypeFilterId | string
): boolean {
  if (filterId === "all") return true;
  if (filterId === "pdf_slides") return info.category === "pdf" || info.category === "slides";
  if (filterId === "pdf") return info.category === "pdf";
  if (filterId === "slides") return info.category === "slides";
  if (filterId === "video") return info.category === "video" || info.category === "audio";
  if (filterId === "image") return info.category === "image";
  if (filterId === "code") return info.category === "code" || info.category === "archive";
  if (filterId === "docs") {
    return info.category === "doc" || info.category === "sheet" || info.category === "text";
  }
  return true;
}

export function fileCategoryCssVars(category: FileCategory): {
  icon: string;
  text: string;
  bg: string;
} {
  switch (category) {
    case "pdf":
      return {
        icon: "var(--file-pdf)",
        text: "var(--file-pdf-text)",
        bg: "var(--file-pdf-bg)",
      };
    case "video":
      return {
        icon: "var(--file-video)",
        text: "var(--file-video-text)",
        bg: "var(--file-video-bg)",
      };
    case "audio":
      return {
        icon: "var(--file-audio)",
        text: "var(--file-audio-text)",
        bg: "var(--file-audio-bg)",
      };
    case "image":
      return {
        icon: "var(--file-image)",
        text: "var(--file-image-text)",
        bg: "var(--file-image-bg)",
      };
    case "slides":
      return {
        icon: "var(--file-slides)",
        text: "var(--file-slides-text)",
        bg: "var(--file-slides-bg)",
      };
    case "sheet":
      return {
        icon: "var(--file-sheet)",
        text: "var(--file-sheet-text)",
        bg: "var(--file-sheet-bg)",
      };
    case "doc":
      return {
        icon: "var(--file-doc)",
        text: "var(--file-doc-text)",
        bg: "var(--file-doc-bg)",
      };
    case "code":
      return {
        icon: "var(--file-code)",
        text: "var(--file-code-text)",
        bg: "var(--file-code-bg)",
      };
    case "archive":
      return {
        icon: "var(--file-archive)",
        text: "var(--file-archive-text)",
        bg: "var(--file-archive-bg)",
      };
    case "text":
      return {
        icon: "var(--file-text)",
        text: "var(--file-text-text)",
        bg: "var(--file-text-bg)",
      };
    default:
      return {
        icon: "var(--text-3)",
        text: "var(--text-2)",
        bg: "var(--bg-badge)",
      };
  }
}
