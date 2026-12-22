import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  KeyRound,
  Loader2,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
} from "lucide-react";
import { CanvasMark } from "@/components/layout/CanvasMark";
import { authApi, notifApi } from "@/lib/canvasApi";
import { useAppStore } from "@/store/useAppStore";
import type { MobilePlatform, MobileVerifyResponse } from "@/types/canvas";

function validateSchoolInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Enter your school's Canvas address (e.g. school.instructure.com).";
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return "Enter a valid school domain (e.g. canvas.ust.hk or school.instructure.com).";
    }
    if (/\s/.test(trimmed)) {
      return "Remove spaces from your school's Canvas address.";
    }
    return null;
  } catch {
    return "Enter a valid school domain (e.g. canvas.ust.hk or school.instructure.com).";
  }
}

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const isAddingSchool = searchParams.get("add") === "1";

  const activeAccount = useAppStore((s) => s.activeAccount);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const oauthStatus = useAppStore((s) => s.oauthStatus);
  const oauthError = useAppStore((s) => s.oauthError);
  const setOAuthStatus = useAppStore((s) => s.setOAuthStatus);
  const setOAuthError = useAppStore((s) => s.setOAuthError);

  const [domain, setDomain] = useState("");
  const [platform, setPlatform] = useState<MobilePlatform>("android");
  const [showTroubleshoot, setShowTroubleshoot] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<MobileVerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [manualLoading, setManualLoading] = useState(false);

  const [darkSystem, setDarkSystem] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  const isDark = theme === "dark" || (theme === "system" && darkSystem);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDarkSystem(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (activeAccount && !isAddingSchool) {
      navigate("/", { replace: true });
    }
  }, [activeAccount, isAddingSchool, navigate]);

  useEffect(() => {
    if (!oauthStatus) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const state = await authApi.getOAuthState();
        if (cancelled) return;
        if (state.status === "complete" && state.account) {
          setOAuthError(null);
          setOAuthStatus(null);
          const list = await authApi.listAccounts();
          setAccounts(list);
          setActiveAccount(state.account);
          queryClient.clear();
          navigate("/", { replace: true });
          notifApi.pollNow().catch(() => {});
        } else if (state.status === "error") {
          setOAuthStatus(null);
          setOAuthError(state.message || "Sign-in did not complete. Please try again.");
        } else if (state.status === "idle") {
          setOAuthStatus(null);
        } else if (state.message) {
          setOAuthStatus(state.message);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    oauthStatus,
    navigate,
    queryClient,
    setAccounts,
    setActiveAccount,
    setOAuthError,
    setOAuthStatus,
  ]);

  const handleVerify = async () => {
    setError(null);
    setOAuthError(null);
    setVerifyInfo(null);
    const validationError = validateSchoolInput(domain);
    if (validationError) {
      setError(validationError);
      return;
    }
    setVerifying(true);
    try {
      const res = await authApi.verifySchool(domain.trim(), platform);
      setVerifyInfo(res);
      if (!res.authorized) {
        setError(
          "This school address did not support the selected sign-in profile. Try switching profiles under Trouble signing in? or use an access token."
        );
      }
    } catch {
      setError("Could not reach that school address. Check the spelling and your connection.");
    } finally {
      setVerifying(false);
    }
  };

  const handleStartOAuth = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (launching || verifying || Boolean(oauthStatus)) return;
    setError(null);
    setOAuthError(null);
    const validationError = validateSchoolInput(domain);
    if (validationError) {
      setError(validationError);
      return;
    }
    setLaunching(true);
    try {
      const res = await authApi.startMobileOAuth(domain.trim(), platform);
      setVerifyInfo(res);
      setOAuthStatus("Waiting for sign-in in the school login window…");
    } catch (err) {
      setOAuthStatus(null);
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel/i.test(msg)) {
        setError("Sign-in was cancelled before finishing. You can try again whenever ready.");
      } else if (/timeout|timed out/i.test(msg)) {
        setError("Sign-in timed out. Check the school window and try again.");
      } else {
        setError(
          "Could not start school sign-in. Double-check the address or open Trouble signing in? for alternatives."
        );
      }
    } finally {
      setLaunching(false);
    }
  };

  const displayedError = error ?? oauthError;

  const handleManualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (manualLoading) return;
    setError(null);
    const validationError = validateSchoolInput(domain);
    if (validationError) {
      setError(validationError);
      return;
    }
    if (!manualToken.trim()) {
      setError("Paste your Canvas access token to continue.");
      return;
    }
    setManualLoading(true);
    try {
      const account = await authApi.loginManualToken(
        domain.trim(),
        manualToken.trim()
      );
      const accounts = await authApi.listAccounts();
      setAccounts(accounts);
      setActiveAccount(account);
      navigate("/");
    } catch {
      setError("Could not sign in with that access token. Check your school address and token.");
    } finally {
      setManualLoading(false);
    }
  };

  return (
    <div className="relative flex h-full flex-col overflow-y-auto bg-[var(--bg-main)] text-canvas-text">
      <div className="flex items-center justify-end gap-2 px-5 pt-4">
        {isAddingSchool && activeAccount && (
          <button
            type="button"
            className="linear-ghost-btn bordered"
            onClick={() => navigate("/settings")}
          >
            Back to settings
          </button>
        )}
        <button
          type="button"
          className="linear-icon-btn"
          onClick={() => setTheme(isDark ? "light" : "dark")}
          title={`Switch to ${isDark ? "light" : "dark"} theme`}
          aria-label={`Switch to ${isDark ? "light" : "dark"} theme`}
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>

      <main className="m-auto w-full max-w-[460px] px-6 py-8">
        <div className="space-y-5 rounded-2xl border border-canvas-border bg-canvas-surface p-7 wrap-anywhere">
          <div className="flex items-center gap-3">
            <CanvasMark size={30} />
            <div>
              <h1 className="text-[22px] font-bold tracking-[-0.02em] text-canvas-text">
                {isAddingSchool ? "Add a school" : "Sign in to Canvas"}
              </h1>
              <p className="mt-0.5 text-[13.5px] text-canvas-secondary">
                Enter your university’s Canvas address to see your courses and deadlines.
              </p>
            </div>
          </div>

          {/* Primary Sign-In Form */}
          <form onSubmit={handleStartOAuth} className="space-y-4">
            <div>
              <label
                htmlFor="school-url"
                className="mb-1.5 block text-[12px] font-medium text-canvas-secondary"
              >
                School Canvas address
              </label>
              <input
                id="school-url"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="url"
                value={domain}
                onChange={(e) => {
                  setDomain(e.target.value);
                  setVerifyInfo(null);
                  setError(null);
                }}
                placeholder="school.instructure.com or canvas.yourschool.edu"
                className="linear-input w-full py-2"
              />
            </div>

            {/* Verification Badge (never expose raw client_id / secrets) */}
            {verifyInfo?.authorized && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-md border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-3 text-[12px] text-[var(--status-success-text)]"
              >
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                <div>
                  <div className="font-medium">School verified</div>
                  {verifyInfo.base_url && (
                    <div className="mt-0.5 opacity-90">{verifyInfo.base_url}</div>
                  )}
                </div>
              </div>
            )}

            {/* OAuth Status Banner */}
            {oauthStatus && (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-md border border-canvas-primary/35 bg-[var(--bg-selected)] px-3 py-2.5 text-[12px] text-canvas-text"
              >
                <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent-text)]" />
                <span>{oauthStatus}</span>
              </div>
            )}

            {/* Error Banner */}
            {displayedError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--status-urgent-border,var(--status-urgent))] bg-[var(--status-urgent-bg,transparent)] px-3 py-2.5 text-[12px] text-[var(--status-urgent-text,var(--status-urgent))]"
              >
                {displayedError}
              </div>
            )}

            <button
              type="submit"
              disabled={launching || verifying || Boolean(oauthStatus)}
              className="linear-primary-btn h-10 w-full justify-center text-[13.5px]"
            >
              {launching ? (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>Opening school login window…</span>
                </>
              ) : (
                <>
                  <ShieldCheck size={15} />
                  <span>Continue with school account</span>
                </>
              )}
            </button>

            <p className="text-center text-[12px] text-canvas-muted">
              Your school’s sign-in opens in a separate window. Credentials stay on your device.
            </p>
          </form>

          {/* Trouble signing in? Disclosure */}
          <div className="border-t border-canvas-border pt-4">
            <button
              type="button"
              aria-expanded={showTroubleshoot}
              onClick={() => setShowTroubleshoot((v) => !v)}
              className="flex w-full items-center justify-between text-[12px] font-medium text-canvas-muted transition-colors hover:text-canvas-text"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle size={13} />
                Trouble signing in?
              </span>
              {showTroubleshoot ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {showTroubleshoot && (
              <div className="mt-3 space-y-3 rounded-md border border-canvas-border bg-[var(--bg-surface)] p-3 text-[12px]">
                <p className="text-canvas-secondary">
                  If your school rejects the default sign-in, try the alternate
                  compatibility profile. This only affects how Canvas verifies your
                  school — not your Windows device.
                </p>
                <div className="linear-seg grid w-full grid-cols-2" role="group" aria-label="Compatibility profile">
                  {(["android", "ios"] as MobilePlatform[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={platform === p}
                      onClick={() => {
                        setPlatform(p);
                        setVerifyInfo(null);
                      }}
                      className={`linear-seg-tab h-[30px] justify-center ${
                        platform === p ? "active" : ""
                      }`}
                    >
                      <Smartphone size={13} />
                      <span>
                        {p === "android"
                          ? "Standard compatibility"
                          : "Alternate compatibility"}
                      </span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleVerify}
                  disabled={verifying || launching}
                  className="linear-ghost-btn bordered h-8 w-full justify-center"
                >
                  {verifying ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Checking school address…</span>
                    </>
                  ) : (
                    <span>Check school compatibility</span>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Manual Token Fallback */}
          <div className="border-t border-canvas-border pt-4">
            <button
              type="button"
              aria-expanded={showManual}
              onClick={() => setShowManual(!showManual)}
              className="flex w-full items-center justify-between text-[12px] font-medium text-canvas-muted transition-colors hover:text-canvas-text"
            >
              <span className="flex items-center gap-1.5">
                <KeyRound size={13} />
                Use an access token
              </span>
              {showManual ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {showManual && (
              <form onSubmit={handleManualLogin} className="mt-3 space-y-2.5">
                <p className="text-[12px] leading-relaxed text-canvas-muted">
                  In Canvas web, go to{" "}
                  <strong className="font-medium text-canvas-secondary">
                    Account → Settings → Approved Integrations → + New Access Token
                  </strong>
                  .
                </p>
                <input
                  aria-label="Canvas access token"
                  type="password"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="Paste Canvas access token"
                  className="linear-input w-full py-2"
                />
                <button
                  type="submit"
                  disabled={manualLoading}
                  className="linear-ghost-btn bordered h-8 w-full justify-center"
                >
                  {manualLoading && <Loader2 size={13} className="animate-spin" />}
                  <span>{manualLoading ? "Connecting…" : "Connect with token"}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
