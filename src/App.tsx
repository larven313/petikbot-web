import { Component, type ErrorInfo, type ReactNode, useEffect, useRef, useState, useCallback } from "react";
import { Menu, RefreshCw, Eye, RotateCcw } from "lucide-react";
import { apiFetch } from "./lib/api";
import type { PreviewRoleOption, SessionUser, TabId } from "./types";
import { LoginScreen } from "./components/LoginScreen";
import { Sidebar } from "./components/Sidebar";
import { ToastContainer, type ToastItem } from "./components/Toast";
import { OverviewView } from "./components/views/OverviewView";
import { NilaiView } from "./components/views/NilaiView";
import { PoinView } from "./components/views/PoinView";
import { KlaimHadiahView } from "./components/views/KlaimHadiahView";
import { PresensiView } from "./components/views/PresensiView";
import { AjarView } from "./components/views/AjarView";
import { KelompokView } from "./components/views/KelompokView";
import { AssesmenView } from "./components/views/AssesmenView";
import { BroadcastView } from "./components/views/BroadcastView";
import { DirectoryView } from "./components/views/DirectoryView";
import { DeployGuideView } from "./components/views/DeployGuideView";
import { AiAgentView } from "./components/views/AiAgentView";

const TAB_TITLES: Record<TabId, string> = {
  overview: "Dashboard & Statistik",
  "ai-agent": "AI Agent & Error Log",
  nilai: "Nilai & Matkulku",
  poin: "Poin & Leaderboard",
  klaim: "Klaim & Hadiah",
  presensi: "Presensi Harian",
  ajar: "Mengajar Teman",
  kelompok: "Kelompok & Peer Review",
  assesmen: "Assesmen & Antrian",
  broadcast: "Broadcast Telegram",
  directory: "Santri, Admin & Jadwal",
  deploy: "Integrasi VPS & CI/CD",
};

const STAFF_ONLY_TABS = new Set<TabId>([
  "ai-agent",
  "presensi",
  "ajar",
  "broadcast",
  "directory",
  "deploy",
]);

function isIgnoredClientNoise(message: string, stack?: string): boolean {
  const combined = `${message}\n${stack || ""}`.toLowerCase();
  return (
    combined.includes("websocket closed without opened") ||
    combined.includes("failed to connect to websocket") ||
    combined.includes("resizeobserver loop") ||
    combined.includes("sesi berakhir")
  );
}

function reportClientErrorToServer(payload: {
  message: string;
  stack?: string;
  componentStack?: string;
  severity?: "error" | "critical";
}) {
  if (isIgnoredClientNoise(payload.message, payload.stack)) return;
  fetch("/api/errors/report-client", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...payload,
      route: typeof window !== "undefined" ? window.location.pathname : "/",
    }),
  }).catch(() => {});
}

class UiErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err.message || "Terjadi kesalahan tampilan" };
  }

  componentDidCatch(err: Error, info: ErrorInfo) {
    if (isIgnoredClientNoise(err.message || "", err.stack)) return;
    reportClientErrorToServer({
      message: err.message || "React render error",
      stack: err.stack,
      componentStack: info.componentStack || undefined,
      severity: "critical",
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950">
          <div className="max-w-md rounded-xl border border-rose-200 bg-white p-6 text-sm dark:border-rose-900 dark:bg-slate-900">
            <h2 className="font-semibold text-rose-700 dark:text-rose-400">
              Terjadi Kesalahan Tampilan
            </h2>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [previewOptions, setPreviewOptions] = useState<PreviewRoleOption[]>([]);
  const [switchingRole, setSwitchingRole] = useState(false);
  const [dark, setDark] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("petik_theme") === "dark";
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add("dark");
      localStorage.setItem("petik_theme", "dark");
    } else {
      root.classList.remove("dark");
      localStorage.setItem("petik_theme", "light");
    }
  }, [dark]);

  const isLoggedInRef = useRef(false);
  isLoggedInRef.current = Boolean(user);

  useEffect(() => {
    const onErr = (ev: ErrorEvent) => {
      const msg = ev.message || "";
      const stack = ev.error instanceof Error ? ev.error.stack : undefined;
      if (!msg || isIgnoredClientNoise(msg, stack)) return;
      if (!isLoggedInRef.current) return;
      reportClientErrorToServer({
        message: msg,
        stack,
      });
    };
    const onRej = (ev: PromiseRejectionEvent) => {
      const msg =
        ev.reason instanceof Error
          ? ev.reason.message
          : typeof ev.reason === "string"
            ? ev.reason
            : "";
      const stack = ev.reason instanceof Error ? ev.reason.stack : undefined;
      if (!msg) return;
      const lower = msg.toLowerCase();
      if (
        lower.includes("websocket closed without opened") ||
        lower.includes("failed to connect to websocket")
      ) {
        ev.preventDefault();
        return;
      }
      if (isIgnoredClientNoise(msg, stack) || !isLoggedInRef.current) return;
      reportClientErrorToServer({
        message: `Unhandled rejection: ${msg}`,
        stack,
      });
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, []);

  const addToast = useCallback((message: string, type: "ok" | "err" = "ok") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    apiFetch<{ ok: boolean; user: SessionUser }>("/api/auth/me")
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (!user?.canPreviewRoles) {
      setPreviewOptions([]);
      return;
    }
    apiFetch<{ ok: boolean; options: PreviewRoleOption[] }>("/api/auth/preview-options")
      .then((res) => setPreviewOptions(res.options || []))
      .catch(() => {});
  }, [user?.canPreviewRoles]);

  async function handleSwitchRole(mode: "superadmin" | "dosen" | "santri", targetKey?: string) {
    setSwitchingRole(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: SessionUser }>("/api/auth/preview-role", {
        method: "POST",
        body: JSON.stringify({ mode, targetKey }),
      });
      setUser(res.user);
      setRefreshTick((t) => t + 1);
      if (mode === "superadmin") {
        addToast("Kembali ke tampilan Super Admin.");
      } else {
        addToast(`Mode pratinjau aktif: ${res.user.levelLabel} (${res.user.displayName || res.user.username}).`);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Gagal mengganti mode pratinjau", "err");
    } finally {
      setSwitchingRole(false);
    }
  }

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    setPreviewOptions([]);
    setActiveTab("overview");
  }

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Memeriksa sesi pengguna...
      </div>
    );
  }

  if (!user) {
    return (
      <UiErrorBoundary>
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
        <LoginScreen
          onSuccess={(u) => {
            setUser(u);
            setActiveTab("overview");
            addToast(`Selamat datang, ${u.displayName || u.username} (${u.levelLabel})`);
          }}
          dark={dark}
          onToggleTheme={() => setDark((d) => !d)}
        />
      </UiErrorBoundary>
    );
  }

  let effectiveTab: TabId = activeTab;
  if (effectiveTab === "broadcast" && !user.isSuperAdmin) effectiveTab = "overview";
  if (user.isSantri && STAFF_ONLY_TABS.has(effectiveTab)) effectiveTab = "overview";

  return (
    <UiErrorBoundary>
      <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />

        <Sidebar
          user={user}
          activeTab={effectiveTab}
          onSelectTab={setActiveTab}
          onLogout={handleLogout}
          openMobile={sidebarOpen}
          onCloseMobile={() => setSidebarOpen(false)}
          dark={dark}
          onToggleTheme={() => setDark((d) => !d)}
          previewOptions={previewOptions}
          switchingRole={switchingRole}
          onSwitchRole={handleSwitchRole}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:px-6 dark:border-slate-800 dark:bg-slate-900/95">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Buka menu navigasi"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex items-center gap-2 truncate text-sm">
                <span className="hidden text-slate-400 sm:inline">PeTIK Bot</span>
                <span className="hidden text-slate-300 sm:inline dark:text-slate-700">/</span>
                <h1 className="truncate font-semibold text-slate-900 dark:text-slate-100">
                  {TAB_TITLES[effectiveTab]}
                </h1>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Muat Ulang</span>
            </button>
          </header>

          <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 lg:p-6">
            {(user.isPreviewMode || user.isTesterSandbox) && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/30 dark:text-amber-200">
                <div className="flex min-w-0 items-center gap-2">
                  <Eye className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span>
                    <strong className="font-semibold">Mode Pratinjau Baca-Saja</strong> · Menampilkan portal sebagai{" "}
                    <strong className="font-semibold">{user.levelLabel}</strong> ({user.displayName || user.username}
                    ). Data santri dan nilai asli aman dan tidak akan berubah.
                  </span>
                </div>
                {user.canPreviewRoles && (
                  <button
                    type="button"
                    disabled={switchingRole}
                    onClick={() => handleSwitchRole("superadmin")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Kembali ke Super Admin</span>
                  </button>
                )}
              </div>
            )}
            <div key={`${user.level}:${user.previewTargetKey || user.username}`}>
            {effectiveTab === "overview" && (
              <OverviewView
                user={user}
                onToast={addToast}
                refreshTick={refreshTick}
                onNavigateTab={setActiveTab}
              />
            )}
            {effectiveTab === "ai-agent" && !user.isSantri && (
              <AiAgentView
                isSuperAdmin={user.isSuperAdmin}
                onToast={addToast}
                refreshTick={refreshTick}
              />
            )}
            {effectiveTab === "nilai" && (
              <NilaiView
                currentUser={user}
                onToast={addToast}
                refreshTick={refreshTick}
                readOnly={user.isSantri}
              />
            )}
            {effectiveTab === "poin" && (
              <PoinView
                currentUser={user}
                onToast={addToast}
                refreshTick={refreshTick}
                readOnly={user.isSantri}
                onNavigateTab={setActiveTab}
              />
            )}
            {effectiveTab === "klaim" && (
              <KlaimHadiahView
                currentUser={user}
                isSuperAdmin={user.isSuperAdmin}
                readOnly={user.isSantri}
                onToast={addToast}
                refreshTick={refreshTick}
              />
            )}
            {effectiveTab === "presensi" && !user.isSantri && (
              <PresensiView currentUser={user} onToast={addToast} refreshTick={refreshTick} />
            )}
            {effectiveTab === "ajar" && !user.isSantri && (
              <AjarView currentUser={user} onToast={addToast} refreshTick={refreshTick} />
            )}
            {effectiveTab === "kelompok" && (
              <KelompokView currentUser={user} onToast={addToast} refreshTick={refreshTick} />
            )}
            {effectiveTab === "assesmen" && (
              <AssesmenView currentUser={user} onToast={addToast} refreshTick={refreshTick} />
            )}
            {effectiveTab === "broadcast" && user.isSuperAdmin && (
              <BroadcastView currentUser={user} onToast={addToast} refreshTick={refreshTick} />
            )}
            {effectiveTab === "directory" && !user.isSantri && (
              <DirectoryView
                currentUser={user}
                isSuperAdmin={user.isSuperAdmin}
                currentUsername={user.username}
                onToast={addToast}
                refreshTick={refreshTick}
              />
            )}
            {effectiveTab === "deploy" && !user.isSantri && <DeployGuideView onToast={addToast} />}
            </div>
          </main>
        </div>
      </div>
    </UiErrorBoundary>
  );
}
