import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  ArrowLeft,
  Loader2,
  Paperclip,
  PenSquare,
  Send,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { buildDraftKey, clearDraftIfRevisionMatches } from "@/lib/drafts";
import { useDraft } from "@/hooks/useDraft";
import { formatDateShort } from "@/lib/format";
import { formatPrivateCourseName, isCourseHidden } from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import { AppDialog, ConfirmDialog } from "@/components/common/AppDialog";
import { FileTypeIcon } from "@/components/common/FileTypeIcon";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  DetailPageSkeleton,
  EmptyState,
  ErrorBanner,
  InlineFeedback,
  ListSkeleton,
} from "@/components/common/StateViews";
import type { RecipientOption } from "@/types/canvas";

const SCOPES = ["inbox", "unread", "starred", "sent", "archived"] as const;
const SCOPE_LABELS: Record<(typeof SCOPES)[number], string> = {
  inbox: "All",
  unread: "Unread",
  starred: "Starred",
  sent: "Sent",
  archived: "Archived",
};

interface PendingAttachment {
  localId: string;
  name: string;
  status: "uploading" | "uploaded" | "error";
  fileId?: number;
  error?: string;
}

/** Everyone in the thread except the reader, who already knows they are in it. */
function otherNames(participants: Array<{ id: number; name: string }>, selfId?: number): string {
  const others = participants.filter((p) => p.id !== selfId);
  return (others.length > 0 ? others : participants).map((p) => p.name).join(", ");
}

