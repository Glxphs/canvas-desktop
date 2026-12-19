import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileUp,
  Globe,
  Loader2,
  Paperclip,
  Send,
  Type,
  X,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import { validateSubmissionUrl, validateUploadFile } from "@/lib/whatIfGrades";
import type { CanvasFile, TransferProgress } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import { ErrorBanner, Spinner } from "@/components/common/StateViews";

export const AssignmentDetailView: React.FC = () => {
  const { courseId, assignmentId } = useParams<{ courseId: string; assignmentId: string }>();
  const cid = Number(courseId);
  const aid = Number(assignmentId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [submitTab, setSubmitTab] = useState<"online_upload" | "online_text_entry" | "online_url">("online_upload");
  const [textBody, setTextBody] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [pendingFiles, setPendingFiles] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState<TransferProgress | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [commentText, setCommentText] = useState("");

  useEffect(() => {
    const unlisten = listen<TransferProgress>("upload:progress", (ev) => {
      setUploadProgress(ev.payload);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const assignmentQ = useQuery({
    queryKey: ["assignment", cid, aid],
    queryFn: () => canvasApi.getAssignment(cid, aid),
  });

  const submissionQ = useQuery({
    queryKey: ["submission", cid, aid],
    queryFn: () => canvasApi.getSubmission(cid, aid),
  });

  useEffect(() => {
    const types = assignmentQ.data?.submission_types ?? [];
    if (types.includes("online_upload")) setSubmitTab("online_upload");
    else if (types.includes("online_text_entry")) setSubmitTab("online_text_entry");
    else if (types.includes("online_url")) setSubmitTab("online_url");
  }, [assignmentQ.data]);

  const submitMutation = useMutation({
    mutationFn: async () => {
      setSubmitError(null);
      setSubmitSuccess(null);

      if (submitTab === "online_upload") {
        if (pendingFiles.length === 0) {
          throw new Error("Select at least one file to upload.");
        }
        const allowed = assignmentQ.data?.allowed_extensions;
        const uploadedIds: number[] = [];
        for (let i = 0; i < pendingFiles.length; i++) {
          const fp = pendingFiles[i];
          const fname = fp.split(/[\\/]/).pop() ?? fp;
          const extErr = validateUploadFile(fname, allowed);
          if (extErr) throw new Error(extErr);
          const uploaded: CanvasFile = await canvasApi.uploadSubmissionFile(
            cid,
            aid,
            fp,
            `sub-${aid}-${i}`
          );
          uploadedIds.push(uploaded.id);
        }
        return canvasApi.submitAssignment(cid, aid, {
          submission_type: "online_upload",
          file_ids: uploadedIds,
        });
      }

      if (submitTab === "online_text_entry") {
        if (!textBody.trim() || textBody === "<p></p>") {
          throw new Error("Please enter your submission text.");
        }
        return canvasApi.submitAssignment(cid, aid, {
          submission_type: "online_text_entry",
          body: textBody,
        });
      }

      const urlErr = validateSubmissionUrl(urlInput);
      if (urlErr) throw new Error(urlErr);
      return canvasApi.submitAssignment(cid, aid, {
        submission_type: "online_url",
        url: urlInput.trim(),
      });
    },
    onSuccess: () => {
      setPendingFiles([]);
      setUploadProgress(null);
      setSubmitSuccess("Assignment submitted successfully!");
      queryClient.invalidateQueries({ queryKey: ["submission", cid, aid] });
      queryClient.invalidateQueries({ queryKey: ["assignment", cid, aid] });
      queryClient.invalidateQueries({ queryKey: ["assignments", cid] });
      queryClient.invalidateQueries({ queryKey: ["todo"] });
    },
    onError: (err) => {
      setUploadProgress(null);
      setSubmitError(err instanceof Error ? err.message : String(err));
    },
  });

  const commentMutation = useMutation({
    mutationFn: () => canvasApi.postSubmissionComment(cid, aid, commentText.trim()),
    onSuccess: () => {
      setCommentText("");
      queryClient.invalidateQueries({ queryKey: ["submission", cid, aid] });
    },
  });

  if (assignmentQ.isLoading) return <Spinner label="Loading assignment..." />;
  if (assignmentQ.isError) return <div className="p-6"><ErrorBanner error={assignmentQ.error} /></div>;

  const a = assignmentQ.data!;
  const sub = submissionQ.data ?? a.submission;
  const types = a.submission_types ?? [];
  const canUpload = types.includes("online_upload");
  const canText = types.includes("online_text_entry");
  const canUrl = types.includes("online_url");
  const isExternalTool = types.includes("external_tool");
  const canSubmitNative = (canUpload || canText || canUrl) && !a.locked_for_user;

  const pickFiles = async () => {
    const selected = await openFileDialog({ multiple: true });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    setPendingFiles((prev) => [...prev, ...paths]);
  };

  const launchExternal = async () => {
    try {
      const launch = await canvasApi.getSessionlessLaunch(
        cid,
        a.external_tool_tag_attributes?.url,
        aid
      );
      await authApi.openAuthenticatedWindow(launch.url || a.html_url, a.name);
    } catch {
      await authApi.openAuthenticatedWindow(a.html_url, a.name);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <button
        onClick={() => navigate(`/courses/${cid}/assignments`)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-canvas-muted hover:text-canvas-text"
      >
        <ArrowLeft size={14} /> Back to Assignments
      </button>

      {/* Header */}
      <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight">{a.name}</h2>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-canvas-muted">
              <span><strong>Due:</strong> {formatDateTime(a.due_at)}</span>
              <span><strong>Points:</strong> {a.points_possible ?? "—"}</span>
              <span>
                <strong>Submitting:</strong>{" "}
                {types.map((t) => t.replace(/_/g, " ")).join(", ") || "No submission"}
              </span>
              {a.allowed_extensions && a.allowed_extensions.length > 0 && (
                <span><strong>File Types:</strong> {a.allowed_extensions.join(", ")}</span>
              )}
            </div>
          </div>

          {sub && (sub.workflow_state === "submitted" || sub.workflow_state === "graded") && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-right dark:border-emerald-800 dark:bg-emerald-950/40">
              <div className="flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 size={14} />
                {sub.workflow_state === "graded" ? "Graded" : "Submitted"}
              </div>
              {sub.score !== null && sub.score !== undefined && (
                <div className="text-sm font-bold text-canvas-text">
                  {sub.score} / {a.points_possible ?? "—"}
                  {sub.grade ? ` (${sub.grade})` : ""}
                </div>
              )}
            </div>
          )}
        </div>

        {a.locked_for_user && a.lock_explanation && (
          <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {a.lock_explanation}
          </div>
        )}

        <div className="mt-5 border-t border-canvas-border pt-5">
          {a.description ? (
            <CanvasHtmlRenderer html={a.description} />
          ) : (
            <p className="text-sm italic text-canvas-muted">No assignment instructions provided.</p>
          )}
        </div>
      </div>

      {/* Submission Composer */}
      {(canSubmitNative || isExternalTool) && (
        <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold">
              {sub?.submitted_at ? "New Attempt / Resubmit" : "Submit Assignment"}
            </h3>
            {isExternalTool && (
              <button
                onClick={launchExternal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <ExternalLink size={14} /> Open External Tool
              </button>
            )}
          </div>

          {canSubmitNative && (
            <>
              <div className="mb-4 flex gap-2 border-b border-canvas-border pb-3">
                {canUpload && (
                  <button
                    onClick={() => setSubmitTab("online_upload")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      submitTab === "online_upload"
                        ? "bg-canvas-primary text-white"
                        : "bg-canvas-surface-alt text-canvas-muted hover:text-canvas-text"
                    }`}
                  >
                    <FileUp size={14} /> File Upload
                  </button>
                )}
                {canText && (
                  <button
                    onClick={() => setSubmitTab("online_text_entry")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      submitTab === "online_text_entry"
                        ? "bg-canvas-primary text-white"
                        : "bg-canvas-surface-alt text-canvas-muted hover:text-canvas-text"
                    }`}
                  >
                    <Type size={14} /> Text Entry
                  </button>
                )}
                {canUrl && (
                  <button
                    onClick={() => setSubmitTab("online_url")}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      submitTab === "online_url"
                        ? "bg-canvas-primary text-white"
                        : "bg-canvas-surface-alt text-canvas-muted hover:text-canvas-text"
                    }`}
                  >
                    <Globe size={14} /> Website URL
                  </button>
                )}
              </div>

              {submitTab === "online_upload" && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={pickFiles}
                    className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-canvas-border bg-canvas-bg px-6 py-8 text-center transition hover:border-canvas-primary"
                  >
                    <FileUp size={24} className="mb-2 text-canvas-primary" />
                    <span className="text-sm font-semibold">Click to choose file(s)</span>
                    {a.allowed_extensions && a.allowed_extensions.length > 0 && (
                      <span className="mt-1 text-xs text-canvas-muted">
                        Allowed: {a.allowed_extensions.join(", ")}
                      </span>
                    )}
                  </button>
                  {pendingFiles.length > 0 && (
                    <ul className="space-y-1.5">
                      {pendingFiles.map((fp, i) => (
                        <li
                          key={i}
                          className="flex items-center justify-between rounded-lg border border-canvas-border bg-canvas-surface-alt px-3 py-2 text-xs"
                        >
                          <span className="truncate">{fp.split(/[\\/]/).pop()}</span>
                          <button
                            onClick={() =>
                              setPendingFiles((prev) => prev.filter((_, idx) => idx !== i))
                            }
                            className="text-canvas-muted hover:text-red-600"
                          >
                            <X size={14} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {uploadProgress && (
                    <div className="space-y-1 text-xs text-canvas-muted">
                      <div className="flex justify-between capitalize">
                        <span>{uploadProgress.stage}...</span>
                        {uploadProgress.total && (
                          <span>
                            {Math.round((uploadProgress.bytes / uploadProgress.total) * 100)}%
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-surface-alt">
                        <div
                          className="h-full bg-canvas-primary transition-all"
                          style={{
                            width: uploadProgress.total
                              ? `${Math.min(100, (uploadProgress.bytes / uploadProgress.total) * 100)}%`
                              : "40%",
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {submitTab === "online_text_entry" && (
                <RichTextEditor
                  value={textBody}
                  onChange={setTextBody}
                  placeholder="Enter your assignment response..."
                />
              )}

              {submitTab === "online_url" && (
                <input
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm outline-none focus:border-canvas-primary"
                />
              )}

              {submitError && (
                <div className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                  {submitError}
                </div>
              )}
              {submitSuccess && (
                <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                  {submitSuccess}
                </div>
              )}

              <div className="mt-4 flex justify-end">
                <button
                  disabled={submitMutation.isPending}
                  onClick={() => submitMutation.mutate()}
                  className="inline-flex items-center gap-2 rounded-lg bg-canvas-primary px-5 py-2 text-sm font-semibold text-white hover:bg-canvas-primary-hover disabled:opacity-60"
                >
                  {submitMutation.isPending && <Loader2 size={15} className="animate-spin" />}
                  Submit Assignment
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Rubric */}
      {a.rubric && a.rubric.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
          <div className="border-b border-canvas-border bg-canvas-surface-alt px-5 py-3 text-sm font-bold">
            Rubric
          </div>
          <div className="divide-y divide-canvas-border">
            {a.rubric.map((crit) => {
              const graded = sub?.rubric_assessment?.[crit.id];
              return (
                <div key={crit.id} className="flex items-start justify-between gap-4 px-5 py-3.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{crit.description}</div>
                    {crit.long_description && (
                      <div className="mt-0.5 text-xs text-canvas-muted">{crit.long_description}</div>
                    )}
                    {graded?.comments && (
                      <div className="mt-1.5 rounded bg-canvas-surface-alt px-2.5 py-1.5 text-xs italic">
                        "{graded.comments}"
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right font-semibold">
                    {graded?.points !== undefined ? `${graded.points} / ${crit.points}` : `${crit.points} pts`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Submission Details & Comments */}
      {sub && (
        <div className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
          <h3 className="mb-3 text-sm font-bold">Submission Details & Comments</h3>
          {sub.submitted_at && (
            <div className="mb-3 text-xs text-canvas-muted">
              Last submitted: {formatDateTime(sub.submitted_at)}
              {sub.attempt ? ` (Attempt ${sub.attempt})` : ""}
            </div>
          )}
          {(sub.attachments ?? []).length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2">
              {sub.attachments!.map((att) => (
                <a
                  key={att.id}
                  href={att.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface-alt px-3 py-1 text-xs hover:border-canvas-primary"
                >
                  <Paperclip size={12} /> {att.display_name}
                </a>
              ))}
            </div>
          )}

          <div className="space-y-2.5">
            {(sub.submission_comments ?? []).map((c) => (
              <div
                key={c.id}
                className="rounded-lg border border-canvas-border bg-canvas-bg p-3 text-xs"
              >
                <div className="mb-1 flex justify-between font-semibold">
                  <span>{c.author_name}</span>
                  <span className="font-normal text-canvas-muted">{formatDateTime(c.created_at)}</span>
                </div>
                <p className="whitespace-pre-wrap text-canvas-text">{c.comment}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 flex gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Add a comment for your instructor..."
              className="flex-1 rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-xs outline-none focus:border-canvas-primary"
            />
            <button
              disabled={!commentText.trim() || commentMutation.isPending}
              onClick={() => commentMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-canvas-primary px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              <Send size={13} /> Post
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
