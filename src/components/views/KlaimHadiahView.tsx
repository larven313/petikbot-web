import { useEffect, useState, type ChangeEvent } from "react";
import { Check, Download, FileText, Film, ImageIcon, Paperclip, Plus, Power, Trash2, Upload, X } from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { Modal } from "../Modal";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import type { BotGroup, HadiahItem, KlaimBuktiMedia, KlaimItem, SessionUser } from "../../types";

interface KlaimHadiahViewProps {
  currentUser: SessionUser;
  isSuperAdmin: boolean;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`Gagal membaca file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function KlaimHadiahView({ currentUser, isSuperAdmin, onToast, refreshTick }: KlaimHadiahViewProps) {
  const [pending, setPending] = useState<KlaimItem[]>([]);
  const [riwayat, setRiwayat] = useState<KlaimItem[]>([]);
  const [hadiah, setHadiah] = useState<HadiahItem[]>([]);
  const [groups, setGroups] = useState<BotGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [rejectModal, setRejectModal] = useState<{ item: KlaimItem; catatan: string } | null>(null);

  const [proofModal, setProofModal] = useState<{
    mode: "approve" | "edit";
    item: KlaimItem;
    teks: string;
    media: KlaimBuktiMedia[];
    notifSemuaUser: boolean;
    kirimNotifUpdate: boolean;
    kirimKeGrup: boolean;
    grupId: string;
  } | null>(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);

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
        apiFetch<{ ok: boolean; pending: KlaimItem[]; riwayat: KlaimItem[]; groups?: BotGroup[] }>("/api/klaim"),
        apiFetch<{ ok: boolean; items: HadiahItem[] }>("/api/hadiah"),
      ]);
      setPending(kRes.pending);
      setRiwayat(kRes.riwayat);
      setGroups(kRes.groups || []);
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

  function openApproveModal(item: KlaimItem) {
    setProofModal({
      mode: "approve",
      item,
      teks: "",
      media: [],
      notifSemuaUser: true,
      kirimNotifUpdate: true,
      kirimKeGrup: false,
      grupId: groups[0] ? String(groups[0].id) : "",
    });
  }

  function openEditProofModal(item: KlaimItem) {
    setProofModal({
      mode: "edit",
      item,
      teks: item.bukti?.teks || "",
      media: item.bukti?.media ? [...item.bukti.media] : [],
      notifSemuaUser: true,
      kirimNotifUpdate: false,
      kirimKeGrup: false,
      grupId: groups[0] ? String(groups[0].id) : "",
    });
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (!files.length || !proofModal) return;

    setUploadingFiles(true);
    try {
      const uploaded: KlaimBuktiMedia[] = [];
      for (const file of files) {
        if (file.size > 20 * 1024 * 1024) {
          onToast(`File "${file.name}" melebihi batas 20 MB.`, "err");
          continue;
        }
        const dataBase64 = await readFileAsBase64(file);
        const res = await apiFetch<{ ok: boolean; media: KlaimBuktiMedia }>("/api/klaim/upload-bukti", {
          method: "POST",
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            dataBase64,
          }),
        });
        uploaded.push(res.media);
      }
      if (uploaded.length) {
        setProofModal((prev) => (prev ? { ...prev, media: [...prev.media, ...uploaded] } : null));
        onToast(`${uploaded.length} file bukti berhasil diunggah.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengunggah bukti", "err");
    } finally {
      setUploadingFiles(false);
    }
  }

  async function handleSubmitProofModal() {
    if (!proofModal) return;
    setSubmittingProof(true);
    try {
      const buktiPayload =
        proofModal.teks.trim() || proofModal.media.length > 0
          ? { teks: proofModal.teks.trim() || null, media: proofModal.media }
          : null;

      if (proofModal.mode === "approve") {
        const res = await apiFetch<{ ok: boolean; sisaPoin: number; notifiedUsersCount: number }>(
          `/api/klaim/${encodeURIComponent(proofModal.item.id)}/setuju`,
          {
            method: "POST",
            body: JSON.stringify({
              bukti: buktiPayload,
              notifSemuaUser: proofModal.notifSemuaUser,
              kirimKeGrup: proofModal.kirimKeGrup,
              grupId: proofModal.kirimKeGrup && proofModal.grupId ? Number(proofModal.grupId) : null,
            }),
          },
        );
        onToast(
          `Klaim disetujui (sisa poin ${res.sisaPoin}). Notifikasi dikirim ke ${res.notifiedUsersCount} pengguna.`,
        );
      } else {
        const res = await apiFetch<{ ok: boolean; notifiedUsersCount: number }>(
          `/api/klaim/${encodeURIComponent(proofModal.item.id)}/bukti`,
          {
            method: "POST",
            body: JSON.stringify({
              bukti: buktiPayload,
              kirimNotifUpdate: proofModal.kirimNotifUpdate,
              notifSemuaUser: proofModal.notifSemuaUser,
              kirimKeGrup: proofModal.kirimKeGrup,
              grupId: proofModal.kirimKeGrup && proofModal.grupId ? Number(proofModal.grupId) : null,
            }),
          },
        );
        onToast(
          proofModal.kirimNotifUpdate
            ? `Bukti klaim disimpan & notifikasi dikirim ke ${res.notifiedUsersCount} pengguna.`
            : "Bukti klaim berhasil diperbarui.",
        );
      }

      setProofModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memproses persetujuan / bukti klaim", "err");
    } finally {
      setSubmittingProof(false);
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
                        onClick={() => openApproveModal(item)}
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
                <th className="px-4 py-2.5 font-medium">Diproses Oleh</th>
                <th className="px-5 py-2.5 text-right font-medium">Bukti Klaim</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {riwayat.map((r) => {
                const isSelf = isCurrentUserRecord(currentUser, r);
                const isSelfAdmin = isSelfUsername(currentUser, r.diproseOleh);
                const hasBukti = Boolean(r.bukti?.teks || r.bukti?.media?.length);
                return (
                  <tr key={r.id} className={isSelf ? SELF_ROW_CLASS : undefined}>
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {r.nama} <span className="font-mono text-slate-400">@{r.username}</span>
                      {isSelf && <SelfMark />}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      <div>{r.hadiah_nama}</div>
                      {r.bukti?.teks && (
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-slate-400">
                          Bukti: {r.bukti.teks}
                        </div>
                      )}
                    </td>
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
                      {r.status === "disetujui" && r.notifiedUsersCount ? (
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          Notif {r.notifiedUsersCount} user
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400">
                      {r.diproseOleh ? (
                        <>
                          @{r.diproseOleh}
                          {isSelfAdmin && <SelfMark />}
                        </>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r.status === "disetujui" ? (
                        <button
                          type="button"
                          onClick={() => openEditProofModal(r)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          <span>
                            {hasBukti
                              ? `Lihat / Edit (${r.bukti?.media?.length || 0} file)`
                              : "Tambah Bukti"}
                          </span>
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal Persetujuan & Upload Bukti Klaim */}
      <Modal
        open={Boolean(proofModal)}
        title={
          proofModal
            ? proofModal.mode === "approve"
              ? `Setujui Klaim — ${proofModal.item.hadiah_nama}`
              : `Bukti Klaim — ${proofModal.item.hadiah_nama}`
            : ""
        }
        onClose={() => setProofModal(null)}
        maxWidthClass="max-w-2xl"
      >
        {proofModal && (
          <div className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Penerima: {proofModal.item.nama} (@{proofModal.item.username})
              </div>
              <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                Hadiah: {proofModal.item.hadiah_nama} · {proofModal.item.poin} poin
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                Bukti / Catatan Penyerahan Teks (Opsional)
              </label>
              <textarea
                rows={3}
                value={proofModal.teks}
                onChange={(e) => setProofModal({ ...proofModal, teks: e.target.value })}
                placeholder="Contoh: Voucher pulsa telah dikirim via WhatsApp / Hadiah diserahkan di aula hari Senin"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Lampiran Bukti — Gambar, Video, atau File Dokumen (Opsional, maks 20 MB/file)
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadingFiles ? "Mengunggah..." : "Pilih Gambar / Video / File"}</span>
                  <input
                    type="file"
                    multiple
                    disabled={uploadingFiles}
                    accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar"
                    onChange={handleFileSelect}
                    className="sr-only"
                  />
                </label>
              </div>

              {proofModal.media.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {proofModal.media.map((m) => (
                    <div
                      key={m.id}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950"
                    >
                      {m.kind === "image" && (
                        <a href={m.url} target="_blank" rel="noreferrer" className="block bg-slate-100 dark:bg-slate-900">
                          <img
                            src={m.url}
                            alt={m.originalName}
                            className="h-36 w-full object-cover"
                          />
                        </a>
                      )}
                      {m.kind === "video" && (
                        <video controls className="h-36 w-full bg-black">
                          <source src={m.url} type={m.mimeType} />
                        </video>
                      )}
                      <div className="flex items-center justify-between gap-2 px-3 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {m.kind === "image" ? (
                            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          ) : m.kind === "video" ? (
                            <Film className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                          ) : (
                            <FileText className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          )}
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                              {m.originalName}
                            </div>
                            <div className="font-mono text-[11px] tabular-nums text-slate-500">
                              {formatBytes(m.size)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <a
                            href={m.url}
                            download={m.originalName}
                            title="Unduh lampiran"
                            className="rounded p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setProofModal((prev) =>
                                prev
                                  ? { ...prev, media: prev.media.filter((x) => x.id !== m.id) }
                                  : null,
                              )
                            }
                            title="Hapus lampiran"
                            className="rounded p-1 text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-300 py-5 text-center text-slate-500 dark:border-slate-700">
                  Belum ada file bukti terlampir (bersifat opsional).
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
              {proofModal.mode === "edit" && (
                <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={proofModal.kirimNotifUpdate}
                    onChange={(e) =>
                      setProofModal({ ...proofModal, kirimNotifUpdate: e.target.checked })
                    }
                  />
                  <span>Kirim ulang notifikasi pembaruan bukti ini via Telegram</span>
                </label>
              )}

              {(proofModal.mode === "approve" || proofModal.kirimNotifUpdate) && (
                <>
                  <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={proofModal.notifSemuaUser}
                      onChange={(e) =>
                        setProofModal({ ...proofModal, notifSemuaUser: e.target.checked })
                      }
                    />
                    <span>
                      Kirim notifikasi ke semua pengguna bot bahwa hadiah ini sudah diklaim
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={proofModal.kirimKeGrup}
                        onChange={(e) =>
                          setProofModal({ ...proofModal, kirimKeGrup: e.target.checked })
                        }
                      />
                      <span>Umumkan juga ke grup Telegram:</span>
                    </label>
                    {proofModal.kirimKeGrup && (
                      <select
                        value={proofModal.grupId}
                        onChange={(e) => setProofModal({ ...proofModal, grupId: e.target.value })}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={String(g.id)}>
                            {g.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setProofModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submittingProof || uploadingFiles}
                onClick={handleSubmitProofModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  {submittingProof
                    ? "Memproses..."
                    : proofModal.mode === "approve"
                      ? "Setujui Klaim & Kirim Notif"
                      : "Simpan Bukti Klaim"}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>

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
