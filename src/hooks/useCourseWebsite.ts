import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { canvasApi, externalSiteApi } from "@/lib/canvasApi";
import {
  loadCourseWebsiteConfig,
  type CourseWebsiteConfig,
} from "@/lib/localData";
import { upsertSearchIndexEntries } from "@/lib/searchIndex";
import {
  parseCourseWebsiteHtml,
  selectAdditionalWebsiteSections,
  suggestCourseWebsiteUrl,
  type ParsedCourseWebsite,
  type ParsedWebsiteSection,
} from "@/lib/courseWebsiteParser";
import { useAppStore } from "@/store/useAppStore";

export interface CourseWebsiteState {
  config: CourseWebsiteConfig | null;
  suggestedUrl: string | null;
  isLoading: boolean;
  isFetching: boolean;
  error: unknown;
  authRequired: boolean;
  authRealm: string | null;
  authHost: string | null;
  parsed: ParsedCourseWebsite | null;
  additionalSections: ParsedWebsiteSection[];
  visibleCanvasTabIds: Set<string>;
  refetch: () => void;
}

export function useCourseWebsite(
  cid: number,
  courseMeta?: { course_code?: string | null; name?: string | null },
  opts?: { enabled?: boolean }
): CourseWebsiteState {
  const fetchEnabled = opts?.enabled !== false;
  const accountId = useAppStore((s) => s.activeAccount?.id);
  const queryClient = useQueryClient();
  const [configVersion, setConfigVersion] = useState(0);

  useEffect(() => {
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ courseId?: number }>).detail;
      if (!detail || detail.courseId === cid) {
        setConfigVersion((v) => v + 1);
      }
    };
    window.addEventListener("canvas-desktop:course-website-changed", onChanged);
    return () =>
      window.removeEventListener(
        "canvas-desktop:course-website-changed",
        onChanged
      );
  }, [cid]);

  const config = useMemo(() => {
    void configVersion;
    return Number.isFinite(cid) ? loadCourseWebsiteConfig(accountId, cid) : null;
  }, [accountId, cid, configVersion]);

  const suggestedUrl = useMemo(
    () => suggestCourseWebsiteUrl(courseMeta?.course_code, courseMeta?.name),
    [courseMeta?.course_code, courseMeta?.name]
  );

  const tabsQ = useQuery({
    queryKey: ["course-tabs", cid],
    queryFn: () => canvasApi.getCourseTabs(cid),
    enabled: fetchEnabled && Number.isFinite(cid) && cid > 0,
    staleTime: 5 * 60 * 1000,
  });

  const visibleCanvasTabIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of tabsQ.data ?? []) {
      if (!t.hidden) set.add(t.id);
    }
    return set;
  }, [tabsQ.data]);

  const activeUrl = config?.enabled ? config.url : "";

  const pageQ = useQuery({
    queryKey: ["course-website", activeUrl],
    queryFn: () => externalSiteApi.fetchPage(activeUrl),
    enabled: fetchEnabled && Boolean(activeUrl),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const parsed = useMemo(() => {
    const data = pageQ.data;
    if (!data || data.auth_required || !data.html) return null;
    return parseCourseWebsiteHtml(data.html, data.final_url || activeUrl);
  }, [pageQ.data, activeUrl]);

  // Persist search index entries whenever parsed
  useEffect(() => {
    if (!parsed || !Number.isFinite(cid)) return;
    const baseDir = parsed.baseDirUrl || activeUrl;

    const courseLabel =
      courseMeta?.course_code || courseMeta?.name || parsed.title || `Course ${cid}`;
    const entries = [
      ...parsed.sections.map((sec) => ({
        id: `web-sec:${cid}:${sec.id}`,
        kind: "website-section" as const,
        courseId: cid,
        courseLabel,
        title: sec.title,
        subtitle: `${courseLabel} · Course Website`,
        badge: "Website",
        route: `/courses/${cid}/website/${sec.id}`,
      })),
      ...parsed.allSubpages.map((sp) => ({
        id: `web-sp:${cid}:${sp.id}`,
        kind: "website-subpage" as const,
        courseId: cid,
        courseLabel,
        title: sp.title,
        subtitle: `${courseLabel} · ${sp.sectionTitle}`,
        badge: "Subpage",
        webPage: {
          url: sp.url,
          title: sp.title,
          courseBaseUrl: baseDir,
          courseId: cid,
        },
      })),
      ...parsed.allFiles.map((f) => {
        const rawName = f.fileName || f.title;
        const distinctTitle =
          f.title && f.title.toLowerCase() !== rawName.toLowerCase()
            ? f.title
            : null;
        return {
          id: `web-f:${cid}:${f.id}`,
          kind: "website-file" as const,
          courseId: cid,
          courseLabel,
          title: rawName,
          subtitle: distinctTitle
            ? `${courseLabel} · ${distinctTitle} · ${f.sectionTitle}`
            : `${courseLabel} · ${f.sectionTitle}`,
          badge: f.ext.toUpperCase(),
          route: `/courses/${cid}/website/files`,
          externalFile: {
            url: f.url,
            title: f.title,
            fileName: f.fileName,
            mimeType: f.mimeType,
            previewable: f.previewable,
          },
        };
      }),
    ];
    upsertSearchIndexEntries(accountId, entries);
  }, [accountId, activeUrl, cid, courseMeta?.course_code, courseMeta?.name, parsed]);

  const additionalSections = useMemo(() => {
    if (!parsed) return [];
    return selectAdditionalWebsiteSections(parsed.sections, visibleCanvasTabIds, {
      showOverlapping: config?.showOverlappingSections ?? false,
      hiddenSectionIds: config?.hiddenSectionIds ?? [],
    });
  }, [
    parsed,
    visibleCanvasTabIds,
    config?.showOverlappingSections,
    config?.hiddenSectionIds,
  ]);

  const refetch = () => {
    if (activeUrl) {
      queryClient.invalidateQueries({ queryKey: ["course-website", activeUrl] });
    }
  };

  return {
    config,
    suggestedUrl,
    isLoading: Boolean(activeUrl) && pageQ.isLoading,
    isFetching: Boolean(activeUrl) && pageQ.isFetching,
    error: pageQ.isError ? pageQ.error : null,
    authRequired: Boolean(pageQ.data?.auth_required),
    authRealm: pageQ.data?.realm ?? null,
    authHost: pageQ.data?.host ?? null,
    parsed,
    additionalSections,
    visibleCanvasTabIds,
    refetch,
  };
}
