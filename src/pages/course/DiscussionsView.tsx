import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock, MessageSquare, Pin, Plus, Search, Send, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import {
  getRememberedSelectedItem,
  rememberCourseSectionPath,
  rememberSelectedItem,
} from "@/lib/workspaceMemory";
import type { DiscussionEntry, DiscussionParticipant } from "@/types/canvas";
import { AppDialog } from "@/components/common/AppDialog";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import {
  DetailPageSkeleton,
  EmptyState,
  ErrorBanner,
  InlineFeedback,
  ReaderSkeleton,
} from "@/components/common/StateViews";

const ThreadNode: React.FC<{
  entry: DiscussionEntry;
  participants: Map<number, DiscussionParticipant>;
  onReply?: (entryId: number) => void;
  depth?: number;
}> = ({ entry, participants, onReply, depth = 0 }) => {
  const author = participants.get(entry.user_id);
  return (
    <div className={depth > 0 ? "mt-2 ml-5 border-l border-canvas-border pl-4" : ""}>
      <div className="border-t border-canvas-border py-3.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-canvas-text">
            {author?.display_name ?? "Student"}
          </span>
          <span className="text-[11.5px] text-canvas-muted tabular-nums">
            {formatDateTime(entry.created_at)}
          </span>
        </div>
        <CanvasHtmlRenderer html={entry.message} />
        {onReply && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => onReply(entry.id)}
              className="text-[12px] font-medium text-[var(--accent-text)] hover:underline"
            >
              Reply
            </button>
          </div>
        )}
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

  // One draft per topic, so text written for one discussion never shows up in another.
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const composerRef = useRef<HTMLDivElement>(null);
  const [replyToEntryId, setReplyToEntryId] = useState<number | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySuccess, setReplySuccess] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newMessage, setNewMessage] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [discFilter, setDiscFilter] = useState<"all" | "unread" | "pinned">("all");

  const listQ = useQuery({
    queryKey: ["discussions", cid],
    queryFn: () => canvasApi.getDiscussions(cid),
  });

  const rememberedTopic = getRememberedSelectedItem("discussions", cid);
  const rememberedTopicId = rememberedTopic ? Number(rememberedTopic) : null;
  const rememberedTopicExists =
    rememberedTopicId !== null &&
    Number.isFinite(rememberedTopicId) &&
    (listQ.data?.some((t) => t.id === rememberedTopicId) ?? false);

  const activeId = topicId
    ? Number(topicId)
    : rememberedTopicExists
      ? rememberedTopicId
      : listQ.data?.[0]?.id ?? null;

  useEffect(() => {
    if (!Number.isFinite(cid) || activeId === null) return;
    rememberSelectedItem("discussions", cid, String(activeId));
    rememberCourseSectionPath(`/courses/${cid}/discussions/${activeId}`);
  }, [cid, activeId]);

  useEffect(() => {
    if (!topicId && rememberedTopicExists && rememberedTopicId !== null) {
      navigate(`/courses/${cid}/discussions/${rememberedTopicId}`, { replace: true });
    }
  }, [cid, navigate, rememberedTopicExists, rememberedTopicId, topicId]);

  const replyHtml = (activeId !== null && replyDrafts[activeId]) || "";

  useEffect(() => {
    setReplyToEntryId(null);
    setReplyError(null);
    setReplySuccess(null);
  }, [activeId]);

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
    retry: false,
    mutationFn: (reply: { topicId: number; entryId: number | null; html: string }) =>
      reply.entryId
        ? canvasApi.postDiscussionReply(cid, reply.topicId, reply.entryId, reply.html)
        : canvasApi.postDiscussionEntry(cid, reply.topicId, reply.html),
    onSuccess: (_, reply) => {
      setReplyDrafts((d) => ({ ...d, [reply.topicId]: "" }));
      setReplyToEntryId(null);
      setReplyError(null);
      setReplySuccess("Reply posted.");
      queryClient.invalidateQueries({ queryKey: ["discussion-view", cid, reply.topicId] });
    },
    onError: (err) => {
      setReplySuccess(null);
      setReplyError(err instanceof Error ? err.message : String(err));
    },
  });

  const createMutation = useMutation({
    retry: false,
    mutationFn: () => canvasApi.createDiscussionTopic(cid, newTitle.trim(), newMessage),
    onSuccess: (created) => {
      setCreateOpen(false);
      setNewTitle("");
      setNewMessage("");
      setCreateError(null);
      queryClient.invalidateQueries({ queryKey: ["discussions", cid] });
      navigate(`/courses/${cid}/discussions/${created.id}`);
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : String(err));
    },
  });

  if (listQ.isLoading) return <ReaderSkeleton />;
  if (listQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={listQ.error} onRetry={() => listQ.refetch()} />
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const topics = (listQ.data ?? []).filter((t) => {
    if (discFilter === "unread" && !(t.unread_count && t.unread_count > 0)) return false;
    if (discFilter === "pinned" && !t.pinned) return false;
    if (q && !t.title.toLowerCase().includes(q)) return false;
    return true;
  });
  const participants = new Map((viewQ.data?.participants ?? []).map((p) => [p.id, p]));
  const canReply = Boolean(topicQ.data && !topicQ.data.locked_for_user);
  const findEntry = (entries: DiscussionEntry[], id: number): DiscussionEntry | undefined => {
    for (const e of entries) {
      const hit = e.id === id ? e : findEntry(e.replies ?? [], id);
      if (hit) return hit;
    }
  };
  const replyTarget = replyToEntryId
    ? findEntry(viewQ.data?.view ?? [], replyToEntryId)
    : undefined;
  const replyTargetName =
    (replyTarget && participants.get(replyTarget.user_id)?.display_name) ?? "this post";
  const startReply = (id: number) => {
    setReplyToEntryId(id);
    composerRef.current?.scrollIntoView({ block: "center" });
    composerRef.current
      ?.querySelector<HTMLElement>("[contenteditable=true]")
      ?.focus({ preventScroll: true });
  };
  const createDirty = Boolean(
    newTitle.trim() || (newMessage.trim() && newMessage !== "<p></p>")
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
            <Search size={12} className="text-canvas-muted" />
            <input
              aria-label="Search discussions"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search discussions…"
              className="w-40 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="text-canvas-muted hover:text-canvas-text"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="linear-seg" role="group" aria-label="Discussion filter">
            {(
              [
                ["all", "All"],
                ["unread", "Unread"],
                ["pinned", "Pinned"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={discFilter === id}
                onClick={() => setDiscFilter(id)}
                className={`linear-seg-tab h-[22px] text-[12px] ${
                  discFilter === id ? "active" : ""
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="tabular-nums">
            {topics.length} {topics.length === 1 ? "topic" : "topics"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateError(null);
            setCreateOpen(true);
          }}
          className="linear-primary-btn h-[24px] px-2.5 text-[12px]"
        >
          <Plus size={13} />
          <span>New discussion</span>
        </button>
      </div>

      {topics.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={28} />}
          title={
            q || discFilter !== "all"
              ? "No matching discussions"
              : "No discussions yet"
          }
          description={
            q || discFilter !== "all"
              ? "Try clearing your search or filter."
              : "Start a new discussion or check back later."
          }
          action={
            q || discFilter !== "all" ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setDiscFilter("all");
                }}
                className="linear-ghost-btn bordered"
              >
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="reader-layout min-h-0 flex-1">
          <div className="reader-list bg-[var(--bg-sidebar)]">
            {topics.map((t) => {
              const active = activeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    setReplyToEntryId(null);
                    setReplyError(null);
                    setReplySuccess(null);
                    navigate(`/courses/${cid}/discussions/${t.id}`);
                  }}
                  className={`reader-option block w-full text-left ${active ? "active" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-[13px] font-medium text-canvas-text">
                      {t.title}
                    </span>
                    {(t.pinned || t.locked) && (
                      <span className="mt-1 flex shrink-0 gap-1.5">
                        {t.locked && (
                          <Lock size={12} aria-label="Closed for replies" className="text-canvas-muted" />
                        )}
                        {t.pinned && (
                          <Pin size={12} aria-label="Pinned" className="text-[var(--accent-text)]" />
                        )}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11.5px] text-canvas-muted tabular-nums">
                    {t.discussion_subentry_count ?? 0} replies
                    {t.unread_count ? ` · ${t.unread_count} unread` : ""}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="reader-pane">
            <div className="max-w-3xl space-y-5">
              {topicQ.isError ? (
                <ErrorBanner
                  error={topicQ.error}
                  onRetry={() => topicQ.refetch()}
                />
              ) : topicQ.isLoading ? (
                <DetailPageSkeleton />
              ) : topicQ.data ? (
                <div className="min-w-0 wrap-anywhere">
                  <h2 className="text-[20px] font-semibold tracking-tight text-canvas-text">
                    {topicQ.data.title}
                  </h2>
                  <div className="mt-1 text-[12px] text-canvas-muted">
                    {topicQ.data.author?.display_name ?? "Author"} ·{" "}
                    {formatDateTime(topicQ.data.posted_at)}
                  </div>
                  <div className="mt-4 border-t border-canvas-border pt-4">
                    <CanvasHtmlRenderer html={topicQ.data.message} />
                  </div>
                </div>
              ) : null}

              <div>
                <h3 className="mb-2 text-[13px] font-semibold text-canvas-text">
                  Thread ({viewQ.data?.view?.length ?? 0})
                </h3>
                {viewQ.isLoading ? (
                  <DetailPageSkeleton />
                ) : viewQ.isError ? (
                  <ErrorBanner
                    error={viewQ.error}
                    onRetry={() => viewQ.refetch()}
                  />
                ) : (
                  (viewQ.data?.view ?? []).map((entry) => (
                    <ThreadNode
                      key={entry.id}
                      entry={entry}
                      participants={participants}
                      onReply={canReply ? startReply : undefined}
                    />
                  ))
                )}

                {topicQ.data && !canReply && (
                  <p className="mt-5 flex items-center gap-1.5 border-t border-canvas-border pt-4 text-[12.5px] text-canvas-muted">
                    <Lock size={12} /> This discussion is closed for replies.
                  </p>
                )}
                {canReply && (
                  <div ref={composerRef} className="mt-5 space-y-2 border-t border-canvas-border pt-4">
                    {replyToEntryId && (
                      <div className="flex items-center justify-between text-[12px] text-canvas-muted">
                        <span>Replying to {replyTargetName}</span>
                        <button
                          type="button"
                          onClick={() => setReplyToEntryId(null)}
                          className="text-[var(--accent-text)] hover:underline"
                        >
                          Reply to the topic instead
                        </button>
                      </div>
                    )}
                    {replyError && (
                      <InlineFeedback
                        status="error"
                        message={replyError}
                        onDismiss={() => setReplyError(null)}
                      />
                    )}
                    {replySuccess && (
                      <InlineFeedback
                        status="success"
                        message={replySuccess}
                        onDismiss={() => setReplySuccess(null)}
                      />
                    )}
                    <RichTextEditor
                      value={replyHtml}
                      onChange={(html) => {
                        setReplySuccess(null);
                        setReplyDrafts((d) => ({ ...d, [activeId!]: html }));
                      }}
                      placeholder="Write your discussion reply…"
                      minHeightClass="min-h-[110px]"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={
                          !replyHtml ||
                          replyHtml === "<p></p>" ||
                          replyMutation.isPending
                        }
                        onClick={() =>
                          replyMutation.mutate({
                            topicId: activeId!,
                            entryId: replyToEntryId,
                            html: replyHtml,
                          })
                        }
                        className="linear-primary-btn"
                      >
                        {replyMutation.isPending ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Send size={13} />
                        )}
                        <span>{replyMutation.isPending ? "Posting…" : "Post reply"}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <AppDialog
        open={createOpen}
        onClose={() => {
          if (!createMutation.isPending) setCreateOpen(false);
        }}
        title="New discussion topic"
        size="lg"
        preventBackdropClose={createDirty}
        footer={
          <>
            <button
              type="button"
              disabled={createMutation.isPending}
              onClick={() => setCreateOpen(false)}
              className="linear-ghost-btn bordered"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!newTitle.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
              className="linear-primary-btn"
            >
              {createMutation.isPending ? "Publishing…" : "Publish topic"}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {createError && (
            <InlineFeedback
              status="error"
              message={createError}
              onDismiss={() => setCreateError(null)}
            />
          )}
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">
              Topic title
            </span>
            <input
              data-dialog-initial-focus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Topic title"
              className="linear-input w-full"
            />
          </label>
          <div className="space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">
              Message
            </span>
            <RichTextEditor
              value={newMessage}
              onChange={setNewMessage}
              placeholder="Start the discussion…"
            />
          </div>
        </div>
      </AppDialog>
    </div>
  );
};
