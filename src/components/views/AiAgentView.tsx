import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import type { AiAgentStateResponse, ErrorLogEntry } from "../../types";

interface AiAgentViewProps {
  isSuperAdmin: boolean;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function AiAgentView({ isSuperAdmin, onToast, refreshTick }: AiAgentViewProps) {
  const [state, setState] = useState<AiAgentStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzingErrorId, setAnalyzingErrorId] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [errorStatusFilter, setErrorStatusFilter] = useState<"all" | "open" | "resolved">("open");
  const [errorSourceFilter, setErrorSourceFilter] = useState<string>("all");
  const [expandedStackId, setExpandedStackId] = useState<string | null>(null);
  const [showPatterns, setShowPatterns] = useState(false);

  async function loadState() {
    setLoading(true);
    try {
      const res = await apiFetch<AiAgentStateResponse>("/api/ai-agent/state");
      setState(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat AI Agent & Error Log", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  async function handleAnalyze(customPrompt?: string, errorId?: string) {
    const q = (customPrompt ?? prompt).trim();
    if (!q && !errorId) {
      onToast("Tulis perintah atau pilih error yang ingin dianalisis.", "err");
      return;
    }
    setAnalyzing(true);
    if (errorId) setAnalyzingErrorId(errorId);
    try {
      const res = await apiFetch<{ ok: boolean; approval?: { title: string } }>("/api/ai-agent/analyze", {
        method: "POST",
        body: JSON.stringify({ prompt: q, errorId }),
      });
      if (!customPrompt && !errorId) setPrompt("");
      onToast(
        res.approval
          ? `Analisis selesai. Aksi sensitif "${res.approval.title}" menunggu persetujuan Super Admin.`
          : "Analisis AI Agent Gemini selesai dan dicatat ke log.",
      );
      await loadState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "AI Agent gagal memproses", "err");
      await loadState();
    } finally {
      setAnalyzing(false);
      setAnalyzingErrorId(null);
    }
  }

  async function handleDecision(approvalId: string, decision: "approve" | "reject") {
    setDecidingId(approvalId);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(
        `/api/ai-agent/approvals/${approvalId}/decide`,
        {
          method: "POST",
          body: JSON.stringify({ decision }),
        },
      );
      onToast(res.message);
      await loadState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memproses keputusan", "err");
    } finally {
      setDecidingId(null);
    }
  }

  async function handleResolveError(errEntry: ErrorLogEntry) {
    try {
      const endpoint = errEntry.resolved
        ? `/api/errors/${errEntry.id}/reopen`
        : `/api/errors/${errEntry.id}/resolve`;
      await apiFetch(endpoint, { method: "POST" });
      onToast(errEntry.resolved ? "Error dibuka kembali." : "Error ditandai selesai.");
      await loadState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah status error", "err");
    }
  }

  async function handleClearResolved() {
    try {
      const res = await apiFetch<{ ok: boolean; removed: number }>("/api/errors/resolved", {
        method: "DELETE",
      });
      onToast(`Membersihkan ${res.removed} error yang sudah selesai.`);
      await loadState();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membersihkan log", "err");
    }
  }

  async function handleCopyMarkdownForOtherAi() {
    try {
      const res = await fetch("/api/ai-agent/export?format=md", { credentials: "include" });
      if (!res.ok) throw new Error("Gagal mengambil laporan handoff");
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      onToast("Laporan Error & Aktivitas AI (Markdown) disalin — siap ditempel ke AI lain.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyalin laporan", "err");
    }
  }

  async function handleDownloadJsonHandoff() {
    try {
      const res = await fetch("/api/ai-agent/export?format=json", { credentials: "include" });
      if (!res.ok) throw new Error("Gagal mengunduh JSON handoff");
      const blob = new Blob([await res.text()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AI_HANDOFF_REPORT_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onToast("File AI_HANDOFF_REPORT.json berhasil diunduh untuk AI lain.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengunduh file", "err");
    }
  }

  const filteredErrors = useMemo(() => {
    const list = state?.errors || [];
    return list.filter((e) => {
      if (errorStatusFilter === "open" && e.resolved) return false;
      if (errorStatusFilter === "resolved" && !e.resolved) return false;
      if (errorSourceFilter !== "all" && e.source !== errorSourceFilter) return false;
      return true;
    });
  }, [state?.errors, errorStatusFilter, errorSourceFilter]);

  const pendingApprovals = useMemo(
    () => (state?.approvals || []).filter((a) => a.status === "pending"),
    [state?.approvals],
  );

  if (loading && !state) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
        <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
      </div>
    );
  }

  if (!state) return null;

