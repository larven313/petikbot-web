import { useEffect, useState } from "react";
import { Lock, UserCheck, Play } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { Modal } from "../Modal";
import type { PresensiSesi, SantriOption, SessionUser } from "../../types";

interface PresensiViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function PresensiView({ currentUser, onToast, refreshTick }: PresensiViewProps) {
  const [today, setToday] = useState("");
  const [detected, setDetected] = useState<{ mapel: string; isLibur: boolean } | null>(null);
  const [list, setList] = useState<PresensiSesi[]>([]);
  const [santriList, setSantriList] = useState<SantriOption[]>([]);
  const [dateKey, setDateKey] = useState("");
  const [mapel, setMapel] = useState("");
  const [loading, setLoading] = useState(true);

  const [statusModal, setStatusModal] = useState<{
    dateKey: string;
    username: string;
    status: "hadir" | "terlambat" | "izin" | "alpha";
  } | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        today: string;
        detected: { mapel: string; isLibur: boolean } | null;
        list: PresensiSesi[];
        santriList: SantriOption[];
      }>("/api/presensi");
      setToday(res.today);
      setDetected(res.detected);
      setList(res.list);
      setSantriList(res.santriList);
      if (!dateKey) setDateKey(res.today);
      if (!mapel && res.detected && !res.detected.isLibur) setMapel(res.detected.mapel);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data presensi", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  async function handleBukaSesi() {
    try {
      await apiFetch("/api/presensi/buka", {
        method: "POST",
        body: JSON.stringify({ dateKey, mapel }),
      });
      onToast("Sesi presensi berhasil dibuka.");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membuka sesi", "err");
    }
  }

  async function handleTutupSesi(dk: string) {
    try {
      await apiFetch("/api/presensi/tutup", {
        method: "POST",
        body: JSON.stringify({ dateKey: dk }),
      });
      onToast(`Sesi presensi ${dk} ditutup.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menutup sesi", "err");
    }
  }

  async function handleSimpanStatus() {
    if (!statusModal) return;
    try {
      await apiFetch("/api/presensi/status", {
        method: "POST",
        body: JSON.stringify(statusModal),
      });
      onToast(`Status @${statusModal.username} diperbarui ke ${statusModal.status}.`);
      setStatusModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan status", "err");
    }
  }

  if (loading && !list.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Buka Sesi Presensi Harian
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Tanggal dan mata kuliah otomatis terdeteksi dari jadwal perkuliahan aktif ({today})
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="date"
            value={dateKey}
            onChange={(e) => setDateKey(e.target.value)}
            aria-label="Tanggal presensi"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="text"
            value={mapel}
            onChange={(e) => setMapel(e.target.value)}
            placeholder="Nama Mata Kuliah"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="button"
            onClick={handleBukaSesi}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Buka Sesi Presensi</span>
          </button>
        </div>

        {detected?.isLibur && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Catatan jadwal: hari ini tercatat sebagai {detected.mapel}.
          </p>
        )}
      </section>

      <div className="space-y-4">
        {list.map((s) => (
          <section
            key={s.dateKey}
            className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <span className="font-mono">{s.dateKey}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span>{s.mapel}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span
                    className={
                      s.ditutup
                        ? "text-xs font-medium text-slate-500"
                        : "text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                    }
                  >
                    {s.ditutup ? "Ditutup" : "Aktif"}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  Hadir: {s.rekap.hadir} · Terlambat: {s.rekap.terlambat} · Izin: {s.rekap.izin} · Alpha: {s.rekap.alpha}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!s.ditutup && (
                  <button
                    type="button"
                    onClick={() => handleTutupSesi(s.dateKey)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300 whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Tutup Sesi</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setStatusModal({
                      dateKey: s.dateKey,
                      username: santriList[0]?.key || "",
                      status: "izin",
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>Set Status Santri</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              {s.rekap.list.length ? (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="px-5 py-2 font-medium">Nama Santri</th>
                      <th className="px-4 py-2 font-medium">Username</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-5 py-2 font-medium">Dicatat Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {s.rekap.list.map((p) => {
                      const isSelf = isCurrentUserRecord(currentUser, p);
                      return (
                        <tr key={p.username} className={isSelf ? SELF_ROW_CLASS : undefined}>
                          <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {p.nama}
                            {isSelf && <SelfMark />}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-500">
                            {p.username.startsWith("ptk_") ? p.username : `@${p.username}`}
                          </td>
                          <td className="px-4 py-2.5 font-medium">
                            <span
                              className={
                                p.status === "hadir"
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : p.status === "alpha"
                                    ? "text-rose-700 dark:text-rose-400"
                                    : "text-amber-700 dark:text-amber-400"
                              }
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="px-5 py-2.5 font-mono text-slate-500">
                            {p.oleh ? `@${p.oleh}` : "Mandiri (Bot)"}
                            {p.oleh && isSelfUsername(currentUser, p.oleh) && <SelfMark />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="px-5 py-6 text-center text-xs text-slate-500">
                  Belum ada peserta yang mengisi presensi pada sesi ini.
                </div>
              )}
            </div>
          </section>
        ))}
      </div>

      <Modal
        open={Boolean(statusModal)}
        title={statusModal ? `Set Status Presensi (${statusModal.dateKey})` : ""}
        onClose={() => setStatusModal(null)}
      >
        {statusModal && (
          <div className="space-y-4 text-sm">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Pilih Santri
              </label>
              <select
                value={statusModal.username}
                onChange={(e) => setStatusModal({ ...statusModal, username: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {santriList.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.nama} ({s.username ? `@${s.username}` : s.backup_id || s.key})
                    {isCurrentUserRecord(currentUser, s) ? " (Anda)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Status Kehadiran
              </label>
              <select
                value={statusModal.status}
                onChange={(e) =>
                  setStatusModal({
                    ...statusModal,
                    status: e.target.value as "hadir" | "terlambat" | "izin" | "alpha",
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="hadir">Hadir</option>
                <option value="terlambat">Terlambat</option>
                <option value="izin">Izin</option>
                <option value="alpha">Alpha (otomatis -2 poin)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSimpanStatus}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Simpan Status
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
