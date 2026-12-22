import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookOpen,
  Calendar,
  CircleCheck,
  ClipboardList,
  EyeOff,
  FileSearch,
  FileText,
  Globe,
  Inbox,
  Layers,
  Megaphone,
  Monitor,
  Moon,
  PanelRightOpen,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { canvasApi, notifApi } from "@/lib/canvasApi";
import {
  parseCourseWebsiteHtml,
  websiteFileToCanvasFile,
} from "@/lib/courseWebsiteParser";
import { loadCourseWebsiteConfig } from "@/lib/localData";
import {
  searchPersistedIndex,
  upsertSearchIndexEntries,
  type SearchIndexEntry,
} from "@/lib/searchIndex";
import { AppDialog, hasOpenModal } from "@/components/common/AppDialog";
import { FileTypeIcon } from "@/components/common/FileTypeIcon";
import { formatPrivateCourseName, getCourseAlias, isCourseHidden, isGradeHidden } from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import type {
  CanvasAssignment,
  CanvasDiscussionTopic,
  CanvasModule,
  CanvasPage,
  ExternalPageResponse,
} from "@/types/canvas";

type CommandGroup = "Navigation" | "Courses" | "Course Content" | "Actions";

interface CommandItem {
  id: string;
  group: CommandGroup;
  label: string;
  subtitle?: string;
  badge?: string;
  icon: React.ReactNode;
  action: () => void;
}

