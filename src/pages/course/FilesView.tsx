import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Download,
  Eye,
  File,
  FileText,
  Folder,
  Image as ImageIcon,
  Search,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatBytes, formatDateShort } from "@/lib/format";
import { toMediaProxyUrl } from "@/lib/htmlSanitizer";
import type { CanvasFile } from "@/types/canvas";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const FilesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [previewFile, setPreviewFile] = useState<CanvasFile | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);

  const foldersQ = useQuery({
    queryKey: ["folders", cid],
    queryFn: () => canvasApi.getFolders(cid),
  });

  const filesQ = useQuery({
    queryKey: ["files", cid, selectedFolderId, search],
    queryFn: () =>
      selectedFolderId
        ? canvasApi.getFolderFiles(selectedFolderId, search || undefined)
        : canvasApi.getCourseFiles(cid, search || undefined),
  });

  const handleDownload = async (file: CanvasFile) => {
    const dest = await saveFileDialog({ defaultPath: file.display_name });
    if (!dest) return;
    setDownloadMsg(`Downloading ${file.display_name}...`);
    try {
      await canvasApi.downloadFile(file.url, dest, `dl-${file.id}`);
      setDownloadMsg(`Saved ${file.display_name}`);
      setTimeout(() => setDownloadMsg(null), 3000);
    } catch (e) {
      setDownloadMsg(`Download failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const fileIcon = (f: CanvasFile) => {
    const ct = f["content-type"] ?? f.content_type ?? "";
    if (ct.startsWith("image/")) return <ImageIcon size={16} className="text-emerald-600" />;
    if (ct.includes("pdf") || ct.startsWith("text/")) {
      return <FileText size={16} className="text-blue-600" />;
    }
    return <File size={16} className="text-canvas-muted" />;
  };

  const folders = foldersQ.data ?? [];
  const files = filesQ.data ?? [];

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-border bg-canvas-surface px-6 py-3">
        <h2 className="text-lg font-bold">Files</h2>
        <div className="flex items-center gap-3">
          {downloadMsg && (
            <span className="text-xs font-medium text-canvas-primary">{downloadMsg}</span>
          )}
          <div className="flex items-center gap-2 rounded-lg border border-canvas-border bg-canvas-bg px-2.5 py-1.5">
            <Search size={14} className="text-canvas-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search files..."
              className="w-48 bg-transparent text-xs outline-none"
            />
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Folder Sidebar */}
        <aside className="w-60 shrink-0 overflow-y-auto border-r border-canvas-border bg-canvas-surface p-2.5">
          <button
            onClick={() => setSelectedFolderId(null)}
            className={`mb-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium ${
              selectedFolderId === null
                ? "bg-canvas-primary/10 text-canvas-primary"
                : "text-canvas-muted hover:bg-canvas-surface-alt"
            }`}
          >
            <Folder size={14} /> All Course Files
          </button>
          {folders.map((folder) => (
            <button
              key={folder.id}
              onClick={() => setSelectedFolderId(folder.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs ${
                selectedFolderId === folder.id
                  ? "bg-canvas-primary/10 font-semibold text-canvas-primary"
                  : "text-canvas-text hover:bg-canvas-surface-alt"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Folder size={14} className="shrink-0" />
                <span className="truncate">{folder.name}</span>
              </span>
              <span className="text-[10px] text-canvas-muted">{folder.files_count}</span>
            </button>
          ))}
        </aside>

        {/* File Table */}
        <div className="min-w-0 flex-1 overflow-y-auto p-5">
          {filesQ.isLoading && <Spinner label="Loading files..." />}
          {filesQ.isError && <ErrorBanner error={filesQ.error} />}
          {!filesQ.isLoading && files.length === 0 ? (
            <EmptyState title="No files here" description="This folder contains no accessible files." />
          ) : (
            <div className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-canvas-border bg-canvas-surface-alt text-xs uppercase text-canvas-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Name</th>
                    <th className="px-4 py-2.5 font-semibold">Updated</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Size</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-canvas-border">
                  {files.map((f) => (
                    <tr key={f.id} className="hover:bg-canvas-surface-alt/60">
                      <td className="px-4 py-2.5">
                        <button
                          onClick={() => setPreviewFile(f)}
                          className="flex items-center gap-2.5 text-left font-medium hover:text-canvas-primary hover:underline"
                        >
                          {fileIcon(f)}
                          <span className="truncate">{f.display_name}</span>
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-canvas-muted">
                        {formatDateShort(f.updated_at ?? f.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right text-xs text-canvas-muted">
                        {formatBytes(f.size)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            title="Preview"
                            onClick={() => setPreviewFile(f)}
                            className="rounded p-1.5 text-canvas-muted hover:bg-canvas-surface-alt hover:text-canvas-text"
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            title="Download"
                            onClick={() => handleDownload(f)}
                            className="rounded p-1.5 text-canvas-muted hover:bg-canvas-surface-alt hover:text-canvas-primary"
                          >
                            <Download size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Inline File Preview Modal */}
      {previewFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-6"
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-canvas-border px-4 py-3">
              <div className="truncate text-sm font-bold">{previewFile.display_name}</div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleDownload(previewFile)}
                  className="inline-flex items-center gap-1 rounded-lg bg-canvas-primary px-3 py-1 text-xs font-semibold text-white"
                >
                  <Download size={13} /> Download
                </button>
                <button
                  onClick={() => setPreviewFile(null)}
                  className="rounded p-1 hover:bg-canvas-surface-alt"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center bg-canvas-bg p-3">
              {(previewFile["content-type"] ?? previewFile.content_type ?? "").startsWith("image/") ? (
                <img
                  src={toMediaProxyUrl(previewFile.url)}
                  alt={previewFile.display_name}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (previewFile["content-type"] ?? previewFile.content_type ?? "").startsWith("video/") ? (
                <video
                  src={toMediaProxyUrl(previewFile.url)}
                  controls
                  className="max-h-full max-w-full"
                />
              ) : (previewFile["content-type"] ?? previewFile.content_type ?? "").startsWith("audio/") ? (
                <audio src={toMediaProxyUrl(previewFile.url)} controls />
              ) : (
                <iframe
                  src={toMediaProxyUrl(previewFile.url)}
                  title={previewFile.display_name}
                  className="h-full w-full rounded border border-canvas-border bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
