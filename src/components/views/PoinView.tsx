import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Crosshair, Gift, Minus, Plus, Search, Trophy, X } from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername, scrollToMarkedElement } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { Modal } from "../Modal";
import { Top3RewardModal } from "../Top3RewardModal";
import type { PoinSantri, SantriOption, SessionUser, TabId } from "../../types";

interface PoinViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
  readOnly?: boolean;
  onNavigateTab?: (tab: TabId) => void;
}

const KNOWN_KELAS_ORDER = ["ppw", "ppm", "psj"];

export function PoinView({ currentUser, onToast, refreshTick, readOnly = false, onNavigateTab }: PoinViewProps) {
  const [leaderboard, setLeaderboard] = useState<PoinSantri[]>([]);
  const [daftarSantri, setDaftarSantri] = useState<SantriOption[]>([]);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
  const [filterKelas, setFilterKelas] = useState<string>("all");
  const [searchSantri, setSearchSantri] = useState<string>("");
  const [notifMode, setNotifMode] = useState("user_dan_grup");
  const [notifModes, setNotifModes] = useState<string[]>([]);
  const [jumlah, setJumlah] = useState("10");
  const [alasan, setAlasan] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [historySantri, setHistorySantri] = useState<PoinSantri | null>(null);
  const [top3ModalOpen, setTop3ModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        leaderboard: PoinSantri[];
        daftarSantri: SantriOption[];
        notifMode: string;
        notifModes: string[];
        logs: string[];
      }>("/api/poin");
      setLeaderboard(res.leaderboard);
      setDaftarSantri(res.daftarSantri);
      setNotifMode(res.notifMode);
      setNotifModes(res.notifModes);
      setLogs(res.logs);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data poin", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  const kelasOptions = useMemo(() => {
    const counts = new Map<string, number>();
    let hasTanpaKelas = false;
    let tanpaKelasCount = 0;

    for (const s of daftarSantri) {
      const k = (s.kelas || "").trim().toLowerCase();
      if (!k) {
        hasTanpaKelas = true;
        tanpaKelasCount++;
      } else {
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }

    const keys = [...counts.keys()].sort((a, b) => {
      const ia = KNOWN_KELAS_ORDER.indexOf(a);
      const ib = KNOWN_KELAS_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    const opts = keys.map((k) => ({
      value: k,
      label: `Kelas ${k.toUpperCase()} (${counts.get(k) || 0})`,
    }));

    if (hasTanpaKelas) {
      opts.push({ value: "none", label: `Tanpa Kelas (${tanpaKelasCount})` });
    }
    return opts;
  }, [daftarSantri]);

  const filteredSantri = useMemo(() => {
    const q = searchSantri.trim().toLowerCase().replace(/^@/, "");
    return daftarSantri.filter((s) => {
      const k = (s.kelas || "").trim().toLowerCase();
      if (filterKelas === "none") {
        if (k) return false;
      } else if (filterKelas !== "all") {
        if (k !== filterKelas) return false;
      }

      if (!q) return true;
      const haystack = [
        s.nama,
        s.username || "",
        s.backup_id || "",
        s.no_induk || "",
        s.key,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [daftarSantri, filterKelas, searchSantri]);

  function selectVisibleSantri() {
    const visibleKeys = filteredSantri.map((s) => s.key).filter(Boolean);
    setSelectedUsernames((prev) => [...new Set([...prev, ...visibleKeys])]);
  }

  function unselectVisibleSantri() {
    const visibleSet = new Set(filteredSantri.map((s) => s.key));
    setSelectedUsernames((prev) => prev.filter((k) => !visibleSet.has(k)));
  }

  function resetAllSelection() {
    setSelectedUsernames([]);
  }

  function toggleUsername(uname: string) {
    setSelectedUsernames((prev) =>
      prev.includes(uname) ? prev.filter((x) => x !== uname) : [...prev, uname],
    );
  }

  async function handleChangeNotifMode(mode: string) {
    setNotifMode(mode);
    try {
      await apiFetch("/api/poin/notif-mode", {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      onToast(`Mode notifikasi poin diset ke: ${mode}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah mode notif", "err");
    }
  }

  async function handleTambahPoin() {
    try {
      const res = await apiFetch<{ ok: boolean; sukses: number; eligibleNotifCount?: number }>(
        "/api/poin/beri",
        {
          method: "POST",
          body: JSON.stringify({
            usernames: selectedUsernames,
            jumlah,
            alasan,
            modeNotif: notifMode,
          }),
        },
      );
      const giftMsg =
        res.eligibleNotifCount && res.eligibleNotifCount > 0
          ? ` · ${res.eligibleNotifCount} santri dikabari poin cukup klaim hadiah`
          : "";
      onToast(`+${jumlah} poin dikirim ke ${res.sukses} santri${giftMsg}.`);
      setAlasan("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memberi poin", "err");
    }
  }

  async function handleKurangPoin() {
    if (selectedUsernames.length !== 1) {
      onToast("Pilih tepat 1 santri untuk pengurangan poin.", "err");
      return;
    }
    try {
      const res = await apiFetch<{ ok: boolean; total: number }>("/api/poin/kurangi", {
        method: "POST",
        body: JSON.stringify({
          username: selectedUsernames[0],
          jumlah,
          alasan,
          modeNotif: notifMode,
        }),
      });
      const label = /^(?:ptk|user)_\d+$/i.test(selectedUsernames[0])
        ? selectedUsernames[0]
        : `@${selectedUsernames[0]}`;
      onToast(`-${jumlah} poin dari ${label} (sisa: ${res.total}).`);
      setAlasan("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengurangi poin", "err");
    }
  }

  if (loading && !leaderboard.length) {
    return (
      <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  const hasActiveFilter = filterKelas !== "all" || searchSantri.trim().length > 0;
  const visibleSelectedCount = filteredSantri.filter((s) => selectedUsernames.includes(s.key)).length;

  return (
    <div className="space-y-6">
      <div className={`grid grid-cols-1 gap-6 ${readOnly ? "" : "lg:grid-cols-2"}`}>
        {!readOnly && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Kelola Poin Santri
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTop3ModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950 whitespace-nowrap shrink-0"
              >
                <Trophy className="h-3.5 w-3.5" />
                <span>Apresiasi Top 3 Matkul</span>
              </button>
              <select
                value={notifMode}
                onChange={(e) => handleChangeNotifMode(e.target.value)}
                aria-label="Mode notifikasi poin"
                className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
              >
                {notifModes.map((m) => (
                  <option key={m} value={m}>
                    Notif: {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Filter kelas + Pencarian nama / username */}
          <div className="mb-2.5 grid grid-cols-1 gap-2 sm:grid-cols-5">
            <div className="relative sm:col-span-3">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchSantri}
                onChange={(e) => setSearchSantri(e.target.value)}
                placeholder="Cari nama atau @username santri..."
                aria-label="Cari nama atau username santri"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
              {searchSantri && (
                <button
                  type="button"
                  onClick={() => setSearchSantri("")}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              aria-label="Filter kelas santri"
              className="sm:col-span-2 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              <option value="all">Semua Kelas ({daftarSantri.length})</option>
              {kelasOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={selectVisibleSantri}
                disabled={filteredSantri.length === 0}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
              >
                {hasActiveFilter ? `Pilih Hasil (${filteredSantri.length})` : `Pilih Semua (${filteredSantri.length})`}
              </button>
              {visibleSelectedCount > 0 && hasActiveFilter && (
                <button
                  type="button"
                  onClick={unselectVisibleSantri}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
                >
                  Lepas Hasil ({visibleSelectedCount})
                </button>
              )}
              <button
                type="button"
                onClick={resetAllSelection}
                disabled={selectedUsernames.length === 0}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
              >
                Reset Pilihan ({selectedUsernames.length})
              </button>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Tampil {filteredSantri.length}/{daftarSantri.length}
            </span>
          </div>

          <div className="mb-4 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950">
            {filteredSantri.length > 0 ? (
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {filteredSantri.map((s) => {
                  const handle = s.key;
                  const checked = selectedUsernames.includes(handle);
                  const isSelf = isCurrentUserRecord(currentUser, s);
                  return (
                    <label
                      key={handle}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs ${
                        checked
                          ? "bg-emerald-50/70 ring-1 ring-emerald-200 dark:bg-emerald-950/40 dark:ring-emerald-900"
                          : isSelf
                            ? SELF_ROW_CLASS
                            : "hover:bg-white dark:hover:bg-slate-900"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleUsername(handle)}
                          className="shrink-0"
                        />
                        <span className="min-w-0 truncate text-slate-800 dark:text-slate-200">
                          {s.nama}
                          {isSelf && <SelfMark />}{" "}
                          <span className="font-mono text-slate-400">
                            {s.username ? `@${s.username}` : s.backup_id || handle}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                        {s.kelas ? `${s.kelas.toUpperCase()} · ` : ""}
                        {s.total_poin ?? 0}pt
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                <span>Tidak ada santri yang cocok dengan filter atau pencarian saat ini.</span>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterKelas("all");
                      setSearchSantri("");
                    }}
                    className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    Tampilkan semua santri
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Jumlah Poin
              </label>
              <input
                type="number"
                min={1}
                value={jumlah}
                onChange={(e) => setJumlah(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Alasan Pemberian / Pengurangan
              </label>
              <input
                type="text"
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
                placeholder="Contoh: Aktif bertanya dan membantu rekan"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleTambahPoin}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Beri Poin ({selectedUsernames.length})</span>
            </button>
            <button
              type="button"
              onClick={handleKurangPoin}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300 whitespace-nowrap shrink-0"
            >
              <Minus className="h-3.5 w-3.5" />
              <span>Kurangi (1 orang)</span>
            </button>
          </div>
        </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Papan Peringkat Poin
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Klik baris santri untuk melihat rincian riwayat transaksi poin
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {readOnly && onNavigateTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab("klaim")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Gift className="h-3.5 w-3.5" />
                  <span>Tukar Poin / Klaim Hadiah</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
              {leaderboard.some((s) => isCurrentUserRecord(currentUser, s)) && (
                <button
                  type="button"
                  onClick={() => scrollToMarkedElement("poin-self-row")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-950 whitespace-nowrap shrink-0"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>Ke Peringkat Saya</span>
                </button>
              )}
            </div>
          </div>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Peringkat</th>
                  <th className="px-4 py-2.5 font-medium">Santri</th>
                  <th className="px-5 py-2.5 text-right font-medium">Total Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {leaderboard.map((s, idx) => {
                  const isSelf = isCurrentUserRecord(currentUser, s);
                  return (
                    <tr
                      key={s.username}
                      id={isSelf ? "poin-self-row" : undefined}
                      onClick={() => setHistorySantri(s)}
                      className={`cursor-pointer ${
                        isSelf ? SELF_ROW_CLASS : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      }`}
                    >
                      <td className="px-5 py-3 font-mono font-semibold tabular-nums text-slate-500">
                        #{idx + 1}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {s.nama}
                          {isSelf && <SelfMark />}
                        </div>
                        <div className="font-mono text-slate-500 dark:text-slate-400">
                          {/^(?:ptk|user)_\d+$/i.test(s.username) ? `${s.username} (cadangan)` : `@${s.username}`}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {s.total_poin}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Log Perubahan Poin Terbaru
          </h3>
        </div>
        <div className="max-h-56 overflow-y-auto p-4 font-mono text-xs text-slate-600 dark:text-slate-300">
          {logs.length ? (
            <div className="space-y-1.5">
              {logs.map((l, i) => {
                const lower = l.toLowerCase();
                const mentionsSelf =
                  (currentUser.username && lower.includes(`@${currentUser.username.toLowerCase()}`)) ||
                  (currentUser.displayName &&
                    currentUser.displayName.length >= 3 &&
                    lower.includes(currentUser.displayName.toLowerCase()));
                return (
                  <div
                    key={i}
                    className={
                      mentionsSelf
                        ? "rounded px-2 py-0.5 bg-emerald-50/80 text-emerald-900 dark:bg-emerald-950/35 dark:text-emerald-200"
                        : undefined
                    }
                  >
                    {l}
                    {mentionsSelf && <SelfMark />}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-4 text-center text-slate-500">Belum ada aktivitas poin.</p>
          )}
        </div>
      </section>

      <Modal
        open={Boolean(historySantri)}
        title={
          historySantri
            ? `Riwayat Poin — ${historySantri.nama}${isCurrentUserRecord(currentUser, historySantri) ? " (Anda)" : ""}`
            : ""
        }
        onClose={() => setHistorySantri(null)}
      >
        {historySantri && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <span className="font-mono text-xs text-slate-500">
                {/^(?:ptk|user)_\d+$/i.test(historySantri.username)
                  ? `${historySantri.username} (cadangan)`
                  : `@${historySantri.username}`}
                {isCurrentUserRecord(currentUser, historySantri) && <SelfMark />}
              </span>
              <span className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {historySantri.total_poin} poin
              </span>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {historySantri.riwayat
                .slice()
                .reverse()
                .map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-4 py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">{r.alasan}</div>
                      <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                        Oleh @{r.dari}
                        {isSelfUsername(currentUser, r.dari) && <SelfMark />} · {formatDateWib(r.at)}
                      </div>
                    </div>
                    <div
                      className={`shrink-0 font-mono font-bold tabular-nums ${
                        r.poin > 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-rose-700 dark:text-rose-400"
                      }`}
                    >
                      {r.poin > 0 ? `+${r.poin}` : r.poin}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}
      </Modal>

      <Top3RewardModal
        open={top3ModalOpen}
        onClose={() => setTop3ModalOpen(false)}
        onToast={onToast}
        onSuccess={loadData}
      />
    </div>
  );
}
