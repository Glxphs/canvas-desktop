import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, EyeOff, KeyRound, LogOut, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { authApi, canvasApi, externalSiteApi, notifApi } from "@/lib/canvasApi";
import { clearAccountDrafts } from "@/lib/drafts";
import { formatPrivateCourseName, formatPrivateUserName, isNameHidden } from "@/lib/privacy";
import { usePendingWork } from "@/hooks/usePendingWork";
import { useAppStore, type ThemeMode } from "@/store/useAppStore";
import type { NotificationSettings } from "@/types/canvas";
import { ConfirmDialog } from "@/components/common/AppDialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { InitialsAvatar } from "@/components/common/LinearGlyphs";
import {
  DetailPageSkeleton,
  ErrorBanner,
  InlineFeedback,
} from "@/components/common/StateViews";

const ThemeSwatch: React.FC<{ mode: ThemeMode }> = ({ mode }) => {
  if (mode === "system") {
    return (
      <div className="flex h-12 w-full overflow-hidden rounded-lg border border-canvas-border">
        <div className="flex w-1/2 bg-[#ffffff]">
          <div className="w-1/3 border-r border-black/10 bg-[#dde7f6]" />
          <div className="flex flex-1 flex-col gap-1 bg-[#ffffff] p-1.5">
            <div className="h-1.5 w-3/4 rounded-sm bg-[#141a30]/25" />
            <div className="h-1.5 w-1/2 rounded-sm bg-[#1f3fa8]" />
          </div>
        </div>
        <div className="flex w-1/2 bg-[#0f131e]">
          <div className="w-1/3 border-r border-white/10 bg-[#111930]" />
          <div className="flex flex-1 flex-col gap-1 bg-[#0f131e] p-1.5">
            <div className="h-1.5 w-3/4 rounded-sm bg-[#eef1f9]/25" />
            <div className="h-1.5 w-1/2 rounded-sm bg-[#9db6ff]" />
          </div>
        </div>
      </div>
    );
  }
  const dark = mode === "dark";
  return (
    <div
      className="flex h-12 w-full overflow-hidden rounded-lg border border-canvas-border"
      style={{ background: dark ? "#0f131e" : "#ffffff" }}
    >
      <div
        className="flex w-1/3 flex-col gap-1 p-1.5"
        style={{
          background: dark ? "#111930" : "#dde7f6",
          borderRight: dark ? "1px solid rgba(255,255,255,0.10)" : "1px solid rgba(23,43,99,0.11)",
        }}
      >
        <div
          className="h-1.5 w-full rounded-sm"
          style={{ background: dark ? "rgba(238,241,249,0.22)" : "rgba(20,26,48,0.20)" }}
        />
        <div
          className="h-1.5 w-2/3 rounded-sm"
          style={{ background: dark ? "#9db6ff" : "#1f3fa8" }}
        />
      </div>
      <div className="flex flex-1 flex-col justify-between p-1.5">
        <div className="flex items-center justify-between gap-1">
          <div
            className="h-1.5 w-1/2 rounded-sm"
            style={{ background: dark ? "rgba(238,241,249,0.28)" : "rgba(20,26,48,0.22)" }}
          />
          <div
            className="h-2 w-4 rounded-sm"
            style={{ background: dark ? "#9db6ff" : "#1f3fa8" }}
          />
        </div>
        <div
          className="h-1 w-full rounded-sm"
          style={{ background: dark ? "rgba(238,241,249,0.10)" : "rgba(20,26,48,0.10)" }}
        />
        <div
          className="h-1 w-4/5 rounded-sm"
          style={{ background: dark ? "rgba(238,241,249,0.10)" : "rgba(20,26,48,0.10)" }}
        />
      </div>
    </div>
  );
};

