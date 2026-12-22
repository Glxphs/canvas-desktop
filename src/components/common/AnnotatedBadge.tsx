import React from "react";
import { FilePen } from "lucide-react";

/** Marks a file the user has annotated; opening it loads their copy. */
export const AnnotatedBadge: React.FC = () => (
  <span
    className="linear-pill inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--accent-text)]"
    title="You've annotated this PDF. Opening it loads your copy."
  >
    <FilePen size={11} />
    Annotated
  </span>
);
