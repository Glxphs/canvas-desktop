import React, { useEffect } from "react";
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
  Undo,
  Redo,
} from "lucide-react";

interface Props {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeightClass?: string;
}

export const RichTextEditor: React.FC<Props> = ({
  value,
  onChange,
  placeholder = "Write your message...",
  minHeightClass = "min-h-[150px]",
}) => {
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

  if (!editor) return null;

  const btnCls = (active: boolean) =>
    `rounded p-1.5 transition ${
      active
        ? "bg-canvas-primary/15 text-canvas-primary"
        : "text-canvas-muted hover:bg-canvas-surface-alt hover:text-canvas-text"
    }`;

  const addLink = () => {
    const prev = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Enter URL", prev ?? "https://");
    if (url === null) return;
    if (url.trim() === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };

  return (
    <div className="overflow-hidden rounded-lg border border-canvas-border bg-canvas-surface">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-canvas-border bg-canvas-surface-alt px-2 py-1.5">
        <button
          type="button"
          title="Bold"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={btnCls(editor.isActive("bold"))}
        >
          <Bold size={15} />
        </button>
        <button
          type="button"
          title="Italic"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={btnCls(editor.isActive("italic"))}
        >
          <Italic size={15} />
        </button>
        <button
          type="button"
          title="Bullet list"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={btnCls(editor.isActive("bulletList"))}
        >
          <List size={15} />
        </button>
        <button
          type="button"
          title="Numbered list"
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={btnCls(editor.isActive("orderedList"))}
        >
          <ListOrdered size={15} />
        </button>
        <button
          type="button"
          title="Quote"
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={btnCls(editor.isActive("blockquote"))}
        >
          <Quote size={15} />
        </button>
        <button
          type="button"
          title="Code block"
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={btnCls(editor.isActive("codeBlock"))}
        >
          <Code size={15} />
        </button>
        <button
          type="button"
          title="Insert link"
          onClick={addLink}
          className={btnCls(editor.isActive("link"))}
        >
          <Link2 size={15} />
        </button>
        <div className="mx-1 h-4 w-px bg-canvas-border" />
        <button
          type="button"
          title="Undo"
          onClick={() => editor.chain().focus().undo().run()}
          className={btnCls(false)}
        >
          <Undo size={15} />
        </button>
        <button
          type="button"
          title="Redo"
          onClick={() => editor.chain().focus().redo().run()}
          className={btnCls(false)}
        >
          <Redo size={15} />
        </button>
      </div>
      <EditorContent
        editor={editor}
        className={`canvas-prose px-3 py-2.5 text-sm ${minHeightClass}`}
      />
    </div>
  );
};
