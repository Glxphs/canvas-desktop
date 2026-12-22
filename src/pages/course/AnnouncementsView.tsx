import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone, Search, Send, X } from "lucide-react";
import { FileTypeIcon } from "@/components/common/FileTypeIcon";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";
import {
  getRememberedSelectedItem,
  rememberSelectedItem,
} from "@/lib/workspaceMemory";
import { useAppStore } from "@/store/useAppStore";
import { CanvasHtmlRenderer } from "@/components/common/CanvasHtmlRenderer";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import {
  EmptyState,
  ErrorBanner,
  InlineFeedback,
  ReaderSkeleton,
} from "@/components/common/StateViews";

export const AnnouncementsView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const queryClient = useQueryClient();
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const saved = getRememberedSelectedItem("announcements", cid);
    const num = saved ? Number(saved) : NaN;
    return Number.isFinite(num) ? num : null;
  });

  useEffect(() => {
    const saved = getRememberedSelectedItem("announcements", cid);
    const num = saved ? Number(saved) : NaN;
    setSelectedId(Number.isFinite(num) ? num : null);
  }, [cid]);
  // One draft per announcement, so text written for one never shows up under another.
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySuccess, setReplySuccess] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);

  const annsQ = useQuery({
    queryKey: ["announcements", cid],
    queryFn: () => canvasApi.getAnnouncements(cid),
  });

  const rawList = annsQ.data ?? [];
  const q = search.trim().toLowerCase();
  const list = rawList.filter((a) => {
    if (unreadOnly && a.read_state !== "unread") return false;
    if (q && !a.title.toLowerCase().includes(q)) return false;
    return true;
  });
  const selected = list.find((a) => a.id === selectedId) ?? list[0] ?? null;
  const activeId = selected?.id ?? null;
  const replyHtml = (activeId !== null && replyDrafts[activeId]) || "";

  useEffect(() => {
    setReplyError(null);
    setReplySuccess(null);
  }, [activeId]);

  useEffect(() => {
    if (Number.isFinite(cid) && activeId !== null) {
      rememberSelectedItem("announcements", cid, String(activeId));
    }
  }, [cid, activeId]);

  const viewQ = useQuery({
    queryKey: ["discussion-view", cid, activeId],
    queryFn: () => canvasApi.getDiscussionView(cid, activeId!),
    enabled: activeId !== null,
  });

  const replyMutation = useMutation({
    mutationFn: (reply: { topicId: number; html: string }) =>
      canvasApi.postDiscussionEntry(cid, reply.topicId, reply.html),
    onMutate: () => {
      setReplyError(null);
      setReplySuccess(null);
    },
    onSuccess: (_, reply) => {
      setReplyDrafts((d) => ({ ...d, [reply.topicId]: "" }));
      setReplySuccess("Reply posted.");
      queryClient.invalidateQueries({ queryKey: ["discussion-view", cid, reply.topicId] });
    },
    onError: (err) => {
      setReplyError(
        err instanceof Error ? err.message : "Failed to post reply. Your draft has been preserved."
      );
    },
  });

  if (annsQ.isLoading) return <ReaderSkeleton />;
  if (annsQ.isError) {
    return (
      <div className="p-6">
        <ErrorBanner error={annsQ.error} onRetry={() => annsQ.refetch()} />
      </div>
    );
  }

  if (rawList.length === 0) {
    return (
      <EmptyState
        icon={<Megaphone size={28} />}
        title="No announcements yet"
        description="Course announcements from your instructor will appear here."
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
            <Search size={12} className="text-canvas-muted" />
            <input
              aria-label="Search announcements"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search announcements…"
              className="w-44 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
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
          <button
            type="button"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((v) => !v)}
            className={`linear-ghost-btn bordered h-[24px] px-2 text-[12px] ${
              unreadOnly ? "active" : ""
            }`}
          >
            Unread only
          </button>
        </div>
        <span className="tabular-nums">
          {list.length} {list.length === 1 ? "announcement" : "announcements"}
        </span>
      </div>
      {list.length === 0 ? (
        <EmptyState
          icon={<Megaphone size={28} />}
          title="No matching announcements"
          description="Try clearing your search or disabling the Unread only filter."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setUnreadOnly(false);
              }}
              className="linear-ghost-btn bordered"
            >
              Reset filters
            </button>
          }
        />
      ) : (
      <div className="reader-layout min-h-0 flex-1">
      <div className="reader-list bg-[var(--bg-sidebar)]" data-scroll-key={`announcements-list-${cid}`}>
        {list.map((ann) => {
          const active = selected?.id === ann.id;
          return (
            <button
              key={ann.id}
              type="button"
              aria-current={active ? "true" : undefined}
              onClick={() => {
                setSelectedId(ann.id);
                setReplyError(null);
                setReplySuccess(null);
                if (ann.read_state === "unread") {
                  canvasApi.markTopicRead(cid, ann.id).then(() => {
                    queryClient.invalidateQueries({ queryKey: ["announcements", cid] });
                  });
                }
              }}
              className={`reader-option block w-full text-left ${active ? "active" : ""}`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="line-clamp-2 text-[13px] font-medium text-canvas-text">
                  {ann.title}
                </span>
                {ann.read_state === "unread" && (
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                )}
              </div>
              <div className="mt-1 text-[11.5px] text-canvas-muted">
                {ann.author?.display_name ?? "Instructor"} · {formatDateTime(ann.posted_at)}
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="reader-pane">
          <div className="max-w-3xl space-y-5">
            <div className="min-w-0 wrap-anywhere">
              <h2 className="text-[20px] font-semibold tracking-tight text-canvas-text">
                {selected.title}
              </h2>
              <div className="mt-1 text-[12px] text-canvas-muted">
                Posted by {selected.author?.display_name ?? "Instructor"} on{" "}
                {formatDateTime(selected.posted_at)}
              </div>
              <div className="mt-4 border-t border-canvas-border pt-4">
                <CanvasHtmlRenderer html={selected.message} />
              </div>
              {(selected.attachments ?? []).length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-canvas-border pt-4">
                  {selected.attachments!.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) {
                          window.open(f.url, "_blank", "noopener,noreferrer");
                        } else {
                          setPreviewFile(f, selected.attachments ?? [f]);
                        }
                      }}
                      title="Click to preview inline · Ctrl+Click to open externally"
                      className="linear-pill hover:border-[var(--border-strong)]"
                    >
                      <FileTypeIcon file={f} size={13} />
                      <span className="max-w-[220px] truncate">{f.display_name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!selected.locked && (
              <div className="border-t border-canvas-border pt-5">
                <h3 className="mb-3 text-[13px] font-semibold text-canvas-text">
                  Replies ({viewQ.data?.view?.length ?? 0})
                </h3>
                {viewQ.isError && (
                  <div className="mb-3">
                    <ErrorBanner error={viewQ.error} onRetry={() => viewQ.refetch()} />
                  </div>
                )}
                <div className="divide-y divide-canvas-border">
                  {(viewQ.data?.view ?? []).map((entry) => {
                    const p = viewQ.data?.participants.find((u) => u.id === entry.user_id);
                    return (
                      <div key={entry.id} className="py-3">
                        <div className="mb-1 text-[12px] font-medium text-canvas-text">
                          {p?.display_name ?? "Participant"}{" "}
                          <span className="font-normal text-canvas-muted">
                            · {formatDateTime(entry.created_at)}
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
                    onChange={(val) => {
                      setReplySuccess(null);
                      setReplyDrafts((d) => ({ ...d, [selected.id]: val }));
                    }}
                    placeholder="Write a reply to this announcement…"
                    minHeightClass="min-h-[100px]"
                  />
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
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={
                        activeId === null ||
                        !replyHtml ||
                        replyHtml === "<p></p>" ||
                        replyMutation.isPending
                      }
                      onClick={() =>
                        replyMutation.mutate({ topicId: selected.id, html: replyHtml })
                      }
                      className="linear-primary-btn"
                    >
                      <Send size={13} />
                      <span>{replyMutation.isPending ? "Posting…" : "Post reply"}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </div>
      )}
    </div>
  );
};
