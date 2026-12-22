import { describe, expect, it } from "vitest";
import {
  classifyFileType,
  extractFileExtension,
  matchesFileTypeFilter,
} from "@/lib/fileTypes";

describe("fileTypes classification and filtering", () => {
  it("classifies common academic file extensions accurately", () => {
    expect(classifyFileType({ display_name: "Lecture 01.pdf" })).toMatchObject({
      category: "pdf",
      ext: "pdf",
      extLabel: "PDF",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "Week 3 Recording.mp4" })).toMatchObject({
      category: "video",
      ext: "mp4",
      extLabel: "MP4",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "Demo.MOV" })).toMatchObject({
      category: "video",
      ext: "mov",
      extLabel: "MOV",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "Lecture.webm" })).toMatchObject({
      category: "video",
      ext: "webm",
      extLabel: "WEBM",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "Podcast.mp3" })).toMatchObject({
      category: "audio",
      ext: "mp3",
      extLabel: "MP3",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "diagram.png" })).toMatchObject({
      category: "image",
      ext: "png",
      extLabel: "PNG",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "photo.jpeg" })).toMatchObject({
      category: "image",
      ext: "jpeg",
      extLabel: "JPG",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "Deck.pptx" })).toMatchObject({
      category: "slides",
      ext: "pptx",
      extLabel: "PPTX",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "Report.docx" })).toMatchObject({
      category: "doc",
      ext: "docx",
      extLabel: "DOCX",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "Scores.xlsx" })).toMatchObject({
      category: "sheet",
      ext: "xlsx",
      extLabel: "XLSX",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "Starter.zip" })).toMatchObject({
      category: "archive",
      ext: "zip",
      extLabel: "ZIP",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "lab03.tar.gz" })).toMatchObject({
      category: "archive",
      ext: "tar.gz",
      extLabel: "TGZ",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "solution.py" })).toMatchObject({
      category: "code",
      ext: "py",
      extLabel: "PY",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "notebook.ipynb" })).toMatchObject({
      category: "code",
      ext: "ipynb",
      extLabel: "IPYNB",
      inlinePreviewSupported: false,
    });
    expect(classifyFileType({ display_name: "main.cpp" })).toMatchObject({
      category: "code",
      ext: "cpp",
      extLabel: "CPP",
      inlinePreviewSupported: true,
    });
    expect(classifyFileType({ display_name: "README.txt" })).toMatchObject({
      category: "text",
      ext: "txt",
      extLabel: "TXT",
      inlinePreviewSupported: true,
    });
  });

  it("falls back to MIME type when filename lacks an extension", () => {
    expect(
      classifyFileType({ display_name: "Week 1 Slides", "content-type": "application/pdf" })
    ).toMatchObject({
      category: "pdf",
      extLabel: "PDF",
      inlinePreviewSupported: true,
    });
    expect(
      classifyFileType({ display_name: "Lecture Capture", content_type: "video/mp4" })
    ).toMatchObject({
      category: "video",
      extLabel: "MP4",
      inlinePreviewSupported: true,
    });
    expect(
      classifyFileType({ display_name: "Archive Bundle", content_type: "application/zip" })
    ).toMatchObject({
      category: "archive",
      extLabel: "ZIP",
      inlinePreviewSupported: false,
    });
  });

  it("extracts extensions cleanly from URLs with query strings and ignores non-extensions", () => {
    expect(
      extractFileExtension({ url: "https://example.edu/files/lec09_paging.pdf?token=abc#page=2" })
    ).toBe("pdf");
    expect(extractFileExtension({ title: "Week 1.5 Introduction" })).toBe("");
    expect(classifyFileType({ title: "Mystery Handout" })).toMatchObject({
      category: "other",
      extLabel: "",
    });
  });

  it("matches shared file-type filter presets accurately", () => {
    const pdf = classifyFileType({ display_name: "notes.pdf" });
    const mp4 = classifyFileType({ display_name: "lecture.mp4" });
    const zip = classifyFileType({ display_name: "starter.zip" });
    const py = classifyFileType({ display_name: "lab.py" });
    const pptx = classifyFileType({ display_name: "slides.pptx" });
    const docx = classifyFileType({ display_name: "essay.docx" });

    expect(matchesFileTypeFilter(pdf, "pdf")).toBe(true);
    expect(matchesFileTypeFilter(mp4, "pdf")).toBe(false);
    expect(matchesFileTypeFilter(mp4, "video")).toBe(true);
    expect(matchesFileTypeFilter(zip, "code")).toBe(true);
    expect(matchesFileTypeFilter(py, "code")).toBe(true);
    expect(matchesFileTypeFilter(pptx, "slides")).toBe(true);
    expect(matchesFileTypeFilter(docx, "docs")).toBe(true);
    expect(matchesFileTypeFilter(pdf, "all")).toBe(true);
  });
});