  return (
    <div className="space-y-6">
      {/* 1. Health & Cross-AI Handoff Toolbar */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Error Terbuka</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-rose-700 dark:text-rose-400">
            {state.health.openErrorsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {state.health.resolvedErrorsCount} selesai · tersimpan di error_logs.json
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Izin Aksi Sensitif</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {pendingApprovals.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {state.runs.length} total aktivitas AI Agent tercatat
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Integritas Data JSON</div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {state.health.brokenHurufCount + state.health.unlinkedSantriCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {state.health.brokenHurufCount} nilai perlu hitung · snapshot{" "}
            {state.health.snapshotDesync ? "belum sinkron" : "sinkron"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Handoff Lintas AI</div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCopyMarkdownForOtherAi}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Salin MD</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJsonHandoff}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Unduh JSON</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Pending Sensitive Approvals (Explicit Problem, Solution, Impact before execution) */}
      {pendingApprovals.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/70 dark:border-amber-800/80 dark:bg-amber-950/30">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 px-5 py-4 dark:border-amber-800/60">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                  Persetujuan Aksi Sensitif AI Agent ({pendingApprovals.length})
                </h2>
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  AI Agent tidak menjalankan perubahan file atau pengiriman pesan sebelum mendapat persetujuan Anda.
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-amber-200 dark:divide-amber-800/60">
            {pendingApprovals.map((apr) => (
              <div key={apr.id} className="space-y-3 px-5 py-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {apr.title}{" "}
                    <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                      · {apr.actionType} · Risiko {apr.riskLevel} · {formatDateWib(apr.createdAt)}
                    </span>
                  </div>

                  {isSuperAdmin ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={decidingId === apr.id}
                        onClick={() => handleDecision(apr.id, "approve")}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{decidingId === apr.id ? "Memproses..." : "Setujui & Jalankan"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={decidingId === apr.id}
                        onClick={() => handleDecision(apr.id, "reject")}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/60 whitespace-nowrap"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Tolak</span>
                      </button>
                    </div>
                  ) : (
                    <span className="text-amber-800 dark:text-amber-300">
                      Menunggu persetujuan Super Admin
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300">Masalah</div>
                    <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">{apr.problem}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300">Solusi Diajukan</div>
                    <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">{apr.solution}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300">Dampak Eksekusi</div>
                    <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">{apr.impact}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Gemini AI Agent Console & Audit Log */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Konsultasi &amp; Audit AI Agent Gemini
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {state.geminiConfigured
                    ? "Terhubung ke Gemini API (gemini-4-hydrogen) · mengacu pada AI_AGENT_PATTERNS.md"
                    : "GEMINI_API_KEY belum terdeteksi di server Secrets"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowPatterns((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>{showPatterns ? "Tutup Pola Web" : "Lihat AI_AGENT_PATTERNS.md"}</span>
            </button>
          </div>

          <div className="space-y-4 p-5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={analyzing}
                onClick={() =>
                  handleAnalyze(
                    "Lakukan audit kesehatan sistem, periksa error terbuka, sinkronisasi nilai_snapshot.json, dan identitas cadangan.",
                  )
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Audit Kesehatan Sistem
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() =>
                  handleAnalyze(
                    "Periksa semua error terbuka di error_logs.json dan berikan akar masalah serta solusi perbaikannya.",
                  )
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Analisis Error Terbuka
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() =>
                  handleAnalyze(
                    "Periksa apakah ada data nilai santri yang perlu dihitung ulang atau disinkronkan antara nilai.json dan nilai_snapshot.json.",
                  )
                }
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Cek Sinkronisasi Nilai
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAnalyze();
              }}
              className="space-y-3"
            >
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Tanyakan penyebab error tertentu, minta diagnosis konsistensi file .json bot, atau minta rencana perbaikan..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Aksi sensitif akan selalu meminta konfirmasi sebelum mengubah data.
                </span>
                <button
                  type="submit"
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{analyzing ? "Menganalisis..." : "Jalankan AI Agent"}</span>
                </button>
              </div>
            </form>

            {showPatterns && (
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <span>Panduan Pola Website (AI_AGENT_PATTERNS.md)</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(state.patternsGuide);
                      onToast("AI_AGENT_PATTERNS.md disalin ke clipboard.");
                    }}
                    className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Salin</span>
                  </button>
                </div>
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                  {state.patternsGuide || "File AI_AGENT_PATTERNS.md belum ditemukan."}
                </pre>
              </div>
            )}
          </div>
        </section>

        {/* AI Agent Activity Log (Records every step & solution) */}
        <section className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Riwayat Aktivitas &amp; Solusi AI Agent
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Mencatat setiap langkah inspeksi, diagnosis, dan keputusan persetujuan
              </p>
            </div>
            <button
              type="button"
              onClick={loadState}
              className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
              title="Muat ulang"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="max-h-[430px] divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
            {state.runs.length ? (
              state.runs.map((run) => (
                <div key={run.id} className="space-y-2 px-5 py-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      @{run.actor} · {run.mode}
                      <span
                        className={`ml-2 font-mono ${
                          run.status === "error"
                            ? "text-rose-600 dark:text-rose-400"
                            : run.status === "awaiting_approval"
                              ? "text-amber-700 dark:text-amber-400"
                              : "text-emerald-700 dark:text-emerald-400"
                        }`}
                      >
                        [{run.status}]
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {formatDateWib(run.timestamp)}
                    </span>
                  </div>

                  <p className="text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Prompt:</span>{" "}
                    {run.prompt}
                  </p>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Langkah AI:</span>{" "}
                    {run.actionsTaken.join(" → ")}
                  </div>

                  <div className="whitespace-pre-line text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Diagnosis:</span>{" "}
                    {run.diagnosis}
                  </div>

                  <div className="whitespace-pre-line text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">Solusi:</span>{" "}
                    {run.proposedSolution}
                  </div>

                  {run.errorDetail && (
                    <div className="font-mono text-[11px] text-rose-700 dark:text-rose-400">
                      Detail error: {run.errorDetail}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                Belum ada aktivitas AI Agent. Jalankan audit atau analisis error di sebelah kiri.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 4. System Error Logs (Server, Client, Telegram API, Storage, AI Agent) */}
      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <AlertOctagon className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Log Error Sistem &amp; Diagnosis
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Menangkap error backend, browser UI, file JSON, dan Telegram API secara otomatis
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 dark:bg-slate-950">
              {(["open", "all", "resolved"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setErrorStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    errorStatusFilter === st
                      ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
                  }`}
                >
                  {st === "open" ? "Terbuka" : st === "resolved" ? "Selesai" : "Semua"}
                </button>
              ))}
            </div>

            <select
              value={errorSourceFilter}
              onChange={(e) => setErrorSourceFilter(e.target.value)}
              aria-label="Filter sumber error"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
            >
              <option value="all">Semua Sumber</option>
              <option value="server">Server / API</option>
              <option value="client">Frontend UI</option>
              <option value="telegram">Telegram API</option>
              <option value="storage">File JSON</option>
              <option value="ai_agent">AI Agent</option>
            </select>

            {isSuperAdmin && state.health.resolvedErrorsCount > 0 && (
              <button
                type="button"
                onClick={handleClearResolved}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Bersihkan Selesai</span>
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {filteredErrors.length ? (
            filteredErrors.map((err) => (
              <div key={err.id} className="space-y-2.5 px-5 py-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span
                        className={
                          err.resolved
                            ? "font-semibold text-emerald-700 dark:text-emerald-400"
                            : err.severity === "critical"
                              ? "font-semibold text-rose-700 dark:text-rose-400"
                              : "font-semibold text-amber-700 dark:text-amber-400"
                        }
                      >
                        {err.resolved ? "SELESAI" : err.severity.toUpperCase()}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">{err.source}</span>
                      {err.code && (
                        <>
                          <span aria-hidden="true" className="text-slate-400">
                            ·
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{err.code}</span>
                        </>
                      )}
                      {err.route && (
                        <>
                          <span aria-hidden="true" className="text-slate-400">
                            ·
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {err.method || "GET"} {err.route}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="tabular-nums text-slate-400">
                        {err.occurrences}x · {formatDateWib(err.lastSeenAt)}
                      </span>
                    </div>

                    <div className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                      {err.message}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={analyzing && analyzingErrorId === err.id}
                      onClick={() =>
                        handleAnalyze(
                          `Analisis error ${err.id} (${err.source}) dan berikan akar masalah serta solusinya.`,
                          err.id,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950 whitespace-nowrap"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      <span>
                        {analyzing && analyzingErrorId === err.id ? "Menganalisis..." : "Analisis AI"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleResolveError(err)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{err.resolved ? "Buka Lagi" : "Selesai"}</span>
                    </button>
                  </div>
                </div>

                {err.stack && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpandedStackId(expandedStackId === err.id ? null : err.id)}
                      className="font-mono text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      {expandedStackId === err.id ? "Sembunyikan stack trace" : "Lihat stack trace"}
                    </button>
                    {expandedStackId === err.id && (
                      <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                        {err.stack}
                      </pre>
                    )}
                  </div>
                )}

                {err.aiDiagnosis && (
                  <div className="border-t border-slate-100 pt-2.5 text-xs dark:border-slate-800/80">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Solusi AI Agent ({err.aiDiagnosis.model}) · {formatDateWib(err.aiDiagnosis.analyzedAt)}
                    </div>
                    <p className="mt-1 text-slate-700 dark:text-slate-300">
                      <span className="font-medium">Diagnosis:</span> {err.aiDiagnosis.summary}
                    </p>
                    <p className="mt-0.5 text-slate-700 dark:text-slate-300">
                      <span className="font-medium">Akar Masalah:</span> {err.aiDiagnosis.rootCause}
                    </p>
                    <p className="mt-0.5 text-slate-700 dark:text-slate-300">
                      <span className="font-medium">Langkah Perbaikan:</span> {err.aiDiagnosis.suggestedFix}
                    </p>
                  </div>
                )}
              </div>
            ))
          ) : (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              Tidak ada log error untuk filter ini.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