export const CommandPalette: React.FC = () => {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setTheme = useAppStore((s) => s.setTheme);
  const togglePrivacyMode = useAppStore((s) => s.togglePrivacyMode);
  const privacy = useAppStore((s) => s.privacy);
  const privacyEnabled = privacy.enabled;
  const hideCourse = isCourseHidden(privacy);
  const hideGrade = isGradeHidden(privacy);
  const activeAccountId = useAppStore((s) => s.activeAccount?.id);
  const openWebPage = useAppStore((s) => s.openWebPage);
  const setPreviewFile = useAppStore((s) => s.setPreviewFile);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const { data: courses = [] } = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
    enabled: open,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        // Do not hijack Ctrl+K if a different modal dialog owns the keyboard
        if (!useAppStore.getState().commandPaletteOpen && hasOpenModal()) {
          return;
        }
        e.preventDefault();
        setOpen(!useAppStore.getState().commandPaletteOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    // Sync currently cached Canvas queries into the persistent local search index
    const courseNameById = new Map(
      courses.map((c) => [c.id, c.course_code ?? c.name])
    );
    const batch: Array<Omit<SearchIndexEntry, "updatedAt">> = [];
    for (const entry of queryClient.getQueryCache().getAll()) {
      const [root, cidRaw] = entry.queryKey as [string, unknown];
      const cid = Number(cidRaw);
      if (!Number.isFinite(cid)) continue;
      const cLabel = courseNameById.get(cid) ?? `Course ${cid}`;
      const data = entry.state.data;
      if (!Array.isArray(data)) continue;

      if (root === "assignments") {
        for (const a of data as CanvasAssignment[]) {
          if (!a.name) continue;
          batch.push({
            id: `deep-a-${cid}-${a.id}`,
            kind: "assignment",
            courseId: cid,
            courseLabel: cLabel,
            title: a.name,
            subtitle: cLabel,
            badge: "Assignment",
            route: `/courses/${cid}/assignments/${a.id}`,
          });
        }
      } else if (root === "modules") {
        for (const m of data as CanvasModule[]) {
          for (const it of m.items ?? []) {
            if (!it.title) continue;
            const route =
              it.type === "Assignment" && it.content_id
                ? `/courses/${cid}/assignments/${it.content_id}`
                : it.type === "Quiz" && it.content_id
                  ? `/courses/${cid}/quizzes/${it.content_id}`
                  : it.type === "Discussion" && it.content_id
                    ? `/courses/${cid}/discussions/${it.content_id}`
                    : it.type === "Page" && it.page_url
                      ? `/courses/${cid}/pages/${it.page_url}`
                      : `/courses/${cid}/modules`;
            batch.push({
              id: `deep-m-${cid}-${it.id}`,
              kind: "module",
              courseId: cid,
              courseLabel: cLabel,
              title: it.title,
              subtitle: `${cLabel} · ${m.name}`,
              badge: it.type,
              route,
            });
          }
        }
      } else if (root === "announcements") {
        for (const ann of data as CanvasDiscussionTopic[]) {
          if (!ann.title) continue;
          batch.push({
            id: `deep-ann-${cid}-${ann.id}`,
            kind: "announcement",
            courseId: cid,
            courseLabel: cLabel,
            title: ann.title,
            subtitle: cLabel,
            badge: "Announcement",
            route: `/courses/${cid}/announcements`,
          });
        }
      } else if (root === "pages") {
        for (const p of data as CanvasPage[]) {
          if (!p.title) continue;
          batch.push({
            id: `deep-p-${cid}-${p.url}`,
            kind: "page",
            courseId: cid,
            courseLabel: cLabel,
            title: p.title,
            subtitle: cLabel,
            badge: "Page",
            route: `/courses/${cid}/pages/${encodeURIComponent(p.url)}`,
          });
        }
      }
    }
    if (batch.length > 0) {
      upsertSearchIndexEntries(activeAccountId, batch);
    }
  }, [activeAccountId, courses, open, queryClient]);

  const items = useMemo<CommandItem[]>(() => {
    const go = (route: string) => () => navigate(route);
    const courseNameById = new Map(
      courses.map((c) => [c.id, c.course_code ?? c.name])
    );

    const base: CommandItem[] = [
      { id: "dash", group: "Navigation", label: "Dashboard", subtitle: "Courses & weekly summary (G D)", icon: <CircleCheck size={15} />, action: go("/") },
      { id: "deadlines", group: "Navigation", label: "Deadlines", subtitle: "Upcoming assignments by time left (G A)", icon: <ClipboardList size={15} />, action: go("/deadlines") },
      { id: "cal", group: "Navigation", label: "Calendar", subtitle: "Month, agenda & .ics export (G C)", icon: <Calendar size={15} />, action: go("/calendar") },
      { id: "inbox", group: "Navigation", label: "Inbox", subtitle: "Conversations (G I)", icon: <Inbox size={15} />, action: go("/inbox") },
      { id: "notif", group: "Navigation", label: "Notifications", subtitle: "Grade & announcement alerts (G N)", icon: <Bell size={15} />, action: go("/notifications") },
      { id: "settings", group: "Navigation", label: "Settings", subtitle: "Accounts, notifications & theme (G S)", icon: <Settings size={15} />, action: go("/settings") },
      {
        id: "privacy",
        group: "Actions",
        label: privacyEnabled ? "Disable Privacy Mode" : "Enable Privacy Mode",
        subtitle: "Hide name or blur grades & courses on screen",
        icon: <EyeOff size={15} />,
        action: () => togglePrivacyMode(),
      },
      {
        id: "sync",
        group: "Actions",
        label: "Sync Canvas now",
        subtitle: "Refresh courses, notifications, and tasks",
        icon: <RefreshCw size={15} />,
        action: () => {
          notifApi.pollNow().catch(() => {});
          queryClient.invalidateQueries();
        },
      },
      { id: "theme-light", group: "Actions", label: "Theme: Light", subtitle: "Switch to light appearance", icon: <Sun size={15} />, action: () => setTheme("light") },
      { id: "theme-dark", group: "Actions", label: "Theme: Dark", subtitle: "Switch to dark appearance", icon: <Moon size={15} />, action: () => setTheme("dark") },
      { id: "theme-system", group: "Actions", label: "Theme: System", subtitle: "Follow OS appearance", icon: <Monitor size={15} />, action: () => setTheme("system") },
    ];

    const orderedCourseIds = courses.map((c) => c.id);
    for (const c of courses) {
      const displayLabel = formatPrivateCourseName(
        privacy,
        c.name,
        c.id,
        orderedCourseIds
      );
      const displayCode = formatPrivateCourseName(
        privacy,
        c.course_code ?? c.name,
        c.id,
        orderedCourseIds
      );
      base.push({
        id: `c-${c.id}`,
        group: "Courses",
        label: displayLabel,
        subtitle: hideCourse ? undefined : c.course_code,
        badge: "Course",
        icon: <BookOpen size={15} />,
        action: go(`/courses/${c.id}`),
      });
      base.push({
        id: `cg-${c.id}`,
        group: "Courses",
        label: `${displayCode} — Grades`,
        subtitle: hideGrade ? "Hidden under Privacy Mode" : "Gradebook & Custom Calculator",
        icon: <BookOpen size={15} />,
        action: go(`/courses/${c.id}/grades`),
      });
      base.push({
        id: `ca-${c.id}`,
        group: "Courses",
        label: `${displayCode} — Assignments`,
        subtitle: "Assignments & Submissions",
        icon: <BookOpen size={15} />,
        action: go(`/courses/${c.id}/assignments`),
      });
      base.push({
        id: `cm-${c.id}`,
        group: "Courses",
        label: `${displayCode} — Modules`,
        subtitle: "Course modules & files",
        icon: <Layers size={15} />,
        action: go(`/courses/${c.id}/modules`),
      });
      base.push({
        id: `cs-${c.id}`,
        group: "Courses",
        label: `${displayCode} — Search files`,
        subtitle: "Find words inside slides and PDFs",
        icon: <FileSearch size={15} />,
        action: go(`/courses/${c.id}/search`),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) {
      const groupOrder: Record<CommandGroup, number> = {
        Navigation: 0,
        Courses: 1,
        "Course Content": 2,
        Actions: 3,
      };
      // Course sub-pages show up once you type; before that, list every course
      return base.filter((i) => !/^c[gams]-/.test(i.id)).sort((a, b) => groupOrder[a.group] - groupOrder[b.group]);
    }

    // Deep search across cached assignments, modules, announcements, and pages
    const getCourseLabel = (cid: number, rawFallback?: string) =>
      formatPrivateCourseName(
        privacy,
        rawFallback || courseNameById.get(cid) || `Course ${cid}`,
        cid,
        orderedCourseIds
      );
    const deep: CommandItem[] = [];
    const seen = new Set<string>();
    const allQueries = queryClient.getQueryCache().getAll();

    for (const entry of allQueries) {
      const [root, cidRaw] = entry.queryKey as [string, unknown];
      const cid = Number(cidRaw);
      if (!Number.isFinite(cid)) continue;
      const cLabel = getCourseLabel(cid);
      const data = entry.state.data;
      if (!Array.isArray(data)) continue;

      if (root === "assignments") {
        for (const a of data as CanvasAssignment[]) {
          if (!a.name?.toLowerCase().includes(q)) continue;
          const id = `deep-a-${cid}-${a.id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          deep.push({
            id,
            group: "Course Content",
            label: a.name,
            subtitle: cLabel,
            badge: "Assignment",
            icon: <ClipboardList size={14} />,
            action: go(`/courses/${cid}/assignments/${a.id}`),
          });
        }
      } else if (root === "modules") {
        for (const m of data as CanvasModule[]) {
          for (const it of m.items ?? []) {
            if (!it.title?.toLowerCase().includes(q)) continue;
            const id = `deep-m-${cid}-${it.id}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const route =
              it.type === "Assignment" && it.content_id
                ? `/courses/${cid}/assignments/${it.content_id}`
                : it.type === "Quiz" && it.content_id
                  ? `/courses/${cid}/quizzes/${it.content_id}`
                  : it.type === "Discussion" && it.content_id
                    ? `/courses/${cid}/discussions/${it.content_id}`
                    : it.type === "Page" && it.page_url
                      ? `/courses/${cid}/pages/${it.page_url}`
                      : `/courses/${cid}/modules`;
            deep.push({
              id,
              group: "Course Content",
              label: it.title,
              subtitle: `${cLabel} · ${m.name}`,
              badge: it.type,
              icon:
                it.type === "File" ? (
                  <FileTypeIcon file={{ title: it.title, url: it.url }} size={14} />
                ) : (
                  <Layers size={14} />
                ),
              action: go(route),
            });
          }
        }
      } else if (root === "announcements") {
        for (const ann of data as CanvasDiscussionTopic[]) {
          if (!ann.title?.toLowerCase().includes(q)) continue;
          const id = `deep-ann-${cid}-${ann.id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          deep.push({
            id,
            group: "Course Content",
            label: ann.title,
            subtitle: cLabel,
            badge: "Announcement",
            icon: <Megaphone size={14} />,
            action: go(`/courses/${cid}/announcements`),
          });
        }
      } else if (root === "pages") {
        for (const p of data as CanvasPage[]) {
          if (!p.title?.toLowerCase().includes(q)) continue;
          const id = `deep-p-${cid}-${p.url}`;
          if (seen.has(id)) continue;
          seen.add(id);
          deep.push({
            id,
            group: "Course Content",
            label: p.title,
            subtitle: cLabel,
            badge: "Page",
            icon: <FileText size={14} />,
            action: go(`/courses/${cid}/pages/${encodeURIComponent(p.url)}`),
          });
        }
      }
    }

    // Index cached external course websites (sections, subpages, and files)
    for (const c of courses) {
      const webCfg = loadCourseWebsiteConfig(activeAccountId, c.id);
      if (!webCfg?.enabled || !webCfg.url) continue;
      const cachedPage = queryClient.getQueryData<ExternalPageResponse>([
        "course-website",
        webCfg.url,
      ]);
      if (!cachedPage || cachedPage.auth_required || !cachedPage.html) continue;
      const parsed = parseCourseWebsiteHtml(
        cachedPage.html,
        cachedPage.final_url || webCfg.url
      );
      const cLabel = getCourseLabel(c.id, c.course_code ?? c.name);

      for (const sec of parsed.sections) {
        if (sec.title.toLowerCase().includes(q)) {
          const id = `web-sec-${c.id}-${sec.id}`;
          if (!seen.has(id)) {
            seen.add(id);
            deep.push({
              id,
              group: "Course Content",
              label: sec.title,
              subtitle: `${cLabel} · Course Website`,
              badge: "Website",
              icon: <Globe size={14} />,
              action: go(`/courses/${c.id}/website/${sec.id}`),
            });
          }
        }
      }

      for (const sp of parsed.allSubpages) {
        if (sp.title.toLowerCase().includes(q)) {
          const id = `web-sp-${c.id}-${sp.id}`;
          if (!seen.has(id)) {
            seen.add(id);
            deep.push({
              id,
              group: "Course Content",
              label: sp.title,
              subtitle: `${cLabel} · ${sp.sectionTitle}`,
              badge: "Subpage",
              icon: <PanelRightOpen size={14} />,
              action: () =>
                openWebPage({
                  url: sp.url,
                  title: sp.title,
                  courseBaseUrl: parsed.baseDirUrl || webCfg.url,
                  courseId: c.id,
                }),
            });
          }
        }
      }

      for (const f of parsed.allFiles) {
        if (
          f.title.toLowerCase().includes(q) ||
          f.fileName.toLowerCase().includes(q)
        ) {
          const id = `web-f-${c.id}-${f.id}`;
          if (!seen.has(id)) {
            seen.add(id);
            const rawName = f.fileName || f.title;
            const distinctTitle =
              f.title && f.title.toLowerCase() !== rawName.toLowerCase()
                ? f.title
                : null;
            deep.push({
              id,
              group: "Course Content",
              label: rawName,
              subtitle: distinctTitle
                ? `${cLabel} · ${distinctTitle} · ${f.sectionTitle}`
                : `${cLabel} · ${f.sectionTitle}`,
              badge: f.ext.toUpperCase(),
              icon: (
                <FileTypeIcon
                  file={{
                    filename: f.fileName,
                    title: f.title,
                    ext: f.ext,
                    url: f.url,
                    content_type: f.mimeType,
                  }}
                  size={14}
                />
              ),
              action: () => {
                if (f.previewable) {
                  setPreviewFile(websiteFileToCanvasFile(f, 0));
                } else {
                  navigate(`/courses/${c.id}/website/files`);
                }
              },
            });
          }
        }
      }
    }

    // Merge persisted search index hits (instant search across sessions even before visiting courses)
    const persistedHits = searchPersistedIndex(activeAccountId, q, 20);
    for (const hit of persistedHits) {
      if (seen.has(hit.id)) continue;
      seen.add(hit.id);
      const icon =
        hit.kind === "assignment" ? (
          <ClipboardList size={14} />
        ) : hit.kind === "module" ? (
          <Layers size={14} />
        ) : hit.kind === "announcement" ? (
          <Megaphone size={14} />
        ) : hit.kind === "website-section" ? (
          <Globe size={14} />
        ) : hit.kind === "website-subpage" ? (
          <PanelRightOpen size={14} />
        ) : hit.kind === "website-file" ? (
          <FileTypeIcon
            file={{
              filename: hit.externalFile?.fileName,
              title: hit.externalFile?.title ?? hit.title,
              url: hit.externalFile?.url,
              content_type: hit.externalFile?.mimeType,
            }}
            size={14}
          />
        ) : (
          <FileText size={14} />
        );

      const hitLabel =
        hit.kind === "website-file" && hit.externalFile?.fileName
          ? hit.externalFile.fileName
          : hit.title;
      const rawSubtitle =
        hit.kind === "website-file" &&
        hit.externalFile?.fileName &&
        hit.externalFile.title &&
        hit.externalFile.title.toLowerCase() !==
          hit.externalFile.fileName.toLowerCase() &&
        !hit.subtitle.includes(hit.externalFile.title)
          ? `${hit.externalFile.title} · ${hit.subtitle}`
          : hit.subtitle;
      const hitSubtitle = hideCourse
        ? rawSubtitle
            .split(hit.courseLabel)
            .join(getCourseAlias(hit.courseId, orderedCourseIds))
        : rawSubtitle;

      deep.push({
        id: hit.id,
        group: "Course Content",
        label: hitLabel,
        subtitle: hitSubtitle,
        badge: hit.badge,
        icon,
        action: () => {
          if (hit.webPage) {
            openWebPage(hit.webPage);
          } else if (hit.externalFile && hit.externalFile.previewable) {
            setPreviewFile({
              id: -Math.abs(hit.id.length * 997 + hit.courseId),
              display_name: hit.externalFile.title,
              filename: hit.externalFile.fileName,
              "content-type": hit.externalFile.mimeType,
              content_type: hit.externalFile.mimeType,
              url: hit.externalFile.url,
              size: 0,
              is_external: true,
            });
          } else if (hit.route) {
            navigate(hit.route);
          }
        },
      });
    }

    const groupOrder: Record<CommandGroup, number> = {
      Navigation: 0,
      Courses: 1,
      "Course Content": 2,
      Actions: 3,
    };
    const sortByGroup = (list: CommandItem[]) =>
      list.slice().sort((a, b) => groupOrder[a.group] - groupOrder[b.group]);

    const matchedBase = base.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        (i.subtitle?.toLowerCase().includes(q) ?? false)
    );
    return sortByGroup([...matchedBase, ...deep].slice(0, 26));
  }, [
    activeAccountId,
    courses,
    navigate,
    hideCourse,
    hideGrade,
    openWebPage,
    privacy,
    privacyEnabled,
    query,
    queryClient,
    setPreviewFile,
    setTheme,
    togglePrivacyMode,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].action();
      setOpen(false);
    }
  };

  const activeItem = items[activeIndex];
  const activeOptionId = activeItem ? `cmd-opt-${activeIndex}` : undefined;

  return (
    <AppDialog
      open={open}
      onClose={() => setOpen(false)}
      title="Search and shortcuts"
      ariaLabel="Search and shortcuts"
      size="lg"
      hideHeaderClose
      bodyClassName="p-0"
    >
      <div className="flex items-center gap-2.5 border-b border-canvas-border px-3.5 py-2.5 transition-colors focus-within:border-[var(--accent)]">
        <Search size={15} className="shrink-0 text-canvas-muted" />
        <input
          data-dialog-initial-focus
          data-palette-input
          role="combobox"
          aria-expanded="true"
          aria-controls="command-palette-listbox"
          aria-activedescendant={activeOptionId}
          aria-label="Search courses, assignments, modules, and commands"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder="Search courses, assignments, modules, pages, or commands…"
          className="w-full bg-transparent text-[13.5px] text-canvas-text outline-none focus-visible:outline-none placeholder:text-canvas-muted"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="shrink-0 text-canvas-muted hover:text-canvas-text"
          >
            <X size={13} />
          </button>
        )}
        <kbd className="linear-kbd">ESC</kbd>
      </div>
      <div className="sr-only" aria-live="polite">
        {activeItem
          ? `${activeItem.label} (${activeIndex + 1} of ${items.length})`
          : "No matching results"}
      </div>
      <div
        id="command-palette-listbox"
        role="listbox"
        ref={listRef}
        className="max-h-[min(56vh,420px)] overflow-y-auto overscroll-contain p-1.5"
      >
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] font-medium text-canvas-secondary">
              No matching commands, courses, or indexed items
            </p>
            <p className="mt-1 text-[12px] text-canvas-muted">
              Open a course once to index its assignments, modules, and files for quick search.
            </p>
          </div>
        ) : (
          (() => {
            let lastRenderedGroup: CommandGroup | null = null;
            return items.map((item, idx) => {
              const showGroupHeader = item.group !== lastRenderedGroup;
              lastRenderedGroup = item.group;
              return (
                <React.Fragment key={item.id}>
                  {showGroupHeader && (
                    <div
                      role="presentation"
                      className={`px-2.5 pb-1 text-[12.5px] font-semibold text-canvas-muted ${
                        idx === 0 ? "pt-1" : "mt-1.5 border-t border-canvas-border pt-2.5"
                      }`}
                    >
                      {item.group}
                    </div>
                  )}
                  <button
                    id={`cmd-opt-${idx}`}
                    role="option"
                    aria-selected={idx === activeIndex}
                    type="button"
                    data-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      item.action();
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors"
                    style={
                      idx === activeIndex
                        ? { background: "var(--bg-selected)", color: "var(--text-1)" }
                        : undefined
                    }
                  >
                    <span className="shrink-0 text-canvas-muted">{item.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-canvas-text">
                        {item.label}
                      </span>
                      {item.subtitle && (
                        <span className="block truncate text-[12px] text-canvas-muted">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.badge && (
                      <span className="shrink-0 rounded bg-[var(--bg-badge)] px-1.5 py-0.5 text-[11px] text-canvas-muted">
                        {item.badge}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            });
          })()
        )}
      </div>
    </AppDialog>
  );
};
