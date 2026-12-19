import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, Users } from "lucide-react";
import { canvasApi } from "@/lib/canvasApi";
import { EmptyState, ErrorBanner, Spinner } from "@/components/common/StateViews";

export const PeopleView: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const cid = Number(courseId);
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
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold">People</h2>
          <div className="flex rounded-lg border border-canvas-border bg-canvas-surface p-0.5 text-xs">
            <button
              onClick={() => setTab("people")}
              className={`rounded-md px-3 py-1 font-medium ${
                tab === "people" ? "bg-canvas-primary text-white" : "text-canvas-muted"
              }`}
            >
              Roster
            </button>
            <button
              onClick={() => setTab("groups")}
              className={`rounded-md px-3 py-1 font-medium ${
                tab === "groups" ? "bg-canvas-primary text-white" : "text-canvas-muted"
              }`}
            >
              Groups
            </button>
          </div>
        </div>

        {tab === "people" && (
          <div className="flex items-center gap-2 rounded-lg border border-canvas-border bg-canvas-surface px-2.5 py-1.5">
            <Search size={14} className="text-canvas-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search people..."
              className="w-44 bg-transparent text-xs outline-none"
            />
          </div>
        )}
      </div>

      {tab === "people" ? (
        peopleQ.isLoading ? (
          <Spinner label="Loading roster..." />
        ) : peopleQ.isError ? (
          <ErrorBanner error={peopleQ.error} />
        ) : people.length === 0 ? (
          <EmptyState icon={<Users size={32} />} title="No people found" />
        ) : (
          <div className="divide-y divide-canvas-border overflow-hidden rounded-xl border border-canvas-border bg-canvas-surface">
            {people.map((u) => (
              <div key={u.id} className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-canvas-surface-alt text-xs font-semibold">
                    {u.avatar_url ? (
                      <img src={u.avatar_url} alt={u.name} className="h-full w-full object-cover" />
                    ) : (
                      u.name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{u.name}</div>
                    {u.email && <div className="text-xs text-canvas-muted">{u.email}</div>}
                  </div>
                </div>
                <span className="rounded bg-canvas-surface-alt px-2 py-0.5 text-[11px] font-medium text-canvas-muted">
                  {u.enrollments?.[0]?.role ?? u.enrollments?.[0]?.type ?? "Member"}
                </span>
              </div>
            ))}
          </div>
        )
      ) : groupsQ.isLoading ? (
        <Spinner />
      ) : (groupsQ.data ?? []).length === 0 ? (
        <EmptyState title="No groups" description="There are no student groups in this course." />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {groupsQ.data!.map((g) => (
            <div
              key={g.id}
              className="rounded-xl border border-canvas-border bg-canvas-surface p-4"
            >
              <div className="font-bold">{g.name}</div>
              {g.description && (
                <p className="mt-1 text-xs text-canvas-muted">{g.description}</p>
              )}
              <div className="mt-2 text-xs text-canvas-muted">{g.members_count} members</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
