import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Quote,
  Code,
  Link2,
  Unlink,
  Undo,
  Redo,
} from "lucide-react";

interface Props {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeightClass?: string;
}

function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "https://" || trimmed === "http://") return "";
  if (/^(https?:\/\/|mailto:|\/|#)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const RichTextEditor: React.FC<Props> = ({
  value,
  onChange,
  placeholder = "Write your message...",
  minHeightClass = "min-h-[150px]",
}) => {
  const [linkBarOpen, setLinkBarOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const linkInputRef = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({ openOnClick: false }),
      Placeholder.configure({ placeholder }),
    ],
    content: value,
    onUpdate: ({ editor: e }) => {
      onChange(e.getHTML());
    },
  });

  useEffect(() => {
    if (editor && value !== editor.getHTML()) {
      editor.commands.setContent(value || "", false);
    }
  }, [value, editor]);

  useEffect(() => {
    if (!linkBarOpen) return;
    const t = window.setTimeout(() => {
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(t);
  }, [linkBarOpen]);

  if (!editor) return null;

  const btnCls = (active: boolean) =>
    `rounded p-1.5 transition-colors disabled:opacity-35 ${
      active
        ? "bg-[var(--bg-selected)] text-[var(--accent-text)]"
        : "text-canvas-muted hover:bg-[var(--bg-hover)] hover:text-canvas-text"
    }`;

  const toggleLinkBar = () => {
    if (linkBarOpen) {
      setLinkBarOpen(false);
      editor.commands.focus();
      return;
    }
    const prev = editor.getAttributes("link").href as string | undefined;
    setLinkUrl(prev || "https://");
    setLinkBarOpen(true);
  };

  const applyLink = () => {
    const normalized = normalizeLinkUrl(linkUrl);
    if (!normalized) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    }
    setLinkBarOpen(false);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkBarOpen(false);
  };

  const cancelLink = () => {
    setLinkBarOpen(false);
    editor.commands.focus();
  };

  return (
    <div className="overflow-hidden rounded-lg border border-canvas-border bg-canvas-surface">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-canvas-border bg-canvas-surface-alt px-2 py-1.5">
        <button
          type="button"
          title="Bold"
          aria-label="Bold"
          aria-pressed={editor.isActive("bold")}
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={btnCls(editor.isActive("bold"))}
        >
          <Bold size={15} />
        </button>
        <button
          type="button"
          title="Italic"
          aria-label="Italic"
          aria-pressed={editor.isActive("italic")}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={btnCls(editor.isActive("italic"))}
        >
          <Italic size={15} />
        </button>
        <button
          type="button"
          title="Bullet list"
          aria-label="Bullet list"
          aria-pressed={editor.isActive("bulletList")}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={btnCls(editor.isActive("bulletList"))}
        >
          <List size={15} />
        </button>
        <button
          type="button"
          title="Numbered list"
          aria-label="Numbered list"
          aria-pressed={editor.isActive("orderedList")}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={btnCls(editor.isActive("orderedList"))}
        >
          <ListOrdered size={15} />
        </button>
        <button
          type="button"
          title="Quote"
          aria-label="Quote"
          aria-pressed={editor.isActive("blockquote")}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={btnCls(editor.isActive("blockquote"))}
        >
          <Quote size={15} />
        </button>
        <button
          type="button"
          title="Code block"
          aria-label="Code block"
          aria-pressed={editor.isActive("codeBlock")}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={btnCls(editor.isActive("codeBlock"))}
        >
          <Code size={15} />
        </button>
        <button
          type="button"
          title="Insert link"
          aria-label="Insert link"
          aria-pressed={editor.isActive("link") || linkBarOpen}
          onClick={toggleLinkBar}
          className={btnCls(editor.isActive("link") || linkBarOpen)}
        >
          <Link2 size={15} />
        </button>
        <div className="mx-1 h-4 w-px bg-canvas-border" />
        <button
          type="button"
          title="Undo"
          aria-label="Undo"
          disabled={!editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
          className={btnCls(false)}
        >
          <Undo size={15} />
        </button>
        <button
          type="button"
          title="Redo"
          aria-label="Redo"
          disabled={!editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
          className={btnCls(false)}
        >
          <Redo size={15} />
        </button>
      </div>
      {linkBarOpen && (
        <div
          role="group"
          aria-label="Insert link URL"
          className="flex flex-wrap items-center gap-1.5 border-b border-canvas-border bg-[var(--bg-pill)] px-2.5 py-1.5"
        >
          <input
            ref={linkInputRef}
            type="url"
            value={linkUrl}
            aria-label="Link URL"
            placeholder="https://example.com"
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelLink();
              }
            }}
            className="linear-input h-[26px] min-w-[180px] flex-1 px-2 text-[12px]"
          />
          <button
            type="button"
            onClick={applyLink}
            className="linear-primary-btn h-[26px] px-2.5 text-[12px]"
          >
            Apply
          </button>
          {editor.isActive("link") && (
            <button
              type="button"
              onClick={removeLink}
              aria-label="Unlink"
              className="linear-ghost-btn bordered h-[26px] px-2 text-[12px]"
            >
              <Unlink size={12} />
              <span>Unlink</span>
            </button>
          )}
          <button
            type="button"
            onClick={cancelLink}
            className="linear-ghost-btn h-[26px] px-2 text-[12px]"
          >
            Cancel
          </button>
        </div>
      )}
      <EditorContent
        editor={editor}
        className={`canvas-prose px-3 py-2.5 text-sm ${minHeightClass}`}
      />
    </div>
  );
};
