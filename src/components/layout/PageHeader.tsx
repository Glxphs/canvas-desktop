import React from "react";
import { PanelLeft } from "lucide-react";
import { useShell } from "./ShellContext";

export interface PageHeaderProps {
  glyph?: React.ReactNode;
  title: React.ReactNode;
  tabs?: React.ReactNode;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  glyph,
  title,
  tabs,
  actions,
}) => {
  const { primarySidebarCollapsed, togglePrimarySidebar, toggleSidebar } = useShell();

  const handleOpen = () => {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 799px)").matches) {
      togglePrimarySidebar();
      return;
    }
    if (primarySidebarCollapsed) {
      togglePrimarySidebar();
    } else {
      toggleSidebar();
    }
  };

  return (
    <header className="linear-header">
      <div className="linear-header-left">
        <button
          type="button"
          className="linear-icon-btn linear-expand-btn"
          onClick={handleOpen}
          aria-label="Open sidebar"
          title={primarySidebarCollapsed ? "Open navigation sidebar (Ctrl B)" : "Open course sidebar ([)"}
        >
          <PanelLeft size={16} />
        </button>
        <div className="linear-header-title">
          {glyph}
          <h1 className="m-0 flex min-w-0 items-center gap-1.5 truncate text-[16px] font-semibold">
            {title}
          </h1>
        </div>
        {tabs && <div className="flex min-w-0 items-center">{tabs}</div>}
      </div>
      {actions && <div className="linear-header-actions">{actions}</div>}
    </header>
  );
};
