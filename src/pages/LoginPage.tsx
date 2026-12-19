import React, { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Loader2,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { authApi, notifApi } from "@/lib/canvasApi";
import { useAppStore } from "@/store/useAppStore";
import type { MobilePlatform, MobileVerifyResponse } from "@/types/canvas";

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const isAddingSchool = searchParams.get("add") === "1";

  const activeAccount = useAppStore((s) => s.activeAccount);
  const setActiveAccount = useAppStore((s) => s.setActiveAccount);
  const setAccounts = useAppStore((s) => s.setAccounts);
  const oauthStatus = useAppStore((s) => s.oauthStatus);
  const oauthError = useAppStore((s) => s.oauthError);
  const setOAuthStatus = useAppStore((s) => s.setOAuthStatus);
  const setOAuthError = useAppStore((s) => s.setOAuthError);

  const [domain, setDomain] = useState("");
  const [platform, setPlatform] = useState<MobilePlatform>("android");
  const [verifying, setVerifying] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<MobileVerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [manualLoading, setManualLoading] = useState(false);

  // Redirect to dashboard when an account becomes active (unless explicitly adding another school)
  useEffect(() => {
    if (activeAccount && !isAddingSchool) {
      navigate("/", { replace: true });
    }
  }, [activeAccount, isAddingSchool, navigate]);

  // Race-proof fallback: poll backend OAuth state while waiting/exchanging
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
          setOAuthError(state.message || "OAuth sign-in failed.");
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
  }, [oauthStatus, navigate, queryClient, setAccounts, setActiveAccount, setOAuthError, setOAuthStatus]);

  const handleVerify = async () => {
    setError(null);
    setOAuthError(null);
    setVerifyInfo(null);
    if (!domain.trim()) {
      setError("Enter your school's Canvas URL (e.g. canvas.ust.hk or school.instructure.com).");
      return;
    }
    setVerifying(true);
    try {
      const res = await authApi.verifySchool(domain.trim(), platform);
      setVerifyInfo(res);
      if (!res.authorized) {
        setError("This school domain was not authorized for Canvas mobile login.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setVerifying(false);
    }
  };

  const handleStartOAuth = async () => {
    setError(null);
    setOAuthError(null);
    if (!domain.trim()) {
      setError("Enter your school's Canvas URL first.");
      return;
    }
    setLaunching(true);
    try {
      const res = await authApi.startMobileOAuth(domain.trim(), platform);
      setVerifyInfo(res);
      setOAuthStatus("Waiting for sign-in in the school login window...");
    } catch (e) {
      setOAuthStatus(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLaunching(false);
    }
  };

  const displayedError = error ?? oauthError;

  const handleManualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!domain.trim() || !manualToken.trim()) {
      setError("Please enter both your school Canvas URL and access token.");
      return;
    }
    setManualLoading(true);
    try {
      const account = await authApi.loginManualToken(domain.trim(), manualToken.trim());
      const accounts = await authApi.listAccounts();
      setAccounts(accounts);
      setActiveAccount(account);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setManualLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas-bg p-6">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-canvas-border bg-canvas-surface shadow-xl">
        {/* Header */}
        <div className="bg-canvas-sidebar px-8 py-7 text-white">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-canvas-primary text-xl font-bold shadow-md">
            C
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Canvas Desktop</h1>
          <p className="mt-1 text-sm text-gray-300">
            Sign in to any school's Canvas LMS using the mobile app OAuth2 flow — even when manual API tokens are disabled.
          </p>
        </div>

        <div className="space-y-5 p-8">
          {/* School Domain */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-canvas-muted">
              School Canvas Base URL
            </label>
            <div className="flex gap-2">
              <input
                value={domain}
                onChange={(e) => {
                  setDomain(e.target.value);
                  setVerifyInfo(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && handleVerify()}
                placeholder="canvas.ust.hk or school.instructure.com"
                className="flex-1 rounded-lg border border-canvas-border bg-canvas-bg px-3.5 py-2.5 text-sm text-canvas-text outline-none transition focus:border-canvas-primary"
              />
              <button
                type="button"
                onClick={handleVerify}
                disabled={verifying}
                className="rounded-lg border border-canvas-border bg-canvas-surface-alt px-3.5 text-xs font-semibold text-canvas-text transition hover:bg-canvas-border/50 disabled:opacity-60"
              >
                {verifying ? <Loader2 size={15} className="animate-spin" /> : "Check"}
              </button>
            </div>
          </div>

          {/* Mobile Client Profile */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-canvas-muted">
              Mobile OAuth Client Profile
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(["android", "ios"] as MobilePlatform[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPlatform(p);
                    setVerifyInfo(null);
                  }}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    platform === p
                      ? "border-canvas-primary bg-canvas-primary/10 text-canvas-primary"
                      : "border-canvas-border bg-canvas-bg text-canvas-muted hover:text-canvas-text"
                  }`}
                >
                  <Smartphone size={14} />
                  <span>{p === "android" ? "Android (candroid)" : "iOS (iCanvas)"}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Verification Badge */}
          {verifyInfo?.authorized && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">School verified for Mobile OAuth2</div>
                <div className="mt-0.5 opacity-80">
                  {verifyInfo.base_url} • Client ID {verifyInfo.client_id}
                </div>
              </div>
            </div>
          )}

          {/* OAuth Status Banner */}
          {oauthStatus && (
            <div className="flex items-center gap-2.5 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200">
              <Loader2 size={15} className="shrink-0 animate-spin" />
              <span>{oauthStatus}</span>
            </div>
          )}

          {/* Error Banner */}
          {displayedError && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
              {displayedError}
            </div>
          )}

          {/* Primary OAuth CTA */}
          <button
            type="button"
            onClick={handleStartOAuth}
            disabled={launching || verifying}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-canvas-primary px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-canvas-primary-hover disabled:opacity-60"
          >
            {launching ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                <span>Opening school login window...</span>
              </>
            ) : (
              <>
                <ShieldCheck size={17} />
                <span>Sign in with School Account</span>
              </>
            )}
          </button>

          <p className="text-center text-[11px] text-canvas-muted">
            Opens your school's official SSO login window. Tokens are stored securely in Windows Credential Manager.
          </p>

          {/* Manual Token Fallback */}
          <div className="border-t border-canvas-border pt-4">
            <button
              type="button"
              onClick={() => setShowManual(!showManual)}
              className="flex w-full items-center justify-between text-xs font-medium text-canvas-muted hover:text-canvas-text"
            >
              <span className="flex items-center gap-1.5">
                <KeyRound size={13} />
                Use Manual Access Token instead
              </span>
              {showManual ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showManual && (
              <form onSubmit={handleManualLogin} className="mt-3 space-y-3">
                <input
                  type="password"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="Paste Canvas access token (e.g. 2694~...)"
                  className="w-full rounded-lg border border-canvas-border bg-canvas-bg px-3.5 py-2 text-sm outline-none focus:border-canvas-primary"
                />
                <button
                  type="submit"
                  disabled={manualLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-canvas-border bg-canvas-surface-alt px-4 py-2 text-xs font-semibold hover:bg-canvas-border/50 disabled:opacity-60"
                >
                  {manualLoading && <Loader2 size={14} className="animate-spin" />}
                  Connect with Token
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
