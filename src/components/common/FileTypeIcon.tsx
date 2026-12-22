import React from "react";
import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType,
  FileVideo,
  Presentation,
} from "lucide-react";
import {
  classifyFileType,
  fileCategoryCssVars,
  type FileCategory,
  type FileTypeInput,
} from "@/lib/fileTypes";

const PdfGlyph: React.FC<{ size: number; color: string; className?: string }> = ({
  size,
  color,
  className = "",
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <path
      d="M3.25 1.75h6.1l3.4 3.4v8.6a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5V2.25a.5.5 0 0 1 .5-.5Z"
      stroke={color}
      strokeWidth="1.25"
      strokeLinejoin="round"
    />
    <path
      d="M9.25 1.85V5.2h3.35"
      stroke={color}
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    <rect x="4.1" y="7.5" width="7.8" height="4.4" rx="1" fill={color} />
    <text
      x="8"
      y="10.85"
      textAnchor="middle"
      fill="var(--bg-main)"
      fontSize="3.45"
      fontWeight="700"
      fontFamily="Inter, ui-sans-serif, system-ui, sans-serif"
      letterSpacing="0.1"
    >
      PDF
    </text>
  </svg>
);

export const FileTypeIcon: React.FC<{
  file?: FileTypeInput;
  category?: FileCategory;
  size?: number;
  variant?: "glyph" | "badge";
  className?: string;
}> = ({ file, category: explicitCategory, size = 15, variant = "glyph", className = "" }) => {
  const info = file ? classifyFileType(file) : null;
  const category = explicitCategory ?? info?.category ?? "other";
  const vars = fileCategoryCssVars(category);
  const strokeWidth = 1.8;

  const glyph = (() => {
    switch (category) {
      case "pdf":
        return <PdfGlyph size={size} color={vars.icon} className={variant === "glyph" ? className : ""} />;
      case "video":
        return (
          <FileVideo
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "audio":
        return (
          <FileAudio
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "image":
        return (
          <FileImage
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "slides":
        return (
          <Presentation
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "sheet":
        return (
          <FileSpreadsheet
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "doc":
        return (
          <FileText
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "code":
        return (
          <FileCode2
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "archive":
        return (
          <FileArchive
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      case "text":
        return (
          <FileType
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
      default:
        return (
          <File
            size={size}
            strokeWidth={strokeWidth}
            aria-hidden="true"
            className={`shrink-0 ${variant === "glyph" ? className : ""}`}
            style={{ color: vars.icon }}
          />
        );
    }
  })();

  if (variant === "badge") {
    const boxSize = Math.max(24, Math.round(size * 1.9));
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-canvas-border ${className}`}
        style={{
          width: boxSize,
          height: boxSize,
          background: vars.bg,
        }}
        title={info?.label}
      >
        {glyph}
      </span>
    );
  }

  return (
    <span className="inline-flex shrink-0 items-center justify-center" title={info?.label}>
      {glyph}
    </span>
  );
};

export const FileExtBadge: React.FC<{
  file?: FileTypeInput;
  ext?: string | null;
  category?: FileCategory;
  className?: string;
}> = ({ file, ext: explicitExt, category: explicitCategory, className = "" }) => {
  const info = file ? classifyFileType(file) : explicitExt ? classifyFileType({ ext: explicitExt }) : null;
  const label = info?.extLabel || (explicitExt ? explicitExt.toUpperCase().slice(0, 5) : "");
  if (!label) return null;
  const category = explicitCategory ?? info?.category ?? "other";
  const vars = fileCategoryCssVars(category);

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-mono text-[11px] leading-none font-semibold tracking-tight uppercase ${className}`}
      style={{
        background: vars.bg,
        color: vars.text,
      }}
    >
      {label}
    </span>
  );
};