function settingsEqual(a: NotificationSettings | null, b: NotificationSettings | null): boolean {
  if (!a || !b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

const TIME_RE = /^\d{2}:\d{2}$/;

export const SettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeAccount = useAppStore((s) => s.activeAccount);
  const accounts = useAppStore((s) => s.accounts);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const privacy = useAppStore((s) => s.privacy);
  const setPrivacy = useAppStore((s) => s.setPrivacy);
  const hideName = isNameHidden(privacy);

  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: () => notifApi.getSettings(),
  });

  const coursesQ = useQuery({
    queryKey: ["courses"],
    queryFn: () => canvasApi.getCourses("active"),
  });
  const orderedCourseIds = useMemo(
    () => (coursesQ.data ?? []).map((c) => c.id),
    [coursesQ.data]
  );

  const siteCredsQ = useQuery({
    queryKey: ["site-credentials"],
    queryFn: () => externalSiteApi.listCredentials(),
  });

  const [removeCredHost, setRemoveCredHost] = useState<string | null>(null);
  const [credError, setCredError] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<{ status: "idle" | "success" | "error"; message: string | null }>({
    status: "idle",
    message: null,
  });

  const deleteSiteCredMutation = useMutation({
    retry: false,
    mutationFn: (host: string) => externalSiteApi.deleteCredential(host),
    onSuccess: () => {
      setRemoveCredHost(null);
      setCredError(null);
      queryClient.invalidateQueries({ queryKey: ["site-credentials"] });
      queryClient.invalidateQueries({ queryKey: ["course-website"] });
    },
    onError: (err) => {
      setCredError(err instanceof Error ? err.message : String(err));
    },
  });

  const [savedSnapshot, setSavedSnapshot] = useState<NotificationSettings | null>(null);
  const [draft, setDraft] = useState<NotificationSettings | null>(null);
  const [pollText, setPollText] = useState("5");
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingAccountAction, setPendingAccountAction] = useState<
    { type: "switch"; id: string } | { type: "signout"; id: string } | null
  >(null);

  const isDirty = useMemo(() => {
    if (!draft || !savedSnapshot) return false;
    return !settingsEqual(draft, savedSnapshot) || pollText !== String(savedSnapshot.poll_interval_minutes);
  }, [draft, pollText, savedSnapshot]);

  // Do NOT overwrite dirty draft during background refetch
  useEffect(() => {
    if (!settingsQ.data) return;
    if (!savedSnapshot || !isDirty) {
      setSavedSnapshot(settingsQ.data);
      setDraft(settingsQ.data);
      setPollText(String(settingsQ.data.poll_interval_minutes));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsQ.data]);

  const pollNumber = Number(pollText);
  const pollValid =
    pollText.trim() !== "" &&
    Number.isInteger(pollNumber) &&
    pollNumber >= 1 &&
    pollNumber <= 60;
  const timesValid =
    !draft?.quiet_hours_enabled ||
    (TIME_RE.test(draft.quiet_hours_start) && TIME_RE.test(draft.quiet_hours_end));
  const formValid = Boolean(draft && pollValid && timesValid);

  const saveMutation = useMutation({
    retry: false,
    mutationFn: (s: NotificationSettings) => notifApi.updateSettings(s),
    onSuccess: (updated) => {
      setSavedSnapshot(updated);
      setDraft(updated);
      setPollText(String(updated.poll_interval_minutes));
      setSaveError(null);
      queryClient.setQueryData(["settings"], updated);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2500);
    },
    onError: (err) => {
      setSavedNotice(false);
      setSaveError(err instanceof Error ? err.message : String(err));
    },
  });

  const handleSave = useCallback(() => {
    if (!draft || !formValid || saveMutation.isPending) return;
    saveMutation.mutate({
      ...draft,
      poll_interval_minutes: pollNumber,
    });
  }, [draft, formValid, pollNumber, saveMutation]);

  const handleDiscard = useCallback(() => {
    if (!savedSnapshot) return;
    setDraft(savedSnapshot);
    setPollText(String(savedSnapshot.poll_interval_minutes));
    setSaveError(null);
  }, [savedSnapshot]);

  usePendingWork({
    id: "settings-preferences",
    label: "Unsaved notification preferences",
    isDirty,
    onDiscard: handleDiscard,
  });

  const executeSwitch = async (id: string) => {
    const list = await authApi.switchAccount(id);
    setAccounts(list);
    setActiveAccount(list.find((a) => a.is_active) ?? null);
    queryClient.clear();
  };

  const executeSignOut = async (id: string) => {
    clearAccountDrafts(id);
    const list = await authApi.signOut(id);
    setAccounts(list);
    const next = list.find((a) => a.is_active) ?? null;
    setActiveAccount(next);
    queryClient.clear();
    if (!next) navigate("/login");
  };

  const handleSwitch = (id: string) => {
    if (isDirty) {
      setPendingAccountAction({ type: "switch", id });
      return;
    }
    executeSwitch(id);
  };

  const handleSignOut = (id: string) => {
    setPendingAccountAction({ type: "signout", id });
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

  if (settingsQ.isLoading && !draft) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader title="Settings" />
        <DetailPageSkeleton />
      </div>
    );
  }

  if (settingsQ.isError && !draft) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PageHeader title="Settings" />
        <div className="mx-auto w-full max-w-3xl p-6">
          <ErrorBanner
            error={settingsQ.error}
            onRetry={() => settingsQ.refetch()}
          />
        </div>
      </div>
    );
  }

  if (!draft) return null;

  const pendingAccount = pendingAccountAction
    ? accounts.find((a) => a.id === pendingAccountAction.id) ?? null
    : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="Settings" />

      <div className="route-scroll">
        <div className="mx-auto max-w-3xl divide-y divide-canvas-border px-6 py-2">
          {/* Appearance — applies immediately */}
          <section className="py-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-canvas-text">Appearance</h2>
                <p className="mt-0.5 text-[12.5px] text-canvas-muted">
                  Choose between light, dark, or match your system preference.
                </p>
              </div>
              <span className="rounded-full border border-canvas-border bg-[var(--bg-pill)] px-2.5 py-0.5 text-[11px] font-medium text-canvas-secondary">
                Applies immediately
              </span>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              {(
                [
                  ["light", "Light"],
                  ["dark", "Dark"],
                  ["system", "System"],
                ] as Array<[ThemeMode, string]>
              ).map(([mode, label]) => {
                const active = theme === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTheme(mode)}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? "border-canvas-primary bg-[var(--bg-selected)]"
                        : "border-canvas-border bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <ThemeSwatch mode={mode} />
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-canvas-text">
                        {label}
                      </span>
                      {active && (
                        <Check size={13} className="text-[var(--accent-text)]" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Connected Accounts */}
          <section className="py-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-canvas-text">
                  Connected accounts
                </h2>
                <p className="mt-0.5 text-[12.5px] text-canvas-muted">
                  Switch between schools or manage signed-in sessions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/login?add=1")}
                className="linear-ghost-btn bordered"
              >
                <Plus size={13} />
                <span>Add school</span>
              </button>
            </div>
            <div className="mt-4 overflow-hidden rounded-lg border border-canvas-border">
              {accounts.map((acc, idx) => {
                const active = acc.id === activeAccount?.id;
                const displayUser = formatPrivateUserName(privacy, acc.user_name);
                return (
                  <div
                    key={acc.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 ${
                      idx > 0 ? "border-t border-canvas-border" : ""
                    } ${active ? "bg-[var(--bg-selected)]/60" : "bg-[var(--bg-surface)]"}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <InitialsAvatar
                        name={hideName ? "P" : acc.user_name}
                        avatarUrl={hideName ? undefined : acc.avatar_url}
                        size={28}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[13px] font-medium text-canvas-text">
                          <span className="truncate">{displayUser}</span>
                          {active && (
                            <span className="linear-pill py-0 text-[11px] text-[var(--accent-text)]">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[12px] text-canvas-muted">
                          {hideName ? "Hidden host" : acc.base_url} ·{" "}
                          {acc.auth_mode === "oauth_mobile"
                            ? "School sign-in"
                            : "Access token"}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!active && (
                        <button
                          type="button"
                          onClick={() => handleSwitch(acc.id)}
                          className="linear-ghost-btn bordered h-[26px] text-[12px]"
                        >
                          Switch
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSignOut(acc.id)}
                        className="linear-ghost-btn bordered h-[26px] text-[12px] hover:text-[var(--status-urgent-text,var(--status-urgent))]"
                      >
                        <LogOut size={12} />
                        <span>Sign out</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Privacy Mode — applies immediately */}
          <section className="py-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <EyeOff size={15} className="text-[var(--accent-text)]" />
                <div>
                  <h2 className="text-[14px] font-semibold text-canvas-text">
                    Privacy mode
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-canvas-muted">
                    Hide personal details when studying in public or sharing your screen.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full border border-canvas-border bg-[var(--bg-pill)] px-2.5 py-0.5 text-[11px] font-medium text-canvas-secondary">
                  Applies immediately
                </span>
                <button
                  type="button"
                  aria-pressed={privacy.enabled}
                  onClick={() => setPrivacy({ enabled: !privacy.enabled })}
                  className={
                    privacy.enabled
                      ? "linear-primary-btn"
                      : "linear-ghost-btn bordered"
                  }
                >
                  <span>{privacy.enabled ? "Privacy On" : "Privacy Off"}</span>
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={privacy.hideName}
                  onChange={(e) =>
                    setPrivacy({ hideName: e.target.checked, enabled: true })
                  }
                />
                <span>Hide my name</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={privacy.blurGrades}
                  onChange={(e) =>
                    setPrivacy({ blurGrades: e.target.checked, enabled: true })
                  }
                />
                <span>Hide grades &amp; scores</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-md border border-canvas-border bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={privacy.blurCourses}
                  onChange={(e) =>
                    setPrivacy({ blurCourses: e.target.checked, enabled: true })
                  }
                />
                <span>Hide course names</span>
              </label>
            </div>

            <p className="mt-3 text-[12px] leading-relaxed text-canvas-muted">
              Hides these details everywhere in this app. It cannot change what a course website or a
              teacher's page shows, or Windows notifications. Turn on{" "}
              <strong>Pause Windows notifications</strong> below before you share your screen.
            </p>
          </section>

          {/* Background Polling & Notifications (Saved Preference Draft) */}
          <section className="space-y-5 py-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-canvas-text">
                  Notifications &amp; system tray
                </h2>
                <p className="mt-0.5 text-[12.5px] text-canvas-muted">
                  Choose what you are told about, and when.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {isDirty && (
                  <span className="text-[12px] font-medium text-[var(--status-progress-text,var(--status-progress))]">
                    Unsaved changes
                  </span>
                )}
                {savedNotice && !isDirty && (
                  <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--status-success-text,var(--status-success))]">
                    <Check size={13} /> Saved
                  </span>
                )}
                {isDirty && (
                  <button
                    type="button"
                    disabled={saveMutation.isPending}
                    onClick={handleDiscard}
                    className="linear-ghost-btn bordered"
                  >
                    <RotateCcw size={13} />
                    <span>Discard changes</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!isDirty || !formValid || saveMutation.isPending}
                  className="linear-primary-btn"
                >
                  <Save size={13} />
                  <span>{saveMutation.isPending ? "Saving…" : "Save preferences"}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await notifApi.sendTest();
                      setTestNotice({ status: "success", message: "Test notification sent." });
                    } catch (err) {
                      setTestNotice({
                        status: "error",
                        message: err instanceof Error ? err.message : String(err),
                      });
                    }
                  }}
                  className="linear-ghost-btn bordered"
                >
                  Send test
                </button>
              </div>
            </div>

            {testNotice.message && (
              <InlineFeedback
                status={testNotice.status === "error" ? "error" : "success"}
                message={testNotice.message}
                onDismiss={() => setTestNotice({ status: "idle", message: null })}
              />
            )}

            {saveError && (
              <InlineFeedback
                status="error"
                message={`Failed to save preferences: ${saveError}`}
                onDismiss={() => setSaveError(null)}
              />
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                />
                <span>Check Canvas in the background</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={draft.paused}
                  onChange={(e) => setDraft({ ...draft, paused: e.target.checked })}
                />
                <span>Pause Windows notifications</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-canvas-text">
                <input
                  type="checkbox"
                  checked={draft.minimize_to_tray}
                  onChange={(e) =>
                    setDraft({ ...draft, minimize_to_tray: e.target.checked })
                  }
                />
                <span>Keep running in the system tray when closed</span>
              </label>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[13px] text-canvas-text">
                  <label htmlFor="settings-poll-interval">Check every</label>
                  <input
                    id="settings-poll-interval"
                    type="number"
                    min={1}
                    max={60}
                    value={pollText}
                    aria-invalid={!pollValid}
                    onWheel={(e) => e.currentTarget.blur()}
                    onChange={(e) => setPollText(e.target.value)}
                    className={`linear-input w-16 py-1 text-center tabular-nums ${
                      !pollValid ? "border-[var(--status-urgent)]" : ""
                    }`}
                  />
                  <span className="text-canvas-muted">minutes</span>
                </div>
                {!pollValid && (
                  <p className="text-[11.5px] text-[var(--status-urgent-text,var(--status-urgent))]">
                    Enter a whole number between 1 and 60.
                  </p>
                )}
              </div>
            </div>

            <div className="border-t border-canvas-border pt-4">
              <h3 className="mb-2.5 text-[12.5px] font-semibold text-canvas-muted">
                Alert categories
              </h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {(
                  Object.keys(draft.categories) as Array<
                    keyof NotificationSettings["categories"]
                  >
                )
                  // Canvas sends no discussion alerts to this app, so there is nothing to switch
                  .filter((key) => key !== "discussions")
                  .map((key) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 text-[13px] text-canvas-text capitalize"
                  >
                    <input
                      type="checkbox"
                      checked={draft.categories[key]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          categories: {
                            ...draft.categories,
                            [key]: e.target.checked,
                          },
                        })
                      }
                    />
                    <span>{key}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-canvas-border pt-4">
              <label className="mb-2.5 flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-canvas-muted">
                <input
                  type="checkbox"
                  checked={draft.quiet_hours_enabled}
                  onChange={(e) =>
                    setDraft({ ...draft, quiet_hours_enabled: e.target.checked })
                  }
                />
                Quiet hours
              </label>
              {draft.quiet_hours_enabled && (
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5 text-[13px]">
                    <input
                      aria-label="Quiet hours start"
                      type="time"
                      value={draft.quiet_hours_start}
                      onChange={(e) =>
                        setDraft({ ...draft, quiet_hours_start: e.target.value })
                      }
                      className="linear-input py-1"
                    />
                    <span className="text-canvas-muted">to</span>
                    <input
                      aria-label="Quiet hours end"
                      type="time"
                      value={draft.quiet_hours_end}
                      onChange={(e) =>
                        setDraft({ ...draft, quiet_hours_end: e.target.value })
                      }
                      className="linear-input py-1"
                    />
                  </div>
                  {!timesValid && (
                    <p className="text-[11.5px] text-[var(--status-urgent-text,var(--status-urgent))]">
                      Enter valid start and end times.
                    </p>
                  )}
                </div>
              )}
            </div>

            {(coursesQ.data ?? []).length > 0 && (
              <div className="border-t border-canvas-border pt-4">
                <h3 className="mb-2.5 text-[12.5px] font-semibold text-canvas-muted">
                  Muted courses
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {coursesQ.data!.map((c) => (
                    <label
                      key={c.id}
                      className="flex cursor-pointer items-center gap-2 text-[13px] text-canvas-text"
                    >
                      <input
                        type="checkbox"
                        checked={draft.muted_course_ids.includes(c.id)}
                        onChange={() => toggleMutedCourse(c.id)}
                      />
                      <span className="truncate">
                        {formatPrivateCourseName(
                          privacy,
                          c.course_code && c.name && !c.name.startsWith(c.course_code)
                            ? `${c.course_code} — ${c.name}`
                            : c.name || c.course_code || `Course ${c.id}`,
                          c.id,
                          orderedCourseIds
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {isDirty && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--status-progress-border,var(--status-progress))] bg-[var(--status-progress-bg,transparent)] px-3.5 py-2.5 text-[12px]">
                <span className="font-medium text-[var(--status-progress-text,var(--status-progress))]">
                  Unsaved notification changes
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saveMutation.isPending}
                    onClick={handleDiscard}
                    className="linear-ghost-btn bordered"
                  >
                    Discard changes
                  </button>
                  <button
                    type="button"
                    disabled={!formValid || saveMutation.isPending}
                    onClick={handleSave}
                    className="linear-primary-btn"
                  >
                    {saveMutation.isPending ? "Saving…" : "Save preferences"}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Saved Course Website Credentials */}
          <section className="py-6">
            <div className="mb-3 flex items-center gap-2">
              <KeyRound size={15} className="text-[var(--accent-text)]" />
              <h2 className="text-[14px] font-semibold text-canvas-text">
                Saved course website sign-ins
              </h2>
            </div>
            <p className="mb-3 text-[12px] text-canvas-muted">
              User names and passwords for course websites that ask for them
              (e.g. <span className="font-mono">course.cse.ust.hk</span>). Kept only on
              this computer.
            </p>
            {(siteCredsQ.data ?? []).length === 0 ? (
              <div className="rounded border border-dashed border-canvas-border px-3.5 py-3 text-[12px] text-canvas-muted">
                None saved yet. When a course website needs a password, the app asks you
                to sign in.
              </div>
            ) : (
              <div className="divide-y divide-canvas-border rounded-md border border-canvas-border">
                {siteCredsQ.data!.map((cred) => (
                  <div
                    key={cred.host}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[12.5px] font-medium text-canvas-text">
                        {cred.host}
                      </div>
                      <div className="text-[11.5px] text-canvas-muted">
                        Signed in as <span className="font-mono">{cred.username}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={deleteSiteCredMutation.isPending}
                      onClick={() => {
                        setCredError(null);
                        setRemoveCredHost(cred.host);
                      }}
                      className="linear-ghost-btn text-[var(--status-urgent-text,var(--status-urgent))]"
                    >
                      <Trash2 size={13} />
                      <span>Remove</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Sticky unsaved notification preferences bar */}
      {isDirty && (
        <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-canvas-border bg-[var(--bg-surface)] px-6 py-2.5">
          <span className="text-[12.5px] font-medium text-[var(--status-progress-text,var(--status-progress))]">
            You have unsaved notification preferences.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={handleDiscard}
              className="linear-ghost-btn bordered"
            >
              <RotateCcw size={13} />
              <span>Discard changes</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!formValid || saveMutation.isPending}
              className="linear-primary-btn"
            >
              <Save size={13} />
              <span>{saveMutation.isPending ? "Saving…" : "Save preferences"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Confirm remove saved website credential */}
      <ConfirmDialog
        open={removeCredHost !== null}
        onCancel={() => {
          setRemoveCredHost(null);
          setCredError(null);
        }}
        onConfirm={() => {
          if (removeCredHost) deleteSiteCredMutation.mutate(removeCredHost);
        }}
        title="Remove saved website credential?"
        description={
          removeCredHost
            ? `Remove the stored login for ${removeCredHost}? You will be prompted to sign in again when accessing this website.`
            : ""
        }
        confirmLabel="Remove"
        cancelLabel="Cancel"
        destructive
        pending={deleteSiteCredMutation.isPending}
        error={credError}
      />

      {/* Confirm account sign-out or switching with unsaved settings */}
      <ConfirmDialog
        open={pendingAccountAction !== null}
        onCancel={() => setPendingAccountAction(null)}
        onConfirm={async () => {
          const action = pendingAccountAction;
          setPendingAccountAction(null);
          if (isDirty) handleDiscard();
          if (action?.type === "switch") await executeSwitch(action.id);
          else if (action?.type === "signout") await executeSignOut(action.id);
        }}
        title={
          pendingAccountAction?.type === "signout"
            ? `Sign out of ${
                pendingAccount
                  ? formatPrivateUserName(privacy, pendingAccount.user_name)
                  : "this account"
              }?`
            : "Discard unsaved preference changes?"
        }
        description={
          pendingAccountAction?.type === "signout"
            ? `Signing out removes this session and clears any unsent assignment or inbox drafts stored locally for this account.${
                isDirty ? " Unsaved notification preferences will also be discarded." : ""
              }`
            : "You have unsaved notification preference changes. Continuing will discard them."
        }
        confirmLabel={
          pendingAccountAction?.type === "signout"
            ? "Sign out"
            : "Discard and continue"
        }
        cancelLabel="Cancel"
        destructive
      />
    </div>
  );
};
