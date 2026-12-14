import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Bell,
  Bot,
  CheckCheck,
  Download,
  FileText,
  Gift,
  Send,
  TrendingDown,
  TrendingUp,
  Trophy,
} from "lucide-react";
import { apiFetch, formatDateWib, stripHtmlTags } from "../../lib/api";
import { isCurrentUserRecord } from "../../lib/identity";
import { Modal } from "../Modal";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import type { KlaimBuktiMedia, OverviewResponse, SessionUser, TabId } from "../../types";

interface OverviewViewProps {
  user: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
  onNavigateTab: (tab: TabId) => void;
}

export function OverviewView({ user, onToast, refreshTick, onNavigateTab }: OverviewViewProps) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedMatkul, setSelectedMatkul] = useState<string>("");
  const [selectedSantriInspect, setSelectedSantriInspect] = useState<string>("");
  const [poinSearch, setPoinSearch] = useState("");
  const [showAllPoin, setShowAllPoin] = useState(false);
  const [showAllScores, setShowAllScores] = useState(false);
  const [logFilter, setLogFilter] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [checkingNotif, setCheckingNotif] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<KlaimBuktiMedia | null>(null);
  const [readNotifIds, setReadNotifIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`petik_klaim_read_${user.username}`);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  function markAllKlaimRead() {
    const ids = (data?.recentKlaimNotifs || []).map((k) => k.id);
    const merged = [...new Set([...readNotifIds, ...ids])].slice(-100);
    setReadNotifIds(merged);
    try {
      localStorage.setItem(`petik_klaim_read_${user.username}`, JSON.stringify(merged));
    } catch {
      // ignore storage quota errors
    }
  }

  async function loadOverview(matkulOverride?: string, santriOverride?: string) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      const mk = matkulOverride !== undefined ? matkulOverride : selectedMatkul;
      const sn = santriOverride !== undefined ? santriOverride : selectedSantriInspect;
      if (mk) params.set("matkul", mk);
      if (sn && !user.isSantri) params.set("santri", sn);

      const qs = params.toString();
      const res = await apiFetch<OverviewResponse>(`/api/overview${qs ? `?${qs}` : ""}`);
      setData(res);
      setLogs(res.logs);
      if (!selectedMatkul && res.scoreBoard?.selectedMatkul) {
        setSelectedMatkul(res.scoreBoard.selectedMatkul);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat ringkasan", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  async function handleMatkulChange(nextMatkul: string) {
    setSelectedMatkul(nextMatkul);
    await loadOverview(nextMatkul, selectedSantriInspect);
  }

  async function handleSantriInspectChange(nextSantri: string) {
    setSelectedSantriInspect(nextSantri);
    await loadOverview(selectedMatkul, nextSantri);
  }

  async function handleFilterLogs(type: string) {
    setLogFilter(type);
    try {
      const res = await apiFetch<{ ok: boolean; lines: string[] }>(
        `/api/logs?type=${encodeURIComponent(type)}&limit=80`,
      );
      setLogs(res.lines);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat log", "err");
    }
  }

  async function handleCekNotif() {
    setCheckingNotif(true);
    try {
      const res = await apiFetch<{ ok: boolean; changes: number; notified: number }>(
        "/api/nilai/cek-notif",
        { method: "POST" },
      );
      onToast(
        res.changes === 0
          ? "Tidak ada perubahan nilai dibanding snapshot terakhir."
          : `Terkirim ${res.notified} notifikasi dari ${res.changes} perubahan nilai.`,
      );
      loadOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memeriksa nilai", "err");
    } finally {
      setCheckingNotif(false);
    }
  }

  async function handleOutboxButtonClick(callbackData: string) {
    if (callbackData.startsWith("uname_dismiss:")) {
      const uid = Number(callbackData.split(":")[1]);
      if (!uid) return;
      try {
        await apiFetch(`/api/users/${uid}/dismiss-username-notif`, {
          method: "POST",
          body: JSON.stringify({ by: "simulasi_tombol_telegram" }),
        });
        onToast("Notifikasi pengingat harian dihentikan (simulasi klik tombol 'Hilangkan Notif').");
        loadOverview();
      } catch (err) {
        onToast(err instanceof Error ? err.message : "Gagal memproses tombol", "err");
      }
      return;
    }
    if (callbackData.startsWith("uname_check:")) {
      onToast("User diminta menambahkan @username di Pengaturan Telegram terlebih dahulu.");
    }
  }

  const filteredLeaderboard = useMemo(() => {
    const list = data?.poinLeaderboard || [];
    const q = poinSearch.trim().toLowerCase();
    const matched = q
      ? list.filter(
          (item) =>
            item.nama.toLowerCase().includes(q) ||
            (item.username || "").toLowerCase().includes(q) ||
            (item.backup_id || "").toLowerCase().includes(q) ||
            (item.no_induk || "").toLowerCase().includes(q),
        )
      : list;
    return showAllPoin ? matched : matched.slice(0, 10);
  }, [data?.poinLeaderboard, poinSearch, showAllPoin]);

  const displayedTopScores = useMemo(() => {
    const list = data?.scoreBoard?.topStudents || [];
    return showAllScores ? list : list.slice(0, 10);
  }, [data?.scoreBoard?.topStudents, showAllScores]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
      </div>
    );
  }

  if (!data) return null;

  const pStats = data.personalStats;
  const totalWeakItems = pStats
    ? pStats.matkuls.reduce((acc, m) => acc + m.weaknesses.length, 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* 1. Top KPI Row (Role-aware) */}
      {user.isSantri && pStats ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Rata-Rata Nilai Saya</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
                {pStats.overallRataRata ?? "-"}
              </span>
              {pStats.overallHuruf && (
                <span className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                  ({pStats.overallHuruf})
                </span>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {pStats.matkuls.length} mata kuliah diikuti · Kelas {pStats.santri.kelas || "-"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Total Poin &amp; Peringkat</span>
              <button
                type="button"
                onClick={() => onNavigateTab("klaim")}
                className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400 whitespace-nowrap shrink-0"
              >
                <span>Klaim Hadiah</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {pStats.santri.totalPoin}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {pStats.santri.poinRank
                ? `Peringkat #${pStats.santri.poinRank} dari ${pStats.santri.totalPoinParticipants} santri`
                : "Belum masuk papan poin"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Nilai Terkuat Saya</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-emerald-700 tabular-nums dark:text-emerald-400">
              {pStats.bestMatkul?.rataRata ?? "-"}
            </div>
            <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {pStats.bestMatkul ? pStats.bestMatkul.matkul : "Belum ada nilai"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Materi Perlu Perbaikan</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-amber-700 tabular-nums dark:text-amber-400">
              {totalWeakItems}
            </div>
            <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {pStats.weakestMatkul ? `Fokus: ${pStats.weakestMatkul.matkul}` : "Semua nilai aman"}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Pengguna &amp; Grup Bot</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {data.users.total}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {data.users.username} ber-username · {data.users.tanpaUsername} cadangan · {data.groups} grup
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Antrean Persetujuan</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {data.pendingKlaim + data.ajarTerbuka}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {data.pendingKlaim} klaim hadiah · {data.ajarTerbuka} mengajar teman
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Sesi Kelas Berjalan</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {data.kelompokAktif + data.assesmenAktif}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {data.kelompokAktif} kelompok · {data.assesmenAktif} assesmen aktif
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab("ai-agent")}
            className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-emerald-500/60 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-600/60"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Error Log &amp; AI Agent</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
              {data.errorSummary?.openCount ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {data.errorSummary?.openCount
                ? `${data.errorSummary.openCount} error terbuka · ${data.errorSummary.pendingApprovalsCount} izin AI menunggu`
                : `Sistem normal · ${data.errorSummary?.pendingApprovalsCount ?? 0} izin AI menunggu`}
            </div>
          </button>
        </div>
      )}

      {/* 1B. Notifikasi Klaim Hadiah Terbaru (Terlihat oleh semua user: Santri, Dosen, Super Admin) */}
      {data.recentKlaimNotifs && data.recentKlaimNotifs.length > 0 && (() => {
        const unreadCount = data.recentKlaimNotifs.filter((k) => !readNotifIds.includes(k.id)).length;
        return (
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Gift className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pemberitahuan Klaim Hadiah Disetujui
                    {unreadCount > 0 && (
                      <span className="ml-2 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        ({unreadCount} baru)
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Informasi terbuka untuk seluruh santri &amp; pengajar beserta bukti penyerahan hadiah jika dilampirkan
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllKlaimRead}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>Tandai Dibaca</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigateTab("klaim")}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400 whitespace-nowrap shrink-0"
                >
                  <span>{user.isSantri ? "Katalog & Klaim" : "Kelola Klaim"}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.recentKlaimNotifs.slice(0, 6).map((k) => {
                const isUnread = !readNotifIds.includes(k.id);
                const isSelfClaim = isCurrentUserRecord(user, k);
                return (
                  <div
                    key={k.id}
                    className={`px-5 py-3.5 text-xs ${
                      isSelfClaim
                        ? SELF_ROW_CLASS
                        : isUnread
                          ? "bg-emerald-50/40 dark:bg-emerald-950/15"
                          : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-slate-800 dark:text-slate-200">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {k.nama}
                        </span>
                        {isSelfClaim && <SelfMark />} telah berhasil mengklaim hadiah{" "}
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {k.hadiah_nama}
                        </span>{" "}
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          (-{k.poin} poin)
                        </span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {formatDateWib(k.diproseAt || k.at)}
                        {k.diproseOleh ? ` · oleh @${k.diproseOleh}` : ""}
                      </span>
                    </div>

                    {k.skenario && (
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Metode:{" "}
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {[k.skenario.skenario_nama, k.skenario.opsi_lanjutan, k.skenario.detail_input]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    )}

                    {k.bukti?.teks && (
                      <p className="mt-1.5 whitespace-pre-line text-slate-600 dark:text-slate-300">
                        {k.bukti.teks}
                      </p>
                    )}

                    {k.bukti?.media && k.bukti.media.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-3">
                        {k.bukti.media.map((m) => (
                          <div
                            key={m.id}
                            className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                          >
                            {m.kind === "image" ? (
                              <button
                                type="button"
                                onClick={() => setPreviewMedia(m)}
                                className="block text-left"
                              >
                                <img
                                  src={m.url}
                                  alt={m.originalName}
                                  className="h-24 w-36 object-cover"
                                />
                                <div className="max-w-36 truncate px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {m.originalName}
                                </div>
                              </button>
                            ) : m.kind === "video" ? (
                              <div className="w-52">
                                <video controls className="h-28 w-full bg-black">
                                  <source src={m.url} type={m.mimeType} />
                                </video>
                                <div className="truncate px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300">
                                  {m.originalName}
                                </div>
                              </div>
                            ) : (
                              <a
                                href={m.url}
                                download={m.originalName}
                                className="flex items-center gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                <FileText className="h-4 w-4 shrink-0 text-emerald-600" />
                                <span className="max-w-48 truncate font-medium">{m.originalName}</span>
                                <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* 2. Role-Aware Leaderboards: Poin Leaderboard + Highest Scores */}
      <div className={user.isSantri ? "grid grid-cols-1 gap-6" : "grid grid-cols-1 gap-6 lg:grid-cols-2"}>
        {/* 2A. Leaderboard Poin Keaktifan (Visible for Admin, Dosen, and Santri/User) */}
        <section className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Trophy className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Leaderboard Poin Santri
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Peringkat poin keaktifan · {data.poinLeaderboard.length} peserta tercatat
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="search"
                value={poinSearch}
                onChange={(e) => setPoinSearch(e.target.value)}
                placeholder="Cari santri..."
                className="w-36 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={() => setShowAllPoin((v) => !v)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {showAllPoin ? "Top 10" : "Semua"}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="w-12 px-5 py-2.5 font-medium">#</th>
                  <th className="px-3 py-2.5 font-medium">Santri</th>
                  <th className="px-3 py-2.5 text-right font-medium">Aktivitas</th>
                  <th className="px-5 py-2.5 text-right font-medium">Total Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredLeaderboard.length ? (
                  filteredLeaderboard.map((row) => (
                    <tr
                      key={row.key}
                      className={
                        row.isSelf
                          ? "bg-emerald-50/70 dark:bg-emerald-950/30"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      }
                    >
                      <td className="px-5 py-2.5 font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                        {row.rank}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.nama}
                          {row.isSelf && (
                            <span className="ml-1.5 font-mono text-emerald-700 dark:text-emerald-400">
                              (Anda)
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {row.username
                            ? `@${row.username}`
                            : `${row.backup_id || row.key} (cadangan)`}
                          {row.no_induk ? ` · ${row.no_induk}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {row.riwayatCount}x
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {row.total_poin}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      Tidak ada santri yang cocok dengan pencarian.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 2B. Nilai Tertinggi (Admin: Keseluruhan default, Dosen: Matkul ampu default & bisa ganti; disembunyikan untuk Santri) */}
        {!user.isSantri && (
          <section className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Award className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Nilai Tertinggi{" "}
                  {data.scoreBoard.selectedMatkul === "__all__"
                    ? "Keseluruhan"
                    : data.scoreBoard.selectedMatkul}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {user.isDosen
                    ? "Default matkul yang Anda ajar · dapat diganti ke matkul lain"
                    : user.isSuperAdmin
                      ? "Tampilan Admin default keseluruhan · pilih matkul untuk rincian"
                      : "Peringkat rata-rata nilai akademik santri"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={data.scoreBoard.selectedMatkul}
                onChange={(e) => handleMatkulChange(e.target.value)}
                aria-label="Pilih cakupan mata kuliah"
                className="max-w-[220px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="__all__">Semua Matkul (Keseluruhan)</option>
                {data.scoreBoard.availableMatkuls.map((mk) => (
                  <option key={mk} value={mk}>
                    {mk}
                    {data.scoreBoard.taughtMatkuls.includes(mk) ? " (Ampu)" : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowAllScores((v) => !v)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {showAllScores ? "Top 10" : "Semua"}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="w-12 px-5 py-2.5 font-medium">#</th>
                  <th className="px-3 py-2.5 font-medium">Santri</th>
                  <th className="px-3 py-2.5 font-medium">Cakupan</th>
                  <th className="px-5 py-2.5 text-right font-medium">Rata-Rata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {displayedTopScores.length ? (
                  displayedTopScores.map((row) => (
                    <tr
                      key={`${row.no_induk}_${row.rank}`}
                      className={
                        row.isSelf
                          ? "bg-emerald-50/70 dark:bg-emerald-950/30"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      }
                    >
                      <td className="px-5 py-2.5 font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                        {row.rank}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.nama}
                          {row.isSelf && (
                            <span className="ml-1.5 font-mono text-emerald-700 dark:text-emerald-400">
                              (Anda)
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {row.handle} · {row.kelas}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                        <div className="truncate max-w-[160px]">{row.matkulLabel}</div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-400">
                          {row.nilaiTerisi} pertemuan terisi
                        </div>
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {row.rataRata}
                        </span>
                        {row.huruf && (
                          <span className="ml-1.5 text-emerald-700 dark:text-emerald-400">
                            {row.huruf}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      Belum ada nilai yang terhitung pada mata kuliah ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {data.scoreBoard.matkulChampions.length > 0 && (
            <div className="border-t border-slate-200 px-5 py-3 text-xs dark:border-slate-800">
              <div className="mb-1.5 font-medium text-slate-500 dark:text-slate-400">
                Peringkat #1 per Mata Kuliah
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {data.scoreBoard.matkulChampions.map((ch) => {
                  const isSelfChamp = isCurrentUserRecord(user, { nama: ch.topSantriNama });
                  return (
                    <button
                      key={ch.matkul}
                      type="button"
                      onClick={() => handleMatkulChange(ch.matkul)}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                        isSelfChamp ? SELF_ROW_CLASS : "hover:bg-slate-100 dark:hover:bg-slate-800/70"
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {ch.matkul}
                        </div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {ch.topSantriNama}
                          {isSelfChamp && <SelfMark />} · Avg kelas {ch.classAverage ?? "-"}
                        </div>
                      </div>
                      <div className="shrink-0 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {ch.topRataRata ?? "-"} {ch.topHuruf || ""}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          </section>
        )}
      </div>

      {/* 3. Santri Strength & Weakness Score Analytics ("Bagusnya di mana & Jeleknya di mana") */}
      {(user.isSantri || data.santriDirectory.length > 0) && (
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Statistik Kekuatan &amp; Area Perbaikan Nilai{" "}
                {pStats ? `— ${pStats.santri.nama}` : ""}
                {pStats && isCurrentUserRecord(user, pStats.santri) && <SelfMark />}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {user.isSantri
                  ? "Ringkasan materi yang sudah dikuasai dan pertemuan/ujian yang perlu ditingkatkan"
                  : "Pilih santri untuk melihat statistik nilai bagus dan bagian yang masih lemah"}
              </p>
            </div>

            {!user.isSantri && (
              <select
                value={selectedSantriInspect}
                onChange={(e) => handleSantriInspectChange(e.target.value)}
                aria-label="Pilih santri untuk dilihat statistik nilainya"
                className="max-w-xs rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              >
                <option value="">-- Pilih Santri untuk Tinjau Statistik --</option>
                {data.santriDirectory.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.nama} ({s.no_induk}){isCurrentUserRecord(user, s) ? " (Anda)" : ""}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!pStats ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Pilih nama santri di kanan atas untuk meninjau materi yang nilainya bagus, nilai rendah/kosong, serta perbandingan terhadap rata-rata kelas.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {/* Two-column Strengths vs Weaknesses Summary */}
              <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
                <div className="p-5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <TrendingUp className="h-4 w-4" />
                    <span>Bagusnya di Mana (Keunggulan)</span>
                  </div>
                  {pStats.strengthSummary.length ? (
                    <ul className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      {pStats.strengthSummary.map((line, idx) => (
                        <li key={idx} className="leading-relaxed">
                          • {line}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500">
                      Belum ada pertemuan dengan nilai &ge; 75 yang tercatat.
                    </p>
                  )}
                </div>

                <div className="p-5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-400">
                    <TrendingDown className="h-4 w-4" />
                    <span>Perlu Ditingkatkan (Jeleknya / Kosong)</span>
                  </div>
                  {pStats.weaknessSummary.length ? (
                    <ul className="mt-3 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      {pStats.weaknessSummary.map((line, idx) => (
                        <li key={idx} className="leading-relaxed">
                          • {line}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-xs text-emerald-700 dark:text-emerald-400">
                      Tidak ada nilai rendah atau tugas kosong yang terdeteksi. Pertahankan!
                    </p>
                  )}
                </div>
              </div>

              {/* Per-Matkul Breakdown & Pertemuan Bars */}
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {pStats.matkuls.map((m) => (
                  <div key={m.matkul} className="p-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {m.matkul}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Dosen: {m.dosen} · Kelas {m.kelas} · Peringkat #{m.peringkat ?? "-"} dari{" "}
                          {m.totalPesertaKelas}
                        </p>
                      </div>
                      <div className="flex items-baseline gap-3 font-mono text-xs tabular-nums">
                        <span className="text-slate-500 dark:text-slate-400">
                          Rata kelas: {m.classAverage ?? "-"}
                        </span>
                        {m.gapVsClass !== null && (
                          <span
                            className={
                              m.gapVsClass >= 0
                                ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                : "font-semibold text-rose-700 dark:text-rose-400"
                            }
                          >
                            {m.gapVsClass >= 0 ? `+${m.gapVsClass}` : m.gapVsClass} vs kelas
                          </span>
                        )}
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {m.rataRata ?? "-"} {m.huruf ? `(${m.huruf})` : ""}
                        </span>
                      </div>
                    </div>

                    {/* Visual Score Bars per Pertemuan & Ujian */}
                    <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(54px,1fr))] gap-2">
                      {m.breakdown.map((b) => {
                        const pct = b.score !== null ? Math.max(4, Math.min(100, b.score)) : 0;
                        const barColor =
                          b.status === "bagus"
                            ? "bg-emerald-600 dark:bg-emerald-500"
                            : b.status === "cukup"
                              ? "bg-amber-500"
                              : b.status === "kurang"
                                ? "bg-rose-600"
                                : "bg-slate-200 dark:bg-slate-800";
                        return (
                          <div
                            key={b.key}
                            title={`${b.label}: ${b.score ?? "Kosong"}${
                              b.classAvg !== null ? ` (Rata kelas: ${b.classAvg})` : ""
                            }${b.komentar ? ` — ${b.komentar}` : ""}`}
                            className="flex flex-col items-center"
                          >
                            <div className="flex h-16 w-full items-end overflow-hidden rounded bg-slate-100 dark:bg-slate-950">
                              <div
                                className={`w-full transition-all ${barColor}`}
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <span className="mt-1 font-mono text-[10px] font-medium tabular-nums text-slate-600 dark:text-slate-400">
                              {b.label}
                            </span>
                            <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-900 dark:text-slate-200">
                              {b.score !== null ? b.score : "—"}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Specific Weak Items + Dosen Comments */}
                    {m.weaknesses.length > 0 && (
                      <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800/70">
                        <div className="mb-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
                          Detail bagian yang perlu diperbaiki pada {m.matkul}:
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {m.weaknesses.map((w, idx) => (
                            <div key={idx} className="text-xs text-slate-600 dark:text-slate-300">
                              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {w.label}:
                              </span>{" "}
                              {w.reason}
                              {w.komentar && (
                                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                  Catatan: {w.komentar}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. Admin / Dosen Operational Sections (hidden for Santri/User) */}
      {!user.isSantri && (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Progres Penilaian Mata Kuliah
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Rekap kelengkapan kolom nilai dan verifikasi akun santri
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCekNotif}
                  disabled={checkingNotif}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Bell className="h-3.5 w-3.5" />
                  <span>{checkingNotif ? "Memeriksa..." : "Cek & Kirim Notif Nilai"}</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="px-5 py-2.5 font-medium">Mata Kuliah</th>
                      <th className="px-4 py-2.5 font-medium">Dosen</th>
                      <th className="px-4 py-2.5 text-right font-medium">Santri</th>
                      <th className="px-5 py-2.5 text-right font-medium">Nilai Terisi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {data.matkulStats.map((m) => (
                      <tr key={m.matkul} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {m.matkul}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">
                          {m.dosen}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {m.sudahTautkan}/{m.totalSantri}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {m.nilaiTerisi}/{m.nilaiTotal}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Log Aktivitas Sistem
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Catatan aksi admin, AI Agent, dan pengiriman notifikasi
                  </p>
                </div>
                <select
                  value={logFilter}
                  onChange={(e) => handleFilterLogs(e.target.value)}
                  aria-label="Filter tipe log"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  <option value="">Semua Tipe</option>
                  <option value="AI_AGENT">AI Agent</option>
                  <option value="ERROR_RESOLVE">Resolusi Error</option>
                  <option value="USERNAME_REMINDER">Pengingat Username</option>
                  <option value="POIN_BERI">Pemberian Poin</option>
                  <option value="NILAI_UBAH">Perubahan Nilai</option>
                  <option value="BROADCAST">Broadcast</option>
                  <option value="AJAR_SETUJU">Mengajar Teman</option>
                  <option value="KLAIM_SETUJU">Persetujuan Klaim</option>
                  <option value="PRESENSI">Presensi</option>
                </select>
              </div>

              <div className="max-h-72 overflow-y-auto p-4">
                {logs.length ? (
                  <div className="space-y-1.5 font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    {logs.map((line, i) => (
                      <div
                        key={i}
                        className="border-b border-slate-100 pb-1.5 last:border-b-0 dark:border-slate-800/60"
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-8 text-center text-xs text-slate-500">Belum ada catatan aktivitas.</p>
                )}
              </div>
            </section>
          </div>

          {/* Banner link to AI Agent & Error Log if any open errors or pending approvals */}
          {data.errorSummary && (data.errorSummary.openCount > 0 || data.errorSummary.pendingApprovalsCount > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 dark:border-amber-800/70 dark:bg-amber-950/30">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div className="text-xs">
                  <div className="font-semibold text-amber-900 dark:text-amber-200">
                    Perhatian Sistem: {data.errorSummary.openCount} error terbuka ·{" "}
                    {data.errorSummary.pendingApprovalsCount} aksi sensitif AI menunggu persetujuan
                  </div>
                  <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                    Buka console AI Agent untuk melihat diagnosis Gemini dan menyetujui/menolak tindakan perbaikan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab("ai-agent")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 whitespace-nowrap shrink-0"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>Buka AI Agent &amp; Error Log</span>
              </button>
            </div>
          )}

          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Riwayat Pesan Keluar Telegram
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {data.liveTelegramConfigured
                    ? "Terhubung ke Telegram Bot API melalui BOT_TOKEN server."
                    : "Mode pratinjau lokal aktif. Tambahkan BOT_TOKEN di environment server untuk mengirim langsung ke Telegram."}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.outbox.length ? (
                data.outbox.slice(0, 8).map((msg) => (
                  <div
                    key={msg.id}
                    className="flex flex-col gap-2 px-5 py-3.5 text-xs sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                        <Send className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>{msg.targetLabel}</span>
                        <span aria-hidden="true" className="text-slate-400">
                          ·
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">{msg.type}</span>
                        <span aria-hidden="true" className="text-slate-400">
                          ·
                        </span>
                        <span
                          className={
                            msg.deliveredViaBotApi
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-slate-500 dark:text-slate-400"
                          }
                        >
                          {msg.deliveredViaBotApi ? "Terkirim via Bot API" : "Tercatat di Outbox"}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-line text-slate-600 dark:text-slate-300">
                        {stripHtmlTags(msg.text)}
                      </p>
                      {msg.buttons && msg.buttons.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {msg.buttons.map((btn) => (
                            <button
                              key={btn.callback_data}
                              type="button"
                              onClick={() => handleOutboxButtonClick(btn.callback_data)}
                              className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              {btn.text}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 font-mono text-slate-400 tabular-nums">
                      {formatDateWib(msg.at)}
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-5 py-8 text-center text-xs text-slate-500">
                  Belum ada pesan Telegram yang dikirim dari sesi ini.
                </div>
              )}
            </div>
          </section>
        </>
      )}
      <Modal
        open={Boolean(previewMedia)}
        title={previewMedia?.originalName || "Pratinjau Bukti Klaim"}
        onClose={() => setPreviewMedia(null)}
        maxWidthClass="max-w-3xl"
      >
        {previewMedia && (
          <div className="space-y-3">
            {previewMedia.kind === "image" && (
              <img
                src={previewMedia.url}
                alt={previewMedia.originalName}
                className="max-h-[70vh] w-full rounded-lg object-contain bg-slate-100 dark:bg-slate-950"
              />
            )}
            <div className="flex justify-end">
              <a
                href={previewMedia.url}
                download={previewMedia.originalName}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh File</span>
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
