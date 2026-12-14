import { useEffect, useState } from "react";
import { Play, SkipForward, RotateCcw, Plus, Lock, Unlock, Trash2, X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { isCurrentUserRecord } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { Modal } from "../Modal";
import type { AssesmenSesi, BotGroup, SantriOption, SessionUser } from "../../types";

interface AssesmenViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function AssesmenView({ currentUser, onToast, refreshTick }: AssesmenViewProps) {
  const [sesiList, setSesiList] = useState<AssesmenSesi[]>([]);
  const [groups, setGroups] = useState<BotGroup[]>([]);
  const [kelasList, setKelasList] = useState<string[]>([]);
  const [daftarSantri, setDaftarSantri] = useState<SantriOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [materi, setMateri] = useState("");
  const [kapasitas, setKapasitas] = useState("15");
  const [mode, setMode] = useState<"manual" | "acak">("manual");
  const [kelas, setKelas] = useState("ppw");

  const [pesertaModal, setPesertaModal] = useState<{
    sesiId: string;
    noUrutan: string;
    username: string;
    nama: string;
  } | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        sesiList: AssesmenSesi[];
        groups: BotGroup[];
        kelasList: string[];
        daftarSantri: SantriOption[];
      }>("/api/assesmen");
      setSesiList(res.sesiList);
      setGroups(res.groups);
      setKelasList(res.kelasList);
      setDaftarSantri(res.daftarSantri);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data assesmen", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  async function handleBuatSesi() {
    try {
      await apiFetch("/api/assesmen", {
        method: "POST",
        body: JSON.stringify({
          nama_materi: materi,
          kapasitas,
          mode,
          kelas,
        }),
      });
      onToast("Sesi assesmen berhasil dibuat.");
      setMateri("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membuat sesi assesmen", "err");
    }
  }

  async function handleSetGrup(id: string, grupId: string) {
    try {
      await apiFetch(`/api/assesmen/${encodeURIComponent(id)}/grup`, {
        method: "POST",
        body: JSON.stringify({ grupId }),
      });
      onToast("Grup notifikasi assesmen disimpan.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengatur grup", "err");
    }
  }

  async function handleAntrian(id: string, action: "mulai" | "lanjut" | "ulang") {
    try {
      const res = await apiFetch<{
        ok: boolean;
        message?: string;
        peserta?: { no: number; nama: string };
      }>(`/api/assesmen/${encodeURIComponent(id)}/antrian`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      onToast(
        res.message ||
          (res.peserta ? `Giliran dipanggil: #${res.peserta.no} ${res.peserta.nama}` : "Antrian diperbarui."),
      );
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memproses antrian", "err");
    }
  }

  async function handleToggleStatus(id: string) {
    try {
      await apiFetch(`/api/assesmen/${encodeURIComponent(id)}/toggle-status`, { method: "POST" });
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah status", "err");
    }
  }

  async function handleHapusSesi(id: string) {
    try {
      await apiFetch(`/api/assesmen/${encodeURIComponent(id)}`, { method: "DELETE" });
      onToast("Sesi assesmen dihapus.");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menghapus sesi", "err");
    }
  }

  async function handleTambahPeserta() {
    if (!pesertaModal) return;
    try {
      await apiFetch(`/api/assesmen/${encodeURIComponent(pesertaModal.sesiId)}/peserta`, {
        method: "POST",
        body: JSON.stringify({
          noUrutan: pesertaModal.noUrutan,
          username: pesertaModal.username,
          nama: pesertaModal.nama,
        }),
      });
      onToast("Peserta ditambahkan ke antrian.");
      setPesertaModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menambahkan peserta", "err");
    }
  }

  async function handleBatalPeserta(sesiId: string, username: string | null, nama: string) {
    try {
      await apiFetch(`/api/assesmen/${encodeURIComponent(sesiId)}/batal-peserta`, {
        method: "POST",
        body: JSON.stringify({ username, nama }),
      });
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menghapus peserta", "err");
    }
  }

  if (loading && !sesiList.length && !kelasList.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Buat Sesi Assesmen &amp; Antrian Panggilan
        </h2>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={materi}
            onChange={(e) => setMateri(e.target.value)}
            placeholder="Nama Materi Assesmen"
            className="lg:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            min={1}
            value={kapasitas}
            onChange={(e) => setKapasitas(e.target.value)}
            placeholder="Kapasitas"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "manual" | "acak")}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="manual">Santri Daftar Sendiri</option>
            <option value="acak">Otomatis (Nilai + Poin)</option>
          </select>
          <select
            value={kelas}
            onChange={(e) => setKelas(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {kelasList.map((k) => (
              <option key={k} value={k}>
                Kelas {k.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4">
          <button
            type="button"
            onClick={handleBuatSesi}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Buat Sesi Assesmen</span>
          </button>
        </div>
      </section>

      <div className="space-y-4">
        {sesiList.length ? (
          sesiList.map((s) => {
            const sorted = [...s.peserta].sort((a, b) => a.no - b.no);
            const currentP = sorted.find((p) => p.no === s.antrian.no_sekarang);
            return (
              <section
                key={s.id}
                className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span>{s.nama_materi}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={
                          s.status === "aktif"
                            ? "text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                            : "text-xs font-medium text-slate-500"
                        }
                      >
                        {s.status === "aktif" ? "Dibuka" : "Ditutup"}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      Peserta: {s.peserta.length}/{s.kapasitas} · Mode: {s.mode} · Antrian: {s.antrian.status}
                      {currentP ? ` (Sedang maju: #${currentP.no} ${currentP.nama})` : ""}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(s.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 whitespace-nowrap"
                    >
                      {s.status === "aktif" ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      <span>{s.status === "aktif" ? "Tutup" : "Buka"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPesertaModal({
                          sesiId: s.id,
                          noUrutan: String(s.peserta.length + 1),
                          username: "",
                          nama: "",
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Tambah Peserta</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleHapusSesi(s.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-200 bg-slate-50/70 px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/40">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Grup Notifikasi:</span>
                  <select
                    value={s.grup_id ? String(s.grup_id) : ""}
                    onChange={(e) => handleSetGrup(s.id, e.target.value)}
                    aria-label="Pilih grup notifikasi assesmen"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                  >
                    <option value="">-- Pilih Grup --</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </select>

                  <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                    <button
                      type="button"
                      onClick={() => handleAntrian(s.id, "mulai")}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Mulai</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAntrian(s.id, "lanjut")}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
                    >
                      <SkipForward className="h-3.5 w-3.5" />
                      <span>Panggil Berikutnya</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAntrian(s.id, "ulang")}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  {sorted.length ? (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          <th className="px-5 py-2 font-medium">Urutan</th>
                          <th className="px-4 py-2 font-medium">Nama Santri</th>
                          <th className="px-4 py-2 font-medium">Username</th>
                          <th className="px-4 py-2 font-medium">Status Antrian</th>
                          <th className="px-5 py-2 text-right font-medium">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {sorted.map((p) => {
                          const isCurrent = s.antrian.status === "berjalan" && s.antrian.no_sekarang === p.no;
                          const isSelf = isCurrentUserRecord(currentUser, p);
                          return (
                            <tr
                              key={p.no}
                              className={
                                isCurrent
                                  ? "bg-emerald-50/80 dark:bg-emerald-950/30"
                                  : isSelf
                                    ? SELF_ROW_CLASS
                                    : undefined
                              }
                            >
                              <td className="px-5 py-2.5 font-mono font-semibold tabular-nums">
                                #{p.no}
                              </td>
                              <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                                {p.nama}
                                {isSelf && <SelfMark />}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-slate-500">
                                {p.username ? `@${p.username}` : p.backup_id || "-"}
                              </td>
                              <td className="px-4 py-2.5">
                                {isCurrent ? (
                                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    Sedang Dipanggil
                                  </span>
                                ) : (
                                  <span className="text-slate-500">Terdaftar</span>
                                )}
                              </td>
                              <td className="px-5 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleBatalPeserta(s.id, p.username || p.backup_id || null, p.nama)}
                                  aria-label={`Hapus ${p.nama}`}
                                  className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <div className="px-5 py-6 text-center text-xs text-slate-500">
                      Belum ada peserta terdaftar.
                    </div>
                  )}
                </div>
              </section>
            );
          })
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Belum ada sesi assesmen aktif.
          </div>
        )}
      </div>

      <Modal
        open={Boolean(pesertaModal)}
        title="Tambah Peserta Assesmen"
        onClose={() => setPesertaModal(null)}
      >
        {pesertaModal && (
          <div className="space-y-4 text-sm">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nomor Urutan
              </label>
              <input
                type="number"
                min={1}
                value={pesertaModal.noUrutan}
                onChange={(e) => setPesertaModal({ ...pesertaModal, noUrutan: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Pilih dari Santri Terdaftar (opsional)
              </label>
              <select
                value={pesertaModal.username}
                onChange={(e) => {
                  const found = daftarSantri.find((s) => s.key === e.target.value);
                  setPesertaModal({
                    ...pesertaModal,
                    username: e.target.value,
                    nama: found ? found.nama : pesertaModal.nama,
                  });
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">-- Isi manual di bawah --</option>
                {daftarSantri.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.nama} ({s.username ? `@${s.username}` : s.backup_id || s.key})
                    {isCurrentUserRecord(currentUser, s) ? " (Anda)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nama Peserta
              </label>
              <input
                type="text"
                value={pesertaModal.nama}
                onChange={(e) => setPesertaModal({ ...pesertaModal, nama: e.target.value })}
                placeholder="Nama lengkap peserta"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPesertaModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleTambahPeserta}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Tambahkan
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
