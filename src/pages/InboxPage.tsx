import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  Paperclip,
  PenSquare,
  Send,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";
import type { RecipientOption } from "@/types/canvas";

const SCOPES = ["inbox", "unread", "starred", "sent", "archived"] as const;

export const InboxPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<(typeof SCOPES)[number]>("inbox");
  const [courseFilter, setCourseFilter] = useState<number | undefined>();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [replyBody, setReplyBody] = useState("");

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeCourse, setComposeCourse] = useState<string>("");
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selectedRecipients, setSelectedRecipients] = useState<RecipientOption[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachmentIds, setAttachmentIds] = useState<number[]>([]);
  const [attachmentNames, setAttachmentNames] = useState<string[]>([]);

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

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
    mutationFn: () => canvasApi.replyConversation(selectedId!, replyBody),
    onSuccess: () => {
      setReplyBody("");
      queryClient.invalidateQueries({ queryKey: ["conversation", selectedId] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: number;
      payload: { workflow_state?: "read" | "unread" | "archived"; starred?: boolean };
    }) => canvasApi.updateConversation(id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["conversation", selectedId] });
      queryClient.invalidateQueries({ queryKey: ["inbox-unread-count"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => canvasApi.deleteConversation(id),
    onSuccess: () => {
      setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const composeMutation = useMutation({
    mutationFn: () =>
      canvasApi.createConversation({
        recipients: selectedRecipients.map((r) => String(r.id)),
        subject,
        body,
        context_code: composeCourse || undefined,
        attachment_ids: attachmentIds,
      }),
    onSuccess: () => {
      setComposeOpen(false);
      setSelectedRecipients([]);
      setSubject("");
      setBody("");
      setAttachmentIds([]);
      setAttachmentNames([]);
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const handleAttachFile = async () => {
    const picked = await openFileDialog({ multiple: false });
    if (!picked || typeof picked !== "string") return;
    const uploaded = await canvasApi.uploadUserFile(
      picked,
      `inbox-${Date.now()}`,
      "conversation attachments"
    );
    setAttachmentIds((prev) => [...prev, uploaded.id]);
    setAttachmentNames((prev) => [...prev, uploaded.display_name]);
  };

  const selected = detailQ.data;
  const participantMap = new Map(
    (selected?.participants ?? []).map((p) => [p.id, p])
  );

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-border bg-canvas-surface px-5 py-3">
        <div className="flex items-center gap-2">
          <h1 className="mr-2 text-lg font-bold">Inbox</h1>
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as (typeof SCOPES)[number]);
              setSelectedId(null);
            }}
            className="rounded-lg border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs font-medium capitalize outline-none"
          >
            {SCOPES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={courseFilter ?? ""}
            onChange={(e) =>
              setCourseFilter(e.target.value ? Number(e.target.value) : undefined)
            }
            className="max-w-xs rounded-lg border border-canvas-border bg-canvas-bg px-2.5 py-1.5 text-xs font-medium outline-none"
          >
            <option value="">All Courses</option>
            {(coursesQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.course_code ?? c.name}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={() => setComposeOpen(true)}
          className="flex items-center gap-1.5 rounded-lg bg-canvas-primary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-canvas-primary-hover"
        >
          <PenSquare size={14} /> Compose
        </button>
      </div>

      {/* Split Pane */}
      <div className="flex min-h-0 flex-1">
        {/* Thread List */}
        <div className="w-80 shrink-0 overflow-y-auto border-r border-canvas-border bg-canvas-surface">
          {convsQ.isLoading && <Spinner />}
          {convsQ.isError && <div className="p-3"><ErrorBanner error={convsQ.error} /></div>}
          {!convsQ.isLoading && (convsQ.data ?? []).length === 0 && (
            <p className="p-6 text-center text-xs text-canvas-muted">
              No conversations in {scope}.
            </p>
          )}
          {(convsQ.data ?? []).map((c) => {
            const active = selectedId === c.id;
            const unread = c.workflow_state === "unread";
            return (
              <button
                key={c.id}
                onClick={() => {
                  setSelectedId(c.id);
                  if (unread) {
                    updateMutation.mutate({
                      id: c.id,
                      payload: { workflow_state: "read" },
                    });
                  }
                }}
                className={`block w-full border-b border-canvas-border px-4 py-3 text-left transition ${
                  active
                    ? "bg-canvas-primary/10"
                    : "hover:bg-canvas-surface-alt"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {unread && (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-canvas-primary" />
                    )}
                    <span className={`truncate text-xs ${unread ? "font-bold" : "font-semibold"}`}>
                      {c.subject || "(No subject)"}
                    </span>
                  </div>
                  {c.starred && (
                    <Star size={12} className="shrink-0 fill-amber-400 text-amber-400" />
                  )}
                </div>
                <div className="mt-1 truncate text-[11px] text-canvas-muted">
                  {c.participants.map((p) => p.name).join(", ")}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px] text-canvas-muted">
                  {c.last_message}
                </div>
                <div className="mt-1 text-[10px] text-canvas-muted">
                  {formatDateShort(c.last_message_at)}
                </div>
              </button>
            );
          })}
        </div>

        {/* Thread Reader */}
        <div className="flex min-w-0 flex-1 flex-col bg-canvas-bg">
          {selectedId === null ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                title="Select a conversation"
                description="Choose a message from the left or compose a new message."
              />
            </div>
          ) : detailQ.isLoading ? (
            <Spinner label="Loading conversation..." />
          ) : selected ? (
            <>
              <div className="flex items-center justify-between border-b border-canvas-border bg-canvas-surface px-6 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold">
                    {selected.subject || "(No subject)"}
                  </h2>
                  <p className="text-xs text-canvas-muted">
                    {selected.context_name ? `${selected.context_name} • ` : ""}
                    {selected.participants.map((p) => p.name).join(", ")}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    title="Star"
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { starred: !selected.starred },
                      })
                    }
                    className="rounded-lg border border-canvas-border p-1.5 hover:bg-canvas-surface-alt"
                  >
                    <Star
                      size={15}
                      className={selected.starred ? "fill-amber-400 text-amber-400" : ""}
                    />
                  </button>
                  <button
                    title="Archive"
                    onClick={() =>
                      updateMutation.mutate({
                        id: selected.id,
                        payload: { workflow_state: "archived" },
                      })
                    }
                    className="rounded-lg border border-canvas-border p-1.5 hover:bg-canvas-surface-alt"
                  >
                    <Archive size={15} />
                  </button>
                  <button
                    title="Delete"
                    onClick={() => deleteMutation.mutate(selected.id)}
                    className="rounded-lg border border-canvas-border p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-6">
                {(selected.messages ?? []).map((m) => {
                  const author = participantMap.get(m.author_id);
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl border border-canvas-border bg-canvas-surface p-4"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-bold">
                          {author?.name ?? `User ${m.author_id}`}
                        </span>
                        <span className="text-[11px] text-canvas-muted">
                          {formatDateShort(m.created_at)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-canvas-text">
                        {m.body}
                      </p>
                      {(m.attachments ?? []).length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {m.attachments!.map((att) => (
                            <a
                              key={att.id}
                              href={att.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-md border border-canvas-border bg-canvas-surface-alt px-2.5 py-1 text-xs hover:border-canvas-primary"
                            >
                              <Paperclip size={12} />
                              {att.display_name}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-canvas-border bg-canvas-surface p-4">
                <div className="flex gap-2">
                  <textarea
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write a reply..."
                    rows={2}
                    className="flex-1 resize-none rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                  />
                  <button
                    disabled={!replyBody.trim() || replyMutation.isPending}
                    onClick={() => replyMutation.mutate()}
                    className="flex items-center gap-1.5 self-end rounded-lg bg-canvas-primary px-4 py-2 text-xs font-semibold text-white hover:bg-canvas-primary-hover disabled:opacity-60"
                  >
                    <Send size={14} /> Send
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Compose Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setComposeOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Compose Message</h3>
              <button onClick={() => setComposeOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <select
                value={composeCourse}
                onChange={(e) => setComposeCourse(e.target.value)}
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none"
              >
                <option value="">Select Course (optional)</option>
                {(coursesQ.data ?? []).map((c) => (
                  <option key={c.id} value={`course_${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </select>

              <div>
                <div className="mb-1 flex flex-wrap gap-1.5">
                  {selectedRecipients.map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex items-center gap-1 rounded-full bg-canvas-primary/15 px-2.5 py-0.5 text-xs font-medium text-canvas-primary"
                    >
                      {r.name}
                      <button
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
                <input
                  value={recipientQuery}
                  onChange={(e) => setRecipientQuery(e.target.value)}
                  placeholder="Search recipients by name (min 2 chars)..."
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
                />
                {recipientSearchQ.data && recipientSearchQ.data.length > 0 && (
                  <div className="mt-1 max-h-36 overflow-y-auto rounded-lg border border-canvas-border bg-canvas-surface shadow">
                    {recipientSearchQ.data.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => {
                          if (!selectedRecipients.some((x) => x.id === r.id)) {
                            setSelectedRecipients((prev) => [...prev, r]);
                          }
                          setRecipientQuery("");
                        }}
                        className="block w-full px-3 py-1.5 text-left text-xs hover:bg-canvas-surface-alt"
                      >
                        {r.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Message body..."
                rows={5}
                className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3 py-2 text-sm outline-none focus:border-canvas-primary"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAttachFile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-canvas-border px-2.5 py-1 text-xs hover:bg-canvas-surface-alt"
                >
                  <Paperclip size={13} /> Attach File
                </button>
                {attachmentNames.map((n, i) => (
                  <span key={i} className="text-xs text-canvas-muted">
                    {n}
                  </span>
                ))}
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setComposeOpen(false)}
                className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                disabled={
                  selectedRecipients.length === 0 ||
                  !body.trim() ||
                  composeMutation.isPending
                }
                onClick={() => composeMutation.mutate()}
                className="rounded-lg bg-canvas-primary px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                Send Message
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
