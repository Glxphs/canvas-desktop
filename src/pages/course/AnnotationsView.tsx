import React from "react";
import { useParams } from "react-router-dom";
import { FilePen, FolderOpen } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import { useAnnotatedPdfs } from "@/hooks/useAnnotatedPdfs";
import { useAppStore } from "@/store/useAppStore";
import { EmptyState } from "@/components/common/StateViews";

/** Every PDF the user has annotated or filled in for this course. */
export const AnnotationsView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const { records } = useAnnotatedPdfs(cid);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const files = records.map((r) => r.file);

  if (records.length === 0) {
    return (
      <EmptyState
        icon={<FilePen size={22} />}
        title="No annotated PDFs yet"
        description="Open any PDF in Modules or Files and use Text, Draw or Highlight. Your copy is saved automatically and shows up here."
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip">
        <span className="text-[12px] text-canvas-muted tabular-nums">
          {records.length} annotated PDF{records.length === 1 ? "" : "s"}
        </span>
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-canvas-border overflow-y-auto">
        {records.map((rec) => (
          <li key={rec.key} className="flex items-center gap-3 px-4 py-2 transition-colors hover:bg-[var(--bg-hover)]">
            <button
              type="button"
              onClick={() => setPreviewFile(rec.file, files)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px] font-medium text-canvas-text hover:text-[var(--accent-text)] hover:underline"
            >
              <FilePen size={14} className="shrink-0 text-[var(--accent-text)]" />
              <span className="truncate">{rec.file.display_name}</span>
            </button>
            <span className="shrink-0 text-[12px] text-canvas-muted tabular-nums">
              Saved {formatDateTime(rec.savedAt)}
            </span>
            <button
              type="button"
              onClick={() => canvasApi.revealInFolder(rec.path)}
              className="linear-icon-btn h-7 w-7 shrink-0"
              aria-label={`Show ${rec.file.display_name} in folder`}
              title="Show in folder"
            >
              <FolderOpen size={13} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
