import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  LogOut,
  Plus,
  Save,
  Shield,
  SunMoon,
} from "lucide-react";
import { authApi, canvasApi, notifApi } from "@/lib/canvasApi";
import { useAppStore, type ThemeMode } from "@/store/useAppStore";
import type { NotificationSettings } from "@/types/canvas";
import { Spinner } from "@/components/common/StateViews";

export const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeAccount = useAppStore((s) => s.activeAccount);
  const accounts = useAppStore((s) => s.accounts);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);

  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: () => notifApi.getSettings(),
  });

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });

  const [draft, setDraft] = useState<NotificationSettings | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (settingsQ.data) setDraft(settingsQ.data);
  }, [settingsQ.data]);

  const saveMutation = useMutation({
    mutationFn: (s: NotificationSettings) => notifApi.updateSettings(s),
    onSuccess: (updated) => {
      setDraft(updated);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    },
  });

  const handleSwitch = async (id: string) => {
    const list = await authApi.switchAccount(id);
    setAccounts(list);
    setActiveAccount(list.find((a) => a.is_active) ?? null);
    queryClient.clear();
  };

  const handleSignOut = async (id: string) => {
    const list = await authApi.signOut(id);
    setAccounts(list);
    const next = list.find((a) => a.is_active) ?? null;
    setActiveAccount(next);
    queryClient.clear();
    if (!next) navigate("/login");
  };

  const toggleMutedCourse = (cid: number) => {
    if (!draft) return;
    const exists = draft.muted_course_ids.includes(cid);
    setDraft({
      ...draft,
      muted_course_ids: exists
        ? draft.muted_course_ids.filter((x) => x !== cid)
        : [...draft.muted_course_ids, cid],
    });
  };

  if (settingsQ.isLoading || !draft) return <Spinner label="Loading settings..." />;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="text-xs font-semibold text-emerald-600">Saved!</span>
          )}
          <button
            onClick={() => saveMutation.mutate(draft)}
            disabled={saveMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-canvas-primary px-4 py-2 text-xs font-semibold text-white hover:bg-canvas-primary-hover disabled:opacity-60"
          >
            <Save size={14} /> Save Preferences
          </button>
        </div>
      </div>

      {/* Connected Accounts */}
      <section className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Shield size={16} className="text-canvas-primary" />
            Connected Canvas Accounts
          </h2>
          <button
            onClick={() => navigate("/login?add=1")}
            className="inline-flex items-center gap-1 rounded-lg border border-canvas-border px-2.5 py-1 text-xs font-medium hover:bg-canvas-surface-alt"
          >
            <Plus size={13} /> Add School
          </button>
        </div>
        <div className="space-y-2">
          {accounts.map((acc) => (
            <div
              key={acc.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${
                acc.id === activeAccount?.id
                  ? "border-canvas-primary bg-canvas-primary/5"
                  : "border-canvas-border bg-canvas-bg"
              }`}
            >
              <div>
                <div className="text-sm font-semibold">{acc.user_name}</div>
                <div className="text-xs text-canvas-muted">
                  {acc.base_url} • {acc.auth_mode === "oauth_mobile" ? `Mobile OAuth (${acc.platform})` : "Manual Token"}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {acc.id !== activeAccount?.id && (
                  <button
                    onClick={() => handleSwitch(acc.id)}
                    className="rounded-md border border-canvas-border px-2.5 py-1 text-xs font-medium hover:bg-canvas-surface-alt"
                  >
                    Switch
                  </button>
                )}
                <button
                  onClick={() => handleSignOut(acc.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950/30"
                >
                  <LogOut size={12} /> Sign Out
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Appearance */}
      <section className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <SunMoon size={16} className="text-amber-500" />
          Appearance
        </h2>
        <div className="flex gap-2">
          {(["light", "dark", "system"] as ThemeMode[]).map((t) => (
            <button
              key={t}
              onClick={() => setTheme(t)}
              className={`rounded-lg border px-4 py-2 text-xs font-semibold capitalize ${
                theme === t
                  ? "border-canvas-primary bg-canvas-primary/10 text-canvas-primary"
                  : "border-canvas-border bg-canvas-bg text-canvas-muted"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </section>

      {/* Background Polling & Notifications */}
      <section className="space-y-4 rounded-xl border border-canvas-border bg-canvas-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <BellRing size={16} className="text-blue-600" />
            Notifications & System Tray
          </h2>
          <button
            onClick={() => notifApi.sendTest()}
            className="rounded-lg border border-canvas-border px-3 py-1.5 text-xs font-semibold hover:bg-canvas-surface-alt"
          >
            Send Test Notification
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            <span>Enable background monitoring</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.paused}
              onChange={(e) => setDraft({ ...draft, paused: e.target.checked })}
            />
            <span>Pause native toast popups</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={draft.minimize_to_tray}
              onChange={(e) => setDraft({ ...draft, minimize_to_tray: e.target.checked })}
            />
            <span>Minimize to system tray on close</span>
          </label>
          <div className="flex items-center gap-2 text-xs">
            <span>Poll every</span>
            <input
              type="number"
              min={1}
              max={60}
              value={draft.poll_interval_minutes}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  poll_interval_minutes: Math.max(1, Math.min(60, Number(e.target.value) || 5)),
                })
              }
              className="w-16 rounded border border-canvas-border bg-canvas-bg px-2 py-1 text-center"
            />
            <span>minutes</span>
          </div>
        </div>

        <div className="border-t border-canvas-border pt-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-canvas-muted">
            Alert Categories
          </h3>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {(Object.keys(draft.categories) as Array<keyof NotificationSettings["categories"]>).map(
              (key) => (
                <label key={key} className="flex items-center gap-2 text-xs capitalize">
                  <input
                    type="checkbox"
                    checked={draft.categories[key]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        categories: { ...draft.categories, [key]: e.target.checked },
                      })
                    }
                  />
                  <span>{key}</span>
                </label>
              )
            )}
          </div>
        </div>

        <div className="border-t border-canvas-border pt-4">
          <label className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-canvas-muted">
            <input
              type="checkbox"
              checked={draft.quiet_hours_enabled}
              onChange={(e) => setDraft({ ...draft, quiet_hours_enabled: e.target.checked })}
            />
            Quiet Hours
          </label>
          {draft.quiet_hours_enabled && (
            <div className="flex items-center gap-3 text-xs">
              <input
                type="time"
                value={draft.quiet_hours_start}
                onChange={(e) => setDraft({ ...draft, quiet_hours_start: e.target.value })}
                className="rounded border border-canvas-border bg-canvas-bg px-2 py-1"
              />
              <span>to</span>
              <input
                type="time"
                value={draft.quiet_hours_end}
                onChange={(e) => setDraft({ ...draft, quiet_hours_end: e.target.value })}
                className="rounded border border-canvas-border bg-canvas-bg px-2 py-1"
              />
            </div>
          )}
        </div>

        {(coursesQ.data ?? []).length > 0 && (
          <div className="border-t border-canvas-border pt-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-canvas-muted">
              Muted Courses (Suppress Notifications)
            </h3>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {coursesQ.data!.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={draft.muted_course_ids.includes(c.id)}
                    onChange={() => toggleMutedCourse(c.id)}
                  />
                  <span className="truncate">{c.course_code ?? c.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
