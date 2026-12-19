import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Pin, Plus, Send, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import type { DiscussionEntry, DiscussionParticipant } from "@/types/canvas";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

const ThreadNode: React.FC<{
  entry: DiscussionEntry;
  participants: Map<number, DiscussionParticipant>;
  onReply: (entryId: number) => void;
  depth?: number;
}> = ({ entry, participants, onReply, depth = 0 }) => {
  const author = participants.get(entry.user_id);
  return (
    <div className={depth > 0 ? "ml-6 mt-3 border-l-2 border-canvas-border pl-4" : "mt-3"}>
      <div className="rounded-lg border border-canvas-border bg-canvas-bg p-3.5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-xs font-bold">{author?.display_name ?? "Student"}</span>
          <span className="text-[11px] text-canvas-muted">{formatDateTime(entry.created_at)}</span>
        </div>
        <CanvasHtmlRenderer html={entry.message} />
        <div className="mt-2">
          <button
            onClick={() => onReply(entry.id)}
            className="text-xs font-medium text-canvas-primary hover:underline"
          >
            Reply
          </button>
        </div>
      </div>
      {(entry.replies ?? []).map((child) => (
        <ThreadNode
          key={child.id}
          entry={child}
          participants={participants}
          onReply={onReply}
          depth={depth + 1}
        />
      ))}
    </div>
  );
};

export const DiscussionsView: React.FC = () => {
  const { courseId, topicId } = useParams<{ courseId: string; topicId?: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [replyHtml, setReplyHtml] = useState("");
  const [replyToEntryId, setReplyToEntryId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newMessage, setNewMessage] = useState("");

  const listQ = useQuery({
    queryKey: ["discussions", cid],
    queryFn: () => canvasApi.getDiscussions(cid),
  });

  const activeId = topicId ? Number(topicId) : listQ.data?.[0]?.id ?? null;

  const topicQ = useQuery({
    queryKey: ["discussion-topic", cid, activeId],
    queryFn: () => canvasApi.getDiscussionTopic(cid, activeId!),
    enabled: activeId !== null,
  });

  const viewQ = useQuery({
    queryKey: ["discussion-view", cid, activeId],
    queryFn: () => canvasApi.getDiscussionView(cid, activeId!),
    enabled: activeId !== null,
  });

  const replyMutation = useMutation({
    mutationFn: () => {
      if (replyToEntryId) {
        return canvasApi.postDiscussionReply(cid, activeId!, replyToEntryId, replyHtml);
      }
      return canvasApi.postDiscussionEntry(cid, activeId!, replyHtml);
    },
    onSuccess: () => {
      setReplyHtml("");
      setReplyToEntryId(null);
      queryClient.invalidateQueries({ queryKey: ["discussion-view", cid, activeId] });
    },
  });

  const createMutation = useMutation({
    mutationFn: () => canvasApi.createDiscussionTopic(cid, newTitle, newMessage),
    onSuccess: (created) => {
      setCreateOpen(false);
      setNewTitle("");
      setNewMessage("");
      queryClient.invalidateQueries({ queryKey: ["discussions", cid] });
      navigate(`/courses/${cid}/discussions/${created.id}`);
    },
  });

  if (listQ.isLoading) return <Spinner label="Loading discussions..." />;
  if (listQ.isError) return <div className="p-6"><ErrorBanner error={listQ.error} /></div>;

  const topics = listQ.data ?? [];
  const participants = new Map((viewQ.data?.participants ?? []).map((p) => [p.id, p]));

  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold">Discussions</h2>
        <button
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-canvas-primary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-canvas-primary-hover"
        >
          <Plus size={14} /> New Discussion
        </button>
      </div>

      {topics.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={32} />}
          title="No discussions yet"
          description="Start a new discussion or check back later."
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="space-y-2 lg:col-span-1">
            {topics.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setReplyToEntryId(null);
                  navigate(`/courses/${cid}/discussions/${t.id}`);
                }}
                className={`block w-full rounded-xl border p-3.5 text-left transition ${
                  activeId === t.id
                    ? "border-canvas-primary bg-canvas-primary/5"
                    : "border-canvas-border bg-canvas-surface hover:border-canvas-primary/40"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 text-sm font-semibold">{t.title}</span>
                  {t.pinned && <Pin size={13} className="mt-0.5 shrink-0 text-canvas-primary" />}
                </div>
                <div className="mt-1 text-xs text-canvas-muted">
                  {t.discussion_subentry_count ?? 0} replies
                  {t.unread_count ? ` • ${t.unread_count} unread` : ""}
                </div>
              </button>
            ))}
          </div>

          <div className="space-y-4 lg:col-span-2">
            {topicQ.data && (
              <div className="rounded-xl border border-canvas-border bg-canvas-surface p-6">
                <h3 className="text-lg font-bold">{topicQ.data.title}</h3>
                <div className="mt-1 text-xs text-canvas-muted">
                  {topicQ.data.author?.display_name ?? "Author"} •{" "}
                  {formatDateTime(topicQ.data.posted_at)}
                </div>
                <div className="mt-4 border-t border-canvas-border pt-4">
                  <CanvasHtmlRenderer html={topicQ.data.message} />
                </div>
              </div>
            )}

            <div className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
              <h4 className="text-sm font-bold">
                Thread ({viewQ.data?.view?.length ?? 0})
              </h4>
              {viewQ.isLoading ? (
                <Spinner />
              ) : (
                (viewQ.data?.view ?? []).map((entry) => (
                  <ThreadNode
                    key={entry.id}
                    entry={entry}
                    participants={participants}
                    onReply={(id) => setReplyToEntryId(id)}
                  />
                ))
              )}

              {topicQ.data && !topicQ.data.locked_for_user && (
                <div className="mt-5 space-y-2 border-t border-canvas-border pt-4">
                  {replyToEntryId && (
                    <div className="flex items-center justify-between text-xs text-canvas-muted">
                      <span>Replying to entry #{replyToEntryId}</span>
                      <button
                        onClick={() => setReplyToEntryId(null)}
                        className="text-canvas-primary hover:underline"
                      >
                        Cancel reply target
                      </button>
                    </div>
                  )}
                  <RichTextEditor
                    value={replyHtml}
                    onChange={setReplyHtml}
                    placeholder="Write your discussion reply..."
                    minHeightClass="min-h-[110px]"
                  />
                  <div className="flex justify-end">
                    <button
                      disabled={!replyHtml || replyHtml === "<p></p>" || replyMutation.isPending}
                      onClick={() => replyMutation.mutate()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      <Send size={13} /> Post Reply
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">New Discussion Topic</h3>
              <button onClick={() => setCreateOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Topic title"
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <RichTextEditor
                value={newMessage}
                onChange={setNewMessage}
                placeholder="Start the discussion..."
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                disabled={!newTitle.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate()}
                className="rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                Publish Topic
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
