import { invoke } from "@tauri-apps/api/core";
import { canvasApi } from "@/lib/canvasApi";
import { resolveModuleFile } from "@/lib/courseSync";
import { websiteFileToCanvasFile, type WebsiteFileItem } from "@/lib/courseWebsiteParser";
import { classifyFileType } from "@/lib/fileTypes";
import { toExternalMediaProxyUrl, toMediaProxyUrl } from "@/lib/htmlSanitizer";
import { annotatedPdfKeyFor, isPdfFile } from "@/lib/localData";
import type { CanvasFile, CanvasModuleItem } from "@/types/canvas";

export interface IndexedFile {
  key: string;
  version: string;
  pageCount: number;
  textPages: number;
  file: CanvasFile;
}

export interface FilePageHit {
  key: string;
  file: CanvasFile;
  /** 0-based. */
  page: number;
  snippet: string;
}

export interface FileSearchResult {
  exact: boolean;
  truncated: boolean;
  hits: FilePageHit[];
}

export const fileIndexApi = {
  list: (accountId: string, courseId: number) =>
    invoke<IndexedFile[]>("list_indexed_files", { accountId, courseId }),
  save: (
    accountId: string,
    courseId: number,
    file: { key: string; version: string; file: CanvasFile; pages: string[] }
  ) => invoke<void>("index_course_file", { accountId, courseId, file }),
  remove: (accountId: string, courseId: number, keys: string[]) =>
    invoke<void>("remove_indexed_files", { accountId, courseId, keys }),
  search: (accountId: string, courseId: number, query: string) =>
    invoke<FileSearchResult>("search_course_files", { accountId, courseId, query }),
};

/** Files are read into memory whole; decks this big are nearly always embedded video. */
export const MAX_INDEX_BYTES = 200 * 1024 * 1024;

export interface SearchableFile {
  key: string;
  file: CanvasFile;
  kind: "pdf" | "pptx";
  /** Null for course website files, which don't say when they changed. */
  version: string | null;
}

export interface SkippedFile {
  key: string;
  file: CanvasFile;
  reason: string;
}

export interface CourseFileListing {
  searchable: SearchableFile[];
  skipped: SkippedFile[];
  /** Where the listing is complete, so indexed files missing from it are gone. */
  complete: { canvas: boolean; website: boolean };
}

function sortFile(file: CanvasFile, listing: CourseFileListing): void {
  const key = annotatedPdfKeyFor(file);
  const { category, ext } = classifyFileType(file);
  const isPdf = isPdfFile(file);
  if (!isPdf && category !== "slides") return;
  const skip = (reason: string) => listing.skipped.push({ key, file, reason });

  const mime = file["content-type"] ?? file.content_type ?? "";
  const isPptx = ext === "pptx" || ext === "ppsx" || mime.includes("presentationml");
  if (!isPdf && !isPptx) return void skip("Older slide format; only PDF and .pptx can be read");
  if (file.locked_for_user || !file.url) return void skip("Locked by your instructor");
  if (file.size > MAX_INDEX_BYTES) return void skip("Too large to read");
  listing.searchable.push({
    key,
    file,
    kind: isPdf ? "pdf" : "pptx",
    version: file.is_external ? null : `${file.updated_at ?? ""}|${file.size}`,
  });
}

/**
 * Finds a course's PDFs and slides in Files, Modules (some courses hide Files)
 * and the linked course website (`null` when there is none or it isn't loaded).
 */
export async function listCourseFiles(
  courseId: number,
  websiteFiles: WebsiteFileItem[] | null
): Promise<CourseFileListing> {
  const [filesR, modulesR] = await Promise.allSettled([
    canvasApi.getCourseFiles(courseId),
    canvasApi.getModules(courseId),
  ]);
  if (filesR.status === "rejected" && modulesR.status === "rejected" && !websiteFiles) {
    throw filesR.reason;
  }

  const byId = new Map<number, CanvasFile>();
  if (filesR.status === "fulfilled") for (const f of filesR.value) byId.set(f.id, f);

  const moduleItems: CanvasModuleItem[] =
    modulesR.status === "fulfilled"
      ? modulesR.value
          .flatMap((m) => m.items ?? [])
          .filter((it) => it.type === "File" && !(it.content_id && byId.has(it.content_id)))
      : [];
  let unresolved = 0;
  for (let i = 0; i < moduleItems.length; i += 6) {
    const batch = await Promise.all(
      moduleItems.slice(i, i + 6).map((it) => resolveModuleFile(courseId, it))
    );
    for (const f of batch) {
      if (f) byId.set(f.id, f);
      else unresolved++;
    }
  }

  const listing: CourseFileListing = {
    searchable: [],
    skipped: [],
    complete: {
      canvas:
        filesR.status === "fulfilled" && modulesR.status === "fulfilled" && unresolved === 0,
      website: websiteFiles !== null,
    },
  };
  for (const f of byId.values()) sortFile(f, listing);
  const seen = new Set<string>();
  for (const w of websiteFiles ?? []) {
    if (seen.has(w.url)) continue;
    seen.add(w.url);
    sortFile(websiteFileToCanvasFile(w), listing);
  }
  return listing;
}

/** Files that aren't indexed yet, or that Canvas says have changed since. */
export function filesToIndex(
  listing: CourseFileListing,
  indexed: IndexedFile[]
): SearchableFile[] {
  const versions = new Map(indexed.map((f) => [f.key, f.version]));
  return listing.searchable.filter((f) => {
    const have = versions.get(f.key);
    return have === undefined || (f.version !== null && f.version !== have);
  });
}

/** Indexed files that are no longer in the course. */
export function removedFileKeys(listing: CourseFileListing, indexed: IndexedFile[]): string[] {
  const present = new Set([...listing.searchable, ...listing.skipped].map((f) => f.key));
  return indexed
    .filter((f) => !present.has(f.key))
    .filter((f) => (f.file.is_external ? listing.complete.website : listing.complete.canvas))
    .map((f) => f.key);
}

export async function readFilePages({ file, kind }: SearchableFile): Promise<string[]> {
  const res = await fetch(
    file.is_external ? toExternalMediaProxyUrl(file.url) : toMediaProxyUrl(file.url)
  );
  if (!res.ok) throw new Error(`Couldn't download the file (HTTP ${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (kind === "pptx") {
    const { extractPptxPages } = await import("@/lib/pptxText");
    return extractPptxPages(bytes);
  }
  const { extractPdfPages } = await import("@/lib/pdfEngine");
  return extractPdfPages(bytes);
}
