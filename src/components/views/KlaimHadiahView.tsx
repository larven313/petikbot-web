import { useEffect, useState } from "react";
import { Check, X, Plus, Trash2, Power } from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { Modal } from "../Modal";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import type { HadiahItem, KlaimItem, SessionUser } from "../../types";

interface KlaimHadiahViewProps {
  currentUser: SessionUser;
  isSuperAdmin: boolean;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function KlaimHadiahView({ currentUser, isSuperAdmin, onToast, refreshTick }: KlaimHadiahViewProps) {
  const [pending, setPending] = useState<KlaimItem[]>([]);
  const [riwayat, setRiwayat] = useState<KlaimItem[]>([]);
  const [hadiah, setHadiah] = useState<HadiahItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [rejectModal, setRejectModal] = useState<{ item: KlaimItem; catatan: string } | null>(null);
  const [form, setForm] = useState({
    nama: "",
    deskripsi: "",
    poin: "25",
    batas_tipe: "per_santri",
    batas: "1",
    batas_global: "",
  });

  async function loadData() {
    setLoading(true);
    try {
      const [kRes, hRes] = await Promise.all([
        apiFetch<{ ok: boolean; pending: KlaimItem[]; riwayat: KlaimItem[] }>("/api/klaim"),
        apiFetch<{ ok: boolean; items: HadiahItem[] }>("/api/hadiah"),
      ]);
      setPending(kRes.pending);
      setRiwayat(kRes.riwayat);
      setHadiah(hRes.items);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data klaim", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  async function handleSetuju(id: string) {
    try {
      const res = await apiFetch<{ ok: boolean; sisaPoin: number }>(
        `/api/klaim/${encodeURIComponent(id)}/setuju`,
        { method: "POST" },
      );
      onToast(`Klaim disetujui. Sisa poin santri: ${res.sisaPoin}.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyetujui klaim", "err");
    }
  }

  async function handleTolak() {
    if (!rejectModal) return;
    try {
      await apiFetch(`/api/klaim/${encodeURIComponent(rejectModal.item.id)}/tolak`, {
        method: "POST",
        body: JSON.stringify({ catatan: rejectModal.catatan }),
      });
      onToast("Klaim hadiah ditolak dan notifikasi dikirim.");
      setRejectModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menolak klaim", "err");
    }
  }

  async function handleCreateHadiah() {
    try {
      await apiFetch("/api/hadiah", {
        method: "POST",
        body: JSON.stringify(form),
      });
      onToast("Hadiah baru ditambahkan ke katalog.");
      setAddModalOpen(false);
      setForm({ nama: "", deskripsi: "", poin: "25", batas_tipe: "per_santri", batas: "1", batas_global: "" });
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menambah hadiah", "err");
    }
  }

  async function handleToggleHadiah(id: string) {
    try {
      await apiFetch(`/api/hadiah/${encodeURIComponent(id)}/toggle`, { method: "POST" });
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah status hadiah", "err");
    }
  }

  async function handleDeleteHadiah(id: string) {
    try {
      await apiFetch(`/api/hadiah/${encodeURIComponent(id)}`, { method: "DELETE" });
      onToast("Hadiah dihapus dari katalog.");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menghapus hadiah", "err");
    }
  }

  if (loading && !hadiah.length) {
    return (
      <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Klaim Menunggu Persetujuan ({pending.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {pending.length ? (
              pending.map((item) => {
                const isSelf = isCurrentUserRecord(currentUser, item);
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center ${
                      isSelf ? SELF_ROW_CLASS : ""
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.hadiah_nama}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className={isSelf ? "font-semibold text-emerald-800 dark:text-emerald-300" : undefined}>
                          {item.nama}
                        </span>{" "}
                        (@{item.username})
                        {isSelf && <SelfMark />} ·{" "}
                        <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {item.poin} poin
                        </span>{" "}
                        · {formatDateWib(item.at)}
                      </div>
                    </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSetuju(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Setujui</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectModal({ item, catatan: "" })}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300 whitespace-nowrap"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Tolak</span>
                    </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                Tidak ada pengajuan klaim hadiah yang pending.
              </div>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Katalog Hadiah ({hadiah.length})
            </h2>
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Hadiah</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {hadiah.map((h) => (
              <div key={h.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span>{h.nama}</span>
                    <span className="font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {h.poin} poin
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {h.deskripsi || "Tanpa deskripsi"} · Batas {h.batas}x ({h.batas_tipe}) ·{" "}
                    <span className={h.aktif ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>
                      {h.aktif ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                </div>
                {isSuperAdmin && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleHadiah(h.id)}
                      title={h.aktif ? "Nonaktifkan hadiah" : "Aktifkan hadiah"}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Power className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteHadiah(h.id)}
                      title="Hapus hadiah"
                      className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Riwayat Seluruh Klaim
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Santri</th>
                <th className="px-4 py-2.5 font-medium">Hadiah</th>
                <th className="px-4 py-2.5 text-right font-medium">Poin</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5 font-medium">Diproses Oleh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {riwayat.map((r) => {
                const isSelf = isCurrentUserRecord(currentUser, r);
                const isSelfAdmin = isSelfUsername(currentUser, r.diproseOleh);
                return (
                  <tr key={r.id} className={isSelf ? SELF_ROW_CLASS : undefined}>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {r.nama} <span className="font-mono text-slate-400">@{r.username}</span>
                      {isSelf && <SelfMark />}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{r.hadiah_nama}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.poin}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          r.status === "disetujui"
                            ? "font-medium text-emerald-700 dark:text-emerald-400"
                            : r.status === "ditolak"
                              ? "font-medium text-rose-700 dark:text-rose-400"
                              : "font-medium text-amber-700 dark:text-amber-400"
                        }
                      >
                        {r.status}
                      </span>
                      {r.catatan && <span className="text-slate-500"> · {r.catatan}</span>}
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-500 dark:text-slate-400">
                      {r.diproseOleh ? (
                        <>
                          @{r.diproseOleh}
                          {isSelfAdmin && <SelfMark />}
                        </>
                      ) : (
                        "-"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Modal open={addModalOpen} title="Tambah Hadiah Baru" onClose={() => setAddModalOpen(false)}>
        <div className="space-y-4 text-sm">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Nama Hadiah
            </label>
            <input
              type="text"
              value={form.nama}
              onChange={(e) => setForm({ ...form, nama: e.target.value })}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Deskripsi
            </label>
            <input
              type="text"
              value={form.deskripsi}
              onChange={(e) => setForm({ ...form, deskripsi: e.target.value })}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Poin Dibutuhkan
              </label>
              <input
                type="number"
                min={1}
                value={form.poin}
                onChange={(e) => setForm({ ...form, poin: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Tipe Batas
              </label>
              <select
                value={form.batas_tipe}
                onChange={(e) => setForm({ ...form, batas_tipe: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="per_santri">Per Santri</option>
                <option value="global">Global</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Batas Klaim
              </label>
              <input
                type="number"
                min={1}
                value={form.batas}
                onChange={(e) => setForm({ ...form, batas: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Kuota Global (Opsional)
              </label>
              <input
                type="number"
                min={1}
                value={form.batas_global}
                onChange={(e) => setForm({ ...form, batas_global: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleCreateHadiah}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Simpan Hadiah
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(rejectModal)}
        title={rejectModal ? `Tolak Klaim — ${rejectModal.item.hadiah_nama}` : ""}
        onClose={() => setRejectModal(null)}
      >
        {rejectModal && (
          <div className="space-y-4 text-sm">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Alasan Penolakan (opsional)
              </label>
              <textarea
                rows={3}
                value={rejectModal.catatan}
                onChange={(e) => setRejectModal({ ...rejectModal, catatan: e.target.value })}
                placeholder="Contoh: Kuota bulan ini sudah habis"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleTolak}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Tolak Klaim
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
