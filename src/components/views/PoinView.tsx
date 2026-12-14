import { useEffect, useState } from "react";
import { ArrowUpRight, Crosshair, Gift, Plus, Minus, Trophy } from "lucide-react";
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

export function PoinView({ currentUser, onToast, refreshTick, readOnly = false, onNavigateTab }: PoinViewProps) {
  const [leaderboard, setLeaderboard] = useState<PoinSantri[]>([]);
  const [daftarSantri, setDaftarSantri] = useState<SantriOption[]>([]);
  const [selectedUsernames, setSelectedUsernames] = useState<string[]>([]);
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

  function selectGroup(target: "ppw" | "ppm" | "all" | "none") {
    if (target === "none") {
      setSelectedUsernames([]);
      return;
    }
    if (target === "all") {
      setSelectedUsernames(daftarSantri.map((s) => s.key).filter(Boolean));
      return;
    }
    setSelectedUsernames(
      daftarSantri.filter((s) => s.kelas === target && s.key).map((s) => s.key),
    );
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
      const res = await apiFetch<{ ok: boolean; sukses: number }>("/api/poin/beri", {
        method: "POST",
        body: JSON.stringify({
          usernames: selectedUsernames,
          jumlah,
          alasan,
          modeNotif: notifMode,
        }),
      });
      onToast(`+${jumlah} poin dikirim ke ${res.sukses} santri.`);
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

          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => selectGroup("ppw")}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
            >
              Pilih PPW
            </button>
            <button
              type="button"
              onClick={() => selectGroup("ppm")}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
            >
              Pilih PPM
            </button>
            <button
              type="button"
              onClick={() => selectGroup("all")}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
            >
              Semua
            </button>
            <button
              type="button"
              onClick={() => selectGroup("none")}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 whitespace-nowrap shrink-0"
            >
              Reset ({selectedUsernames.length})
            </button>
          </div>

          <div className="mb-4 grid max-h-52 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950">
            {daftarSantri.map((s) => {
              const handle = s.key;
              const checked = selectedUsernames.includes(handle);
              const isSelf = isCurrentUserRecord(currentUser, s);
              return (
                <label
                  key={handle}
                  className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs ${
                    isSelf ? SELF_ROW_CLASS : "hover:bg-white dark:hover:bg-slate-900"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleUsername(handle)}
                  />
                  <span className="truncate text-slate-800 dark:text-slate-200">
                    {s.nama}
                    {isSelf && <SelfMark />}{" "}
                    <span className="font-mono text-slate-400">
                      {s.username ? `@${s.username}` : s.backup_id || handle}
                    </span>
                  </span>
                </label>
              );
            })}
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
