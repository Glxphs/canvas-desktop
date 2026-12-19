import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileText,
  HelpCircle,
  Lock,
  MessageSquare,
  Paperclip,
} from "lucide-react";
import { authApi, canvasApi } from "@/lib/canvasApi";
import { formatDateShort } from "@/lib/format";
import type { CanvasModuleItem } from "@/types/canvas";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

function itemIcon(type: string) {
  switch (type) {
    case "Assignment":
      return <ClipboardList size={15} className="text-blue-600 dark:text-blue-400" />;
    case "Quiz":
      return <HelpCircle size={15} className="text-purple-600 dark:text-purple-400" />;
    case "Discussion":
      return <MessageSquare size={15} className="text-emerald-600 dark:text-emerald-400" />;
    case "Page":
      return <FileText size={15} className="text-amber-600 dark:text-amber-400" />;
    case "File":
      return <Paperclip size={15} className="text-slate-600 dark:text-slate-400" />;
    case "ExternalUrl":
    case "ExternalTool":
      return <ExternalLink size={15} className="text-cyan-600 dark:text-cyan-400" />;
    default:
      return null;
  }
}

export const ModulesView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());

  const modulesQ = useQuery({
    queryKey: ["modules", cid],
    queryFn: () => canvasApi.getModules(cid),
  });

  if (modulesQ.isLoading) return <Spinner label="Loading modules..." />;
  if (modulesQ.isError) return <div className="p-6"><ErrorBanner error={modulesQ.error} /></div>;

  const modules = modulesQ.data ?? [];

  const toggle = (id: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openItem = async (item: CanvasModuleItem) => {
    switch (item.type) {
      case "Assignment":
        if (item.content_id) navigate(`/courses/${cid}/assignments/${item.content_id}`);
        break;
      case "Quiz":
        if (item.content_id) navigate(`/courses/${cid}/quizzes/${item.content_id}`);
        break;
      case "Discussion":
        if (item.content_id) navigate(`/courses/${cid}/discussions/${item.content_id}`);
        break;
      case "Page":
        if (item.page_url) navigate(`/courses/${cid}/pages/${item.page_url}`);
        break;
      case "File":
        navigate(`/courses/${cid}/files`);
        break;
      case "ExternalUrl":
        if (item.external_url) {
          await authApi.openAuthenticatedWindow(item.external_url, item.title);
        }
        break;
      case "ExternalTool":
        if (item.external_url) {
          try {
            const l = await canvasApi.getSessionlessLaunch(cid, item.external_url);
            await authApi.openAuthenticatedWindow(l.url || item.external_url, item.title);
          } catch {
            await authApi.openAuthenticatedWindow(item.external_url, item.title);
          }
        }
        break;
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Modules</h2>
        {modules.length > 0 && (
          <button
            onClick={() => {
              if (collapsed.size === modules.length) setCollapsed(new Set());
              else setCollapsed(new Set(modules.map((m) => m.id)));
            }}
            className="text-xs font-medium text-canvas-primary hover:underline"
          >
            {collapsed.size === modules.length ? "Expand All" : "Collapse All"}
          </button>
        )}
      </div>

      {modules.length === 0 ? (
        <EmptyState
          title="No modules published"
          description="Your instructor hasn't published any modules yet."
        />
      ) : (
        modules.map((m) => {
          const isCollapsed = collapsed.has(m.id);
          const locked = m.state === "locked";
          return (
            <div
              key={m.id}
              className="overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface"
            >
              <button
                onClick={() => toggle(m.id)}
                className="flex w-full items-center justify-between bg-canvas-surface-alt px-4 py-3 text-left transition hover:bg-canvas-border/40"
              >
                <div className="flex items-center gap-2">
                  {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <span className="text-sm font-bold">{m.name}</span>
                  {locked && <Lock size={14} className="text-canvas-muted" />}
                </div>
                <div className="flex items-center gap-2 text-xs text-canvas-muted">
                  {m.unlock_at && locked && <span>Unlocks {formatDateShort(m.unlock_at)}</span>}
                  {m.state === "completed" && (
                    <CheckCircle2 size={15} className="text-emerald-600" />
                  )}
                  <span>{m.items_count} items</span>
                </div>
              </button>

              {!isCollapsed && (
                <div className="divide-y divide-canvas-border">
                  {(m.items ?? []).map((item) => {
                    if (item.type === "SubHeader") {
                      return (
                        <div
                          key={item.id}
                          className="bg-canvas-bg/50 px-5 py-2 text-xs font-bold uppercase tracking-wide text-canvas-muted"
                          style={{ paddingLeft: `${1.25 + item.indent * 1.25}rem` }}
                        >
                          {item.title}
                        </div>
                      );
                    }
                    const done = item.completion_requirement?.completed;
                    return (
                      <button
                        key={item.id}
                        disabled={locked}
                        onClick={() => openItem(item)}
                        className="flex w-full items-center justify-between px-5 py-2.5 text-left text-sm transition hover:bg-canvas-surface-alt disabled:opacity-60"
                        style={{ paddingLeft: `${1.25 + item.indent * 1.25}rem` }}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {itemIcon(item.type)}
                          <span className="truncate font-medium">{item.title}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.completion_requirement && (
                            <span
                              className={`text-[11px] ${
                                done ? "text-emerald-600" : "text-canvas-muted"
                              }`}
                            >
                              {done ? (
                                <CheckCircle2 size={15} />
                              ) : (
                                item.completion_requirement.type.replace("_", " ")
                              )}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