export const InboxPage: React.FC = () => {
  const queryClient = useQueryClient();
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const selfId = useAppStore((s) => s.activeAccount?.user_id);
  const privacy = useAppStore((s) => s.privacy);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const hideCourse = isCourseHidden(privacy);

  const [scope, setScope] = useState<(typeof SCOPES)[number]>("inbox");
  const [courseFilter, setCourseFilter] = useState<number | undefined>();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: number;
    subject: string;
    accountId: string;
  } | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySuccess, setReplySuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const listScrollRef = useRef<HTMLDivElement>(null);
  const listScrollTopRef = useRef(0);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const composeTriggerRef = useRef<HTMLButtonElement>(null);

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeDiscardConfirm, setComposeDiscardConfirm] = useState(false);
  const [composeCourse, setComposeCourse] = useState<string>("");
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selectedRecipients, setSelectedRecipients] = useState<RecipientOption[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [composeError, setComposeError] = useState<string | null>(null);

  // Draft keyed strictly by accountId + conversationId (never shared across threads/accounts)
  const replyDraftKey =
    accountId && selectedId !== null
      ? buildDraftKey("reply", accountId, selectedId)
      : null;
  const replyDraft = useDraft(replyDraftKey);

  // Reset invalid selection when mailbox filter, course filter, or account changes
  useEffect(() => {
    setSelectedId(null);
    setDeleteTarget(null);
    setReplyError(null);
    setReplySuccess(null);
    setActionError(null);
  }, [accountId, scope, courseFilter]);

  useEffect(() => {
    setReplyError(null);
    setReplySuccess(null);
    setActionError(null);
  }, [selectedId]);

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });
  const orderedCourseIds = useMemo(
    () => (coursesQ.data ?? []).map((c) => c.id),
    [coursesQ.data]
  );

  const convsQ = useQuery({
    queryKey: ["conversations", scope, courseFilter],
    queryFn: () => canvasApi.getConversations(scope, courseFilter),
  });

  const detailQ = useQuery({
    queryKey: ["conversation", selectedId],
    queryFn: () => canvasApi.getConversation(selectedId!),
    enabled: selectedId !== null,
  });

  const recipientSearchQ = useQuery({
    queryKey: ["recipients", recipientQuery, composeCourse],
    queryFn: () =>
      canvasApi.searchRecipients(recipientQuery, composeCourse || undefined),
    enabled: composeOpen && recipientQuery.trim().length >= 2,
  });

  const replyMutation = useMutation({
    retry: false,
    mutationFn: async (vars: {
      accountId: string;
      conversationId: number;
      text: string;
      revision: number;
    }) => {
      return canvasApi.replyConversation(vars.conversationId, vars.text);
    },
    onSuccess: (_data, vars) => {
      // Clear ONLY the exact submitted revision of the captured conversation/account
      const key = buildDraftKey("reply", vars.accountId, vars.conversationId);
      if (key === replyDraftKey) {
        replyDraft.clearIfMatches(vars.revision);
      } else if (key) {
        clearDraftIfRevisionMatches(key, vars.revision);
      }
      if (
        vars.accountId === useAppStore.getState().activeAccount?.id &&
        vars.conversationId === selectedId
      ) {
        setReplyError(null);
        setReplySuccess("Reply sent.");
      }
      queryClient.invalidateQueries({
        queryKey: ["conversation", vars.conversationId],
      });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (err, vars) => {
      if (
        vars.accountId === useAppStore.getState().activeAccount?.id &&
        vars.conversationId === selectedId
      ) {
        setReplySuccess(null);
        setReplyError(err instanceof Error ? err.message : String(err));
      }
    },
  });

  const updateMutation = useMutation({
    retry: false,
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: { workflow_state?: "read" | "unread" | "archived"; starred?: boolean };
    }) => canvasApi.updateConversation(id, payload),
    onSuccess: (_data, vars) => {
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["conversation", vars.id] });
      queryClient.invalidateQueries({ queryKey: ["inbox-unread-count"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const deleteMutation = useMutation({
    retry: false,
    mutationFn: (vars: { id: number; expectedAccountId: string }) => {
      const currentAcc = useAppStore.getState().activeAccount?.id;
      if (currentAcc && currentAcc !== vars.expectedAccountId) {
        throw new Error("Active account changed before deleting this conversation.");
      }
      return canvasApi.deleteConversation(vars.id);
    },
    onSuccess: (_data, vars) => {
      setDeleteTarget(null);
      if (selectedId === vars.id) setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["inbox-unread-count"] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const hasUploadingAttachment = attachments.some((a) => a.status === "uploading");
  const hasFailedAttachment = attachments.some((a) => a.status === "error");
  const uploadedAttachmentIds = attachments
    .filter((a): a is PendingAttachment & { fileId: number } => a.status === "uploaded" && typeof a.fileId === "number")
    .map((a) => a.fileId);

  const composeDirty =
    selectedRecipients.length > 0 ||
    subject.trim().length > 0 ||
    body.trim().length > 0 ||
    attachments.length > 0;

  const resetComposeForm = () => {
    setComposeOpen(false);
    setComposeDiscardConfirm(false);
    setComposeCourse("");
    setRecipientQuery("");
    setSelectedRecipients([]);
    setSubject("");
    setBody("");
    setAttachments([]);
    setComposeError(null);
  };

  const requestCloseCompose = () => {
    if (composeMutation.isPending) return;
    if (composeDirty) {
      setComposeDiscardConfirm(true);
    } else {
      resetComposeForm();
    }
  };

  const composeMutation = useMutation({
    retry: false,
    mutationFn: () => {
      if (hasUploadingAttachment) {
        throw new Error("Wait for attachments to finish uploading before sending.");
      }
      if (hasFailedAttachment) {
        throw new Error("Remove or retry failed attachments before sending.");
      }
      return canvasApi.createConversation({
        recipients: selectedRecipients.map((r) => String(r.id)),
        subject,
        body,
        context_code: composeCourse || undefined,
        attachment_ids: uploadedAttachmentIds,
      });
    },
    onSuccess: () => {
      resetComposeForm();
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (err) => {
      setComposeError(err instanceof Error ? err.message : String(err));
    },
  });

  const handleAttachFile = async () => {
    setComposeError(null);
    const picked = await openFileDialog({ multiple: false });
    if (!picked || typeof picked !== "string") return;
    const fileName = picked.split(/[\\/]/).pop() ?? "Attachment";
    const localId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setAttachments((prev) => [
      ...prev,
      { localId, name: fileName, status: "uploading" },
    ]);
    try {
      const uploaded = await canvasApi.uploadUserFile(
        picked,
        localId,
        "conversation attachments"
      );
      setAttachments((prev) =>
        prev.map((a) =>
          a.localId === localId
            ? { ...a, status: "uploaded", fileId: uploaded.id, name: uploaded.display_name || fileName }
            : a
        )
      );
    } catch (err) {
      setAttachments((prev) =>
        prev.map((a) =>
          a.localId === localId
            ? {
                ...a,
                status: "error",
                error: err instanceof Error ? err.message : String(err),
              }
            : a
        )
      );
    }
  };

  const noMessages = convsQ.data?.length === 0;
  const selected = detailQ.data;
  const thread = useMemo(
    () =>
      (selected?.messages ?? [])
        .slice()
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [selected?.messages]
  );
  useLayoutEffect(() => {
    const el = threadScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [selected?.id, thread.length]);
  const detailsMatchSelection =
    Boolean(selected) && selectedId !== null && selected!.id === selectedId;
  const participantMap = new Map(
    (detailsMatchSelection ? selected?.participants ?? [] : []).map((p) => [p.id, p])
  );

  const handleSendReply = () => {
    if (
      !accountId ||
      selectedId === null ||
      !detailsMatchSelection ||
      !replyDraft.value.trim() ||
      replyMutation.isPending
    ) {
      return;
    }
    setReplyError(null);
    setReplySuccess(null);
    replyMutation.mutate({
      accountId,
      conversationId: selectedId,
      text: replyDraft.value,
      revision: replyDraft.revision,
    });
  };

  const openThread = (id: number, unread: boolean) => {
    if (listScrollRef.current) {
      listScrollTopRef.current = listScrollRef.current.scrollTop;
    }
    setSelectedId(id);
    if (unread) {
      updateMutation.mutate({
        id,
        payload: { workflow_state: "read" },
      });
    }
  };

  const handleBackToList = () => {
    setSelectedId(null);
    window.setTimeout(() => {
      if (listScrollRef.current) {
        listScrollRef.current.scrollTop = listScrollTopRef.current;
      }
    }, 0);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Inbox"
        tabs={
          <>
            <SegmentedTabs
              ariaLabel="Mailbox filter"
              className="inbox-scope-tabs"
              value={scope}
              onChange={setScope}
              items={SCOPES.map((s) => ({
                id: s,
                label: SCOPE_LABELS[s],
              }))}
            />
            <select
              aria-label="Mailbox filter"
              value={scope}
              onChange={(e) => setScope(e.target.value as (typeof SCOPES)[number])}
              className="linear-input inbox-scope-select py-1 text-[12px]"
            >
              {SCOPES.map((s) => (
                <option key={s} value={s}>
                  {SCOPE_LABELS[s]}
                </option>
              ))}
            </select>
          </>
        }
        actions={
          <>
            <select
              aria-label="Filter by course"
              value={courseFilter ?? ""}
              onChange={(e) =>
                setCourseFilter(e.target.value ? Number(e.target.value) : undefined)
              }
              className="linear-input max-w-[170px] py-1 text-[12px]"
            >
              <option value="">All courses</option>
              {(coursesQ.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {formatPrivateCourseName(
                    privacy,
                    c.course_code ?? c.name,
                    c.id,
                    orderedCourseIds
                  )}
                </option>
              ))}
            </select>
            <button
              ref={composeTriggerRef}
              type="button"
              onClick={() => {
                setComposeError(null);
                setComposeOpen(true);
              }}
              className="linear-primary-btn"
            >
              <PenSquare size={13} />
              <span>Compose</span>
            </button>
          </>
        }
      />

      {/* Split Pane / Container-aware single pane */}
      <div
        className="inbox-split"
        data-has-selection={selectedId !== null ? "true" : "false"}
      >
        {/* Thread List */}
        <div ref={listScrollRef} className="inbox-list-pane">
          {convsQ.isLoading && <ListSkeleton rows={7} />}
          {convsQ.isError && (
            <div className="p-3">
              <ErrorBanner error={convsQ.error} onRetry={() => convsQ.refetch()} />
            </div>
          )}
          {!convsQ.isLoading && !convsQ.isError && (convsQ.data ?? []).length === 0 && (
            <p className="p-6 text-center text-[12.5px] text-canvas-muted">
              {scope === "inbox"
                ? "No messages yet."
                : scope === "sent"
                  ? "No sent messages."
                  : `No ${scope} messages.`}
            </p>
          )}
          {(convsQ.data ?? []).map((c) => {
            const active = selectedId === c.id;
            const unread = c.workflow_state === "unread";
            return (
              <button
                key={c.id}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => openThread(c.id, unread)}
                className="block w-full border-b border-canvas-border px-4 py-3 text-left transition-colors hover:bg-[var(--bg-hover)]"
                style={active ? { background: "var(--bg-selected)" } : undefined}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {unread && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                    )}
                    <span
                      className={`truncate text-[13px] ${
                        unread
                          ? "font-semibold text-canvas-text"
                          : "font-medium text-canvas-text"
                      }`}
                    >
                      {c.subject || "(No subject)"}
                    </span>
                  </div>
                  {c.starred && (
                    <Star
                      size={12}
                      className="shrink-0 fill-[var(--status-progress)] text-[var(--status-progress)]"
                    />
                  )}
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-3 text-[12.5px] text-canvas-secondary">
                  <span className="truncate">{otherNames(c.participants, selfId)}</span>
                  <span className="shrink-0 text-canvas-muted tabular-nums">
                    {formatDateShort(c.last_message_at)}
                  </span>
                </div>
                {c.last_message && (
                  <div className="mt-0.5 line-clamp-2 text-[12px] text-canvas-muted">
                    {c.last_message}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Thread Reader */}
        <div className="inbox-detail-pane">
          {selectedId === null ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                title={noMessages ? "No message selected" : "Select a conversation"}
                description={
                  noMessages
                    ? "Messages you open appear here. Use Compose to write to a teacher or classmate."
                    : "Choose a message from the left or compose a new message."
                }
              />
            </div>
          ) : detailQ.isError ? (
            <div className="space-y-3 p-6">
              <button
                type="button"
                onClick={handleBackToList}
                className="inbox-back-btn linear-ghost-btn bordered"
              >
                <ArrowLeft size={13} />
                <span>Back to conversations</span>
              </button>
              <ErrorBanner error={detailQ.error} onRetry={() => detailQ.refetch()} />
            </div>
          ) : detailQ.isLoading || !detailsMatchSelection ? (
            <DetailPageSkeleton />
          ) : selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-border px-5 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    onClick={handleBackToList}
                    aria-label="Back to conversations"
                    className="inbox-back-btn linear-icon-btn border border-canvas-border"
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <div className="min-w-0">
                    <h2 className="truncate text-[14px] font-semibold text-canvas-text">
                      {selected.subject || "(No subject)"}
                    </h2>
                    <p className="truncate text-[12px] text-canvas-muted">
                      {selected.context_name && !hideCourse
                        ? `${selected.context_name} · `
                        : ""}
                      {otherNames(selected.participants, selfId)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title="Star"
                    aria-label={selected.starred ? "Unstar conversation" : "Star conversation"}
                    aria-pressed={selected.starred}
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { starred: !selected.starred },
                      })
                    }
                    className="linear-icon-btn border border-canvas-border"
                  >
                    <Star
                      size={14}
                      className={
                        selected.starred
                          ? "fill-[var(--status-progress)] text-[var(--status-progress)]"
                          : ""
                      }
                    />
                  </button>
                  <button
                    type="button"
                    title="Archive"
                    aria-label="Archive conversation"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { workflow_state: "archived" },
                      })
                    }
                    className="linear-icon-btn border border-canvas-border"
                  >
                    <Archive size={14} />
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    aria-label="Delete conversation"
                    disabled={deleteMutation.isPending || !accountId}
                    onClick={() => {
                      if (!accountId) return;
                      setDeleteTarget({
                        id: selected.id,
                        subject: selected.subject || "(No subject)",
                        accountId,
                      });
                    }}
                    className="linear-icon-btn border border-canvas-border hover:text-[var(--status-urgent-text,var(--status-urgent))]"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {actionError && (
                <div className="px-5 pt-3">
                  <InlineFeedback
                    status="error"
                    message={actionError}
                    onDismiss={() => setActionError(null)}
                  />
                </div>
              )}

              <div
                ref={threadScrollRef}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-2"
              >
                {/* Oldest first, so the newest message sits next to the reply box */}
                {thread.map((m) => {
                  const author = participantMap.get(m.author_id);
                  return (
                    <div
                      key={m.id}
                      className="border-b border-canvas-border py-4 last:border-b-0"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-canvas-text">
                          {author?.name ?? `User ${m.author_id}`}
                        </span>
                        <span className="text-[12px] text-canvas-muted tabular-nums">
                          {formatDateShort(m.created_at)}
                        </span>
                      </div>
                      <p className="max-w-[75ch] whitespace-pre-wrap text-[13.5px] leading-relaxed text-canvas-text">
                        {m.body}
                      </p>
                      {(m.attachments ?? []).length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {m.attachments!.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              onClick={(e) => {
                                if (e.ctrlKey || e.metaKey) {
                                  window.open(att.url, "_blank", "noopener,noreferrer");
                                } else {
                                  setPreviewFile(att, m.attachments ?? [att]);
                                }
                              }}
                              title="Click to preview inline · Ctrl+Click to open externally"
                              className="linear-pill hover:border-[var(--border-strong)]"
                            >
                              <FileTypeIcon file={att} size={13} />
                              <span className="max-w-[220px] truncate">{att.display_name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 border-t border-canvas-border bg-[var(--bg-sidebar)] p-3.5">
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
                <div className="flex gap-2">
                  <textarea
                    aria-label="Reply message"
                    value={replyDraft.value}
                    onChange={(e) => {
                      setReplySuccess(null);
                      replyDraft.setValue(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                        e.preventDefault();
                        handleSendReply();
                      }
                    }}
                    placeholder="Write a reply… (Ctrl+Enter to send)"
                    rows={2}
                    className="linear-input flex-1 resize-none"
                  />
                  <button
                    type="button"
                    disabled={
                      !detailsMatchSelection ||
                      !replyDraft.value.trim() ||
                      replyMutation.isPending
                    }
                    onClick={handleSendReply}
                    className="linear-primary-btn self-end"
                  >
                    {replyMutation.isPending ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Send size={13} />
                    )}
                    <span>{replyMutation.isPending ? "Sending…" : "Send"}</span>
                  </button>
                </div>
                {replyDraft.hasDraft && (
                  <div className="flex items-center justify-between text-[11px] text-canvas-muted">
                    <span>
                      {replyDraft.storageFailed
                        ? "Draft in memory only (storage unavailable)"
                        : "Draft kept in this window"}
                    </span>
                    <button
                      type="button"
                      onClick={() => replyDraft.discard()}
                      className="text-canvas-secondary hover:underline"
                    >
                      Discard draft
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Compose Dialog */}
      <AppDialog
        open={composeOpen}
        onClose={requestCloseCompose}
        title="Compose message"
        size="lg"
        preventBackdropClose={composeDirty}
        footer={
          <>
            <button
              type="button"
              disabled={composeMutation.isPending}
              onClick={requestCloseCompose}
              className="linear-ghost-btn bordered"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                selectedRecipients.length === 0 ||
                !body.trim() ||
                composeMutation.isPending ||
                hasUploadingAttachment ||
                hasFailedAttachment
              }
              onClick={() => composeMutation.mutate()}
              className="linear-primary-btn"
            >
              {composeMutation.isPending ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  <span>Sending…</span>
                </>
              ) : (
                <span>Send message</span>
              )}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {composeError && (
            <InlineFeedback
              status="error"
              message={composeError}
              onDismiss={() => setComposeError(null)}
            />
          )}
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">
              Course (optional)
            </span>
            <select
              value={composeCourse}
              onChange={(e) => setComposeCourse(e.target.value)}
              className="linear-input w-full"
            >
              <option value="">All courses</option>
              {(coursesQ.data ?? []).map((c) => (
                <option key={c.id} value={`course_${c.id}`}>
                  {formatPrivateCourseName(privacy, c.name, c.id, orderedCourseIds)}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <label
              htmlFor="inbox-recipient-search"
              className="text-[12px] font-medium text-canvas-secondary"
            >
              Recipients
            </label>
            {selectedRecipients.length > 0 && (
              <div className="mb-1.5 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                {selectedRecipients.map((r) => (
                  <span
                    key={r.id}
                    className="linear-pill bg-[var(--bg-selected)] text-canvas-text"
                  >
                    {r.name}
                    <button
                      type="button"
                      aria-label={`Remove ${r.name}`}
                      onClick={() =>
                        setSelectedRecipients((prev) =>
                          prev.filter((x) => x.id !== r.id)
                        )
                      }
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <input
              id="inbox-recipient-search"
              data-dialog-initial-focus
              value={recipientQuery}
              onChange={(e) => setRecipientQuery(e.target.value)}
              placeholder="Search recipients by name (min 2 chars)…"
              className="linear-input w-full"
            />
            {recipientSearchQ.data && recipientSearchQ.data.length > 0 && (
              <div className="mt-1 max-h-36 overflow-y-auto rounded-md border border-[var(--border-strong)] bg-canvas-surface">
                {recipientSearchQ.data.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      if (!selectedRecipients.some((x) => x.id === r.id)) {
                        setSelectedRecipients((prev) => [...prev, r]);
                      }
                      setRecipientQuery("");
                    }}
                    className="block w-full px-3 py-1.5 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">
              Subject
            </span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="linear-input w-full"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-canvas-secondary">
              Message
            </span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Message body…"
              rows={4}
              className="linear-input w-full"
            />
          </label>

          <div className="space-y-2">
            <button
              type="button"
              onClick={handleAttachFile}
              className="linear-ghost-btn bordered"
            >
              <Paperclip size={13} />
              <span>Attach file</span>
            </button>
            {attachments.length > 0 && (
              <ul className="max-h-28 space-y-1.5 overflow-y-auto">
                {attachments.map((att) => (
                  <li
                    key={att.localId}
                    className="flex items-center justify-between gap-2 rounded-md border border-canvas-border bg-[var(--bg-pill)] px-2.5 py-1.5 text-[12px]"
                  >
                    <FileTypeIcon file={{ filename: att.name }} size={13} />
                    <span className="min-w-0 flex-1 truncate">{att.name}</span>
                    {att.status === "uploading" && (
                      <span className="inline-flex shrink-0 items-center gap-1 text-canvas-muted">
                        <Loader2 size={11} className="animate-spin" />
                        Uploading…
                      </span>
                    )}
                    {att.status === "error" && (
                      <span className="shrink-0 text-[var(--status-urgent-text,var(--status-urgent))]">
                        Failed
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((a) => a.localId !== att.localId)
                        )
                      }
                      className="linear-icon-btn h-5 w-5"
                    >
                      <X size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </AppDialog>

      <ConfirmDialog
        open={composeDiscardConfirm}
        onCancel={() => setComposeDiscardConfirm(false)}
        onConfirm={resetComposeForm}
        title="Discard message draft?"
        description="Your recipients, subject, message body, and pending attachments will be cleared."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            deleteMutation.mutate({
              id: deleteTarget.id,
              expectedAccountId: deleteTarget.accountId,
            });
          }
        }}
        title="Delete conversation?"
        description={
          deleteTarget
            ? `This will permanently delete "${deleteTarget.subject}" from your Canvas account. This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        destructive
        pending={deleteMutation.isPending}
        error={actionError}
      />
    </div>
  );
};
