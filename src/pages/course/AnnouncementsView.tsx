import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Paperclip, Send } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const AnnouncementsView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [replyHtml, setReplyHtml] = useState("");

  const annsQ = useQuery({
    queryKey: ["announcements", cid],
    queryFn: () => canvasApi.getAnnouncements(cid),
  });

  const viewQ = useQuery({
    queryKey: ["discussion-view", cid, selectedId],
    queryFn: () => canvasApi.getDiscussionView(cid, selectedId!),
    enabled: selectedId !== null,
  });

  const replyMutation = useMutation({
    mutationFn: () => canvasApi.postDiscussionEntry(cid, selectedId!, replyHtml),
    onSuccess: () => {
      setReplyHtml("");
      queryClient.invalidateQueries({ queryKey: ["discussion-view", cid, selectedId] });
    },
  });

  if (annsQ.isLoading) return <Spinner label="Loading announcements..." />;
  if (annsQ.isError) return <div className="p-6"><ErrorBanner error={annsQ.error} /></div>;

  const list = annsQ.data ?? [];
  const selected = list.find((a) => a.id === selectedId) ?? list[0] ?? null;

  return (
    <div className="mx-auto max-w-5xl p-6">
      <h2 className="mb-4 text-xl font-bold">Announcements</h2>

      {list.length === 0 ? (
        <EmptyState
          icon={<Megaphone size={32} />}
          title="No announcements yet"
          description="Course announcements from your instructor will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* List */}
          <div className="space-y-2 lg:col-span-1">
            {list.map((ann) => {
              const active = selected?.id === ann.id;
              return (
                <button
                  key={ann.id}
                  onClick={() => {
                    setSelectedId(ann.id);
                    if (ann.read_state === "unread") {
                      canvasApi.markTopicRead(cid, ann.id).then(() => {
                        queryClient.invalidateQueries({ queryKey: ["announcements", cid] });
                      });
                    }
                  }}
                  className={`block w-full rounded-xl border p-3.5 text-left transition ${
                    active
                      ? "border-canvas-primary bg-canvas-primary/5"
                      : "border-canvas-border bg-canvas-surface hover:border-canvas-primary/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-sm font-semibold">{ann.title}</span>
                    {ann.read_state === "unread" && (
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-canvas-primary" />
                    )}
                  </div>
                  <div className="mt-1 text-xs text-canvas-muted">
                    {ann.author?.display_name ?? "Instructor"} • {formatDateTime(ann.posted_at)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail */}
          {selected && (
            <div className="space-y-4 lg:col-span-2">
              <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
                <h3 className="text-lg font-bold">{selected.title}</h3>
                <div className="mt-1 text-xs text-canvas-muted">
                  Posted by {selected.author?.display_name ?? "Instructor"} on{" "}
                  {formatDateTime(selected.posted_at)}
                </div>
                <div className="mt-4 border-t border-canvas-border pt-4">
                  <CanvasHtmlRenderer html={selected.message} />
                </div>
                {(selected.attachments ?? []).length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-canvas-border pt-4">
                    {selected.attachments!.map((f) => (
                      <a
                        key={f.id}
                        href={f.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface-alt px-3 py-1 text-xs hover:border-canvas-primary"
                      >
                        <Paperclip size={13} />
                        {f.display_name}
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* Replies */}
              {!selected.locked && (
                <div className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
                  <h4 className="mb-3 text-sm font-bold">
                    Replies ({viewQ.data?.view?.length ?? 0})
                  </h4>
                  <div className="space-y-3">
                    {(viewQ.data?.view ?? []).map((entry) => {
                      const p = viewQ.data?.participants.find((u) => u.id === entry.user_id);
                      return (
                        <div
                          key={entry.id}
                          className="rounded-lg border border-canvas-border bg-canvas-bg p-3"
                        >
                          <div className="mb-1 text-xs font-semibold">
                            {p?.display_name ?? "Participant"}{" "}
                            <span className="font-normal text-canvas-muted">
                              • {formatDateTime(entry.created_at)}
                            </span>
                          </div>
                          <CanvasHtmlRenderer html={entry.message} />
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 space-y-2">
                    <RichTextEditor
                      value={replyHtml}
                      onChange={setReplyHtml}
                      placeholder="Write a reply to this announcement..."
                      minHeightClass="min-h-[100px]"
                    />
                    <div className="flex justify-end">
                      <button
                        disabled={!replyHtml || replyHtml === "<p></p>" || replyMutation.isPending}
                        onClick={() => replyMutation.mutate()}
                        className="flex items-center gap-1.5 rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        <Send size={13} /> Post Reply
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
