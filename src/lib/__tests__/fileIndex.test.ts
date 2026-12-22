import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasApi } from "@/lib/canvasApi";
import { filesToIndex, listCourseFiles, removedFileKeys, type IndexedFile } from "@/lib/fileIndex";
import type { WebsiteFileItem } from "@/lib/courseWebsiteParser";
import type { CanvasFile, CanvasModule } from "@/types/canvas";

const file = (id: number, name: string, extra: Partial<CanvasFile> = {}): CanvasFile => ({
  id,
  display_name: name,
  filename: name,
  url: `https://canvas.example/files/${id}`,
  size: 100,
  updated_at: "2026-09-01T00:00:00Z",
  ...extra,
});

const modules = (...ids: number[]) =>
  [
    {
      id: 1,
      items: ids.map((id) => ({ id: id + 1000, type: "File", title: `f${id}`, content_id: id })),
    },
  ] as unknown as CanvasModule[];

const webFile = {
  title: "Slides",
  fileName: "lec01.pdf",
  url: "https://course.example/lec01.pdf",
  mimeType: "application/pdf",
} as WebsiteFileItem;

const asIndexed = (f: { key: string; version: string | null; file: CanvasFile }): IndexedFile => ({
  key: f.key,
  version: f.version ?? "",
  pageCount: 1,
  textPages: 1,
  file: f.file,
});

afterEach(() => vi.restoreAllMocks());

describe("listCourseFiles", () => {
  it("combines Files, Modules and the website without duplicates", async () => {
    vi.spyOn(canvasApi, "getCourseFiles").mockResolvedValue([
      file(1, "a.pdf"),
      file(2, "b.pptx"),
      file(3, "old.ppt"),
      file(4, "notes.txt"),
      file(5, "locked.pdf", { locked_for_user: true }),
    ]);
    vi.spyOn(canvasApi, "getModules").mockResolvedValue(modules(1, 9));
    const getFile = vi.spyOn(canvasApi, "getCourseFile").mockResolvedValue(file(9, "module.pdf"));

    const listing = await listCourseFiles(7, [webFile, webFile]);
    expect(listing.searchable.map((f) => [f.file.filename, f.kind])).toEqual([
      ["a.pdf", "pdf"],
      ["b.pptx", "pptx"],
      ["module.pdf", "pdf"],
      ["lec01.pdf", "pdf"],
    ]);
    expect(listing.skipped.map((f) => f.file.filename)).toEqual(["old.ppt", "locked.pdf"]);
    expect(getFile).toHaveBeenCalledTimes(1);
  });

  it("uses Modules when the Files tab is hidden, and keeps what was indexed before", async () => {
    vi.spyOn(canvasApi, "getCourseFiles").mockRejectedValue(new Error("403"));
    vi.spyOn(canvasApi, "getModules").mockResolvedValue(modules(9));
    vi.spyOn(canvasApi, "getCourseFile").mockResolvedValue(file(9, "module.pdf"));

    const listing = await listCourseFiles(7, null);
    expect(listing.searchable.map((f) => f.key)).toEqual(["file:9"]);
    const earlier = [
      asIndexed({ key: "file:1", version: "x", file: file(1, "a.pdf") }),
      asIndexed({ key: "ext:1", version: "", file: file(-1, "w.pdf", { is_external: true }) }),
    ];
    expect(removedFileKeys(listing, earlier)).toEqual([]);
  });

  it("only re-reads new and changed files, and drops deleted ones", async () => {
    const getFiles = vi
      .spyOn(canvasApi, "getCourseFiles")
      .mockResolvedValue([file(1, "a.pdf"), file(2, "b.pdf")]);
    vi.spyOn(canvasApi, "getModules").mockResolvedValue([]);
    const first = await listCourseFiles(7, [webFile]);
    const indexed = first.searchable.map(asIndexed);
    expect(filesToIndex(first, [])).toHaveLength(3);
    expect(filesToIndex(first, indexed)).toEqual([]);

    getFiles.mockResolvedValue([file(2, "b.pdf", { updated_at: "2026-10-01T00:00:00Z" }), file(3, "c.pdf")]);
    const second = await listCourseFiles(7, []);
    expect(filesToIndex(second, indexed).map((f) => f.key)).toEqual(["file:2", "file:3"]);
    expect(removedFileKeys(second, indexed)).toEqual(["file:1", indexed[2].key]);
  });

  it("reports the error when nothing can be listed", async () => {
    vi.spyOn(canvasApi, "getCourseFiles").mockRejectedValue(new Error("offline"));
    vi.spyOn(canvasApi, "getModules").mockRejectedValue(new Error("offline"));
    await expect(listCourseFiles(7, null)).rejects.toThrow("offline");
  });
});
