import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, Users, X } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { formatPrivateUserName, isNameHidden } from "@/lib/privacy";
import { useAppStore } from "@/store/useAppStore";
import { InitialsAvatar, LabelPill } from "@/components/common/LinearGlyphs";
import { EmptyState, ErrorBanner, ListSkeleton } from "@/components/common/StateViews";

function formatEnrollmentRole(raw?: string): { label: string; color: string } {
  switch (raw) {
    case "TeacherEnrollment":
    case "Teacher":
      return { label: "Instructor", color: "var(--accent)" };
    case "TaEnrollment":
    case "TA":
      return { label: "TA", color: "var(--label-teal)" };
    case "DesignerEnrollment":
    case "Designer":
      return { label: "Designer", color: "var(--label-purple)" };
    case "ObserverEnrollment":
    case "Observer":
      return { label: "Observer", color: "var(--label-amber)" };
    case "StudentEnrollment":
    case "Student":
      return { label: "Student", color: "var(--text-3)" };
    default:
      return { label: raw || "Member", color: "var(--text-3)" };
  }
}

export const PeopleView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
  const privacy = useAppStore((s) => s.privacy);
  const hideName = isNameHidden(privacy);
  const [tab, setTab] = useState<"people" | "groups">("people");
  const [search, setSearch] = useState("");

  const peopleQ = useQuery({
    queryKey: ["people", cid],
    queryFn: () => canvasApi.getPeople(cid),
  });

  const groupsQ = useQuery({
    queryKey: ["groups", cid],
    queryFn: () => canvasApi.getGroups(cid),
    enabled: tab === "groups",
  });

  const q = search.trim().toLowerCase();
  const people = (peopleQ.data ?? []).filter(
    (u) => !q || u.name.toLowerCase().includes(q)
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="linear-fstrip justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="linear-seg" role="group" aria-label="People view">
            <button
              type="button"
              aria-pressed={tab === "people"}
              onClick={() => setTab("people")}
              className={`linear-seg-tab h-[22px] text-[12px] ${
                tab === "people" ? "active" : ""
              }`}
            >
              Roster
            </button>
            <button
              type="button"
              aria-pressed={tab === "groups"}
              onClick={() => setTab("groups")}
              className={`linear-seg-tab h-[22px] text-[12px] ${
                tab === "groups" ? "active" : ""
              }`}
            >
              Groups
            </button>
          </div>
          <span className="tabular-nums">
            {tab === "people"
              ? `${people.length} ${people.length === 1 ? "person" : "people"}`
              : `${(groupsQ.data ?? []).length} ${(groupsQ.data ?? []).length === 1 ? "group" : "groups"}`}
          </span>
        </div>

        {tab === "people" && (
          <div className="flex items-center gap-1.5 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-2 py-1">
            <Search size={12} className="text-canvas-muted" />
            <input
              aria-label="Filter roster"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter roster…"
              className="w-40 bg-transparent text-[12px] text-canvas-text outline-none placeholder:text-canvas-muted"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="text-canvas-muted hover:text-canvas-text"
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {tab === "people" ? (
          peopleQ.isLoading ? (
            <ListSkeleton rows={8} />
          ) : peopleQ.isError ? (
            <div className="p-6">
              <ErrorBanner error={peopleQ.error} onRetry={() => peopleQ.refetch()} />
            </div>
          ) : people.length === 0 ? (
            <EmptyState
              icon={<Users size={28} />}
              title={q ? "No matching people" : "No people found"}
              description={
                q ? "Try a different name or clear your search filter." : undefined
              }
              action={
                q ? (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="linear-ghost-btn bordered"
                  >
                    Clear search
                  </button>
                ) : undefined
              }
            />
          ) : (
            people.map((u) => {
              const displayName = formatPrivateUserName(privacy, u.name);
              const role = formatEnrollmentRole(
                u.enrollments?.[0]?.role ?? u.enrollments?.[0]?.type
              );
              return (
                <div key={u.id} className="linear-row min-h-[48px] py-2">
                  <InitialsAvatar
                    name={hideName ? "P" : displayName}
                    avatarUrl={hideName ? undefined : u.avatar_url}
                    color="#4a63b8"
                    size={28}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-canvas-text">
                      {displayName}
                    </div>
                    {!hideName && u.email && (
                      <div className="truncate text-[12px] text-canvas-muted">
                        {u.email}
                      </div>
                    )}
                  </div>
                  <LabelPill color={role.color} label={role.label} />
                </div>
              );
            })
          )
        ) : groupsQ.isLoading ? (
          <ListSkeleton rows={5} />
        ) : groupsQ.isError ? (
          <div className="p-6">
            <ErrorBanner error={groupsQ.error} onRetry={() => groupsQ.refetch()} />
          </div>
        ) : (groupsQ.data ?? []).length === 0 ? (
          <EmptyState
            title="No groups"
            description="There are no student groups in this course."
          />
        ) : (
          groupsQ.data!.map((g) => (
            <div key={g.id} className="linear-row min-h-[52px] py-2.5">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-canvas-text">{g.name}</div>
                {g.description && (
                  <p className="mt-0.5 text-[12px] text-canvas-muted">
                    {g.description}
                  </p>
                )}
              </div>
              <span className="text-[12px] text-canvas-muted tabular-nums">
                {g.members_count} members
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
