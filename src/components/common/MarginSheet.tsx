import React from "react";

/**
 * Exam-book sheet: dates hang in the margin, left of one thin red rule, and the
 * work for that date sits to its right. Used for dated work only.
 */
export const MarginSheet: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="margin-sheet">{children}</div>
);

export const MarginGroup: React.FC<{
  label: string;
  note?: string;
  tone?: "urgent" | "today";
  children: React.ReactNode;
}> = ({ label, note, tone, children }) => (
  <section className="margin-group" data-tone={tone}>
    <h3 className="margin-date">
      <span>{label}</span> {note && <small>{note}</small>}
    </h3>
    <div className="min-w-0">{children}</div>
  </section>
);
