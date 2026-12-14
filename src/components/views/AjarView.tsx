import { useEffect, useState } from "react";
import { Download, Send, Check, X } from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { Modal } from "../Modal";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import type { AjarRequest, SessionUser } from "../../types";

interface AjarViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function AjarView({ currentUser, onToast, refreshTick }: AjarViewProps) {
  const [list, setList] = useState<AjarRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [forms, setForms] = useState<Record<string, { poin: string; catatan: string; paksa: boolean }>>({});
  const [rejectModal, setRejectModal] = useState<{ item: AjarRequest; alasan: string } | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; list: AjarRequest[] }>("/api/ajar");
      setList(res.list);
      const nextForms: Record<string, { poin: string; catatan: string; paksa: boolean }> = {};
      res.list.forEach((r) => {
        nextForms[r.id] = forms[r.id] || { poin: "15", catatan: "", paksa: false };
      });
      setForms(nextForms);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data mengajar", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  async function handleKirimBukti(id: string) {
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>(
        `/api/ajar/${encodeURIComponent(id)}/kirim-bukti`,
        { method: "POST" },
      );
      onToast(res.message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim bukti", "err");
    }
  }

  async function handleSetuju(id: string) {
    const f = forms[id] || { poin: "15", catatan: "", paksa: false };
    try {
      const res = await apiFetch<{ ok: boolean; total: number }>(
        `/api/ajar/${encodeURIComponent(id)}/setuju`,
        {
          method: "POST",
          body: JSON.stringify(f),
        },
      );
      onToast(`Disetujui! Total poin pengajar sekarang: ${res.total}.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyetujui", "err");
    }
  }

  async function handleTolak() {
    if (!rejectModal) return;
    try {
      await apiFetch(`/api/ajar/${encodeURIComponent(rejectModal.item.id)}/tolak`, {
        method: "POST",
        body: JSON.stringify({ alasan: rejectModal.alasan }),
      });
      onToast("Permintaan mengajar teman ditolak.");
      setRejectModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menolak permintaan", "err");
    }
  }

  if (loading && !list.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  if (!list.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Belum ada pengajuan mengajar teman (/ajar).
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {list.map((req) => {
        const yaList = req.murid.filter((m) => m.status === "ya");
        const terbuka = req.status === "menunggu_konfirmasi" || req.status === "menunggu_keputusan";
        const f = forms[req.id] || { poin: "15", catatan: "", paksa: false };
        const isSelfTeacher = isCurrentUserRecord(currentUser, req.pengajar);

        return (
          <section
            key={req.id}
            className={`rounded-xl border p-5 ${
              isSelfTeacher
                ? "border-emerald-300 bg-emerald-50/40 dark:border-emerald-800 dark:bg-emerald-950/20"
                : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {req.pengajar.nama}{" "}
                  <span className="font-mono text-xs font-normal text-slate-500">
                    @{req.pengajar.username}
                  </span>
                  {isSelfTeacher && <SelfMark />}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{req.matkul}</span>
                  <span aria-hidden="true">·</span>
                  <span>{req.kelas.toUpperCase()}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{req.id}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      req.status === "disetujui"
                        ? "font-medium text-emerald-700 dark:text-emerald-400"
                        : req.status === "ditolak"
                          ? "font-medium text-rose-700 dark:text-rose-400"
                          : "font-medium text-amber-700 dark:text-amber-400"
                    }
                  >
                    {req.status}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDateWib(req.dibuat_at)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/ajar/${encodeURIComponent(req.id)}/csv`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh CSV</span>
                </a>
                {req.bukti.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleKirimBukti(req.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Kirim Bukti ke DM ({req.bukti.length})</span>
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 border-t border-slate-200 pt-3 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300">
              {req.materi}
            </div>

            <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Konfirmasi Murid: <span className="font-mono tabular-nums">{yaList.length}/{req.murid.length}</span> membenarkan
              </div>
              {yaList.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {yaList.map((m) => {
                    const isSelfMurid = isCurrentUserRecord(currentUser, m);
                    return (
                      <li key={m.username} className={isSelfMurid ? `${SELF_ROW_CLASS} rounded px-2 py-1` : undefined}>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{m.nama}</span>
                        {isSelfMurid && <SelfMark />}: {m.kesimpulan || "Terkonfirmasi"}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {terbuka ? (
              <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
                <input
                  type="number"
                  min={1}
                  value={f.poin}
                  onChange={(e) => setForms({ ...forms, [req.id]: { ...f, poin: e.target.value } })}
                  aria-label="Poin hadiah mengajar"
                  className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="text"
                  value={f.catatan}
                  onChange={(e) => setForms({ ...forms, [req.id]: { ...f, catatan: e.target.value } })}
                  placeholder="Catatan keputusan dosen..."
                  className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={f.paksa}
                    onChange={(e) => setForms({ ...forms, [req.id]: { ...f, paksa: e.target.checked } })}
                  />
                  <span>Paksa Setujui</span>
                </label>
                <button
                  type="button"
                  onClick={() => handleSetuju(req.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Beri Poin</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRejectModal({ item: req, alasan: "" })}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Tolak</span>
                </button>
              </div>
            ) : req.keputusan ? (
              <div className="mt-4 border-t border-slate-200 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Keputusan oleh <span className="font-mono">@{req.keputusan.oleh}</span>
                {isSelfUsername(currentUser, req.keputusan.oleh) && <SelfMark />}:{" "}
                {req.keputusan.poin > 0 ? `+${req.keputusan.poin} poin` : "Ditolak"}
                {req.keputusan.catatan ? ` · ${req.keputusan.catatan}` : ""}
              </div>
            ) : null}
          </section>
        );
      })}

      <Modal
        open={Boolean(rejectModal)}
        title={
          rejectModal
            ? `Tolak Pengajuan — ${rejectModal.item.pengajar.nama}${isCurrentUserRecord(currentUser, rejectModal.item.pengajar) ? " (Anda)" : ""}`
            : ""
        }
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
                value={rejectModal.alasan}
                onChange={(e) => setRejectModal({ ...rejectModal, alasan: e.target.value })}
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
                Tolak Pengajuan
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
