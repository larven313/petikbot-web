import { useEffect, useState, type ChangeEvent } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Film,
  Gift,
  ImageIcon,
  Paperclip,
  Pencil,
  Plus,
  Power,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { Modal } from "../Modal";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import type {
  BotGroup,
  HadiahItem,
  HadiahSkenario,
  KlaimBuktiMedia,
  KlaimItem,
  KlaimSkenarioDipilih,
  SessionUser,
} from "../../types";

interface KlaimHadiahViewProps {
  currentUser: SessionUser;
  isSuperAdmin: boolean;
  readOnly?: boolean;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

interface SantriHadiahItem extends HadiahItem {
  klaimSayaCount: number;
  klaimGlobalCount: number;
  sisaKuota: number | null;
}

interface SkenarioDraft {
  id: string;
  nama: string;
  deskripsi: string;
  opsiText: string;
  butuh_input: boolean;
  label_input: string;
  placeholder_input: string;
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

function formatSkenarioSummary(sk?: KlaimSkenarioDipilih | null): string {
  if (!sk) return "";
  return [sk.skenario_nama, sk.opsi_lanjutan, sk.detail_input].filter(Boolean).join(" · ");
}

function toDraftsFromGift(skenarios?: HadiahSkenario[]): SkenarioDraft[] {
  if (!skenarios?.length) return [];
  return skenarios.map((s, idx) => ({
    id: s.id || `sk_${idx + 1}`,
    nama: s.nama || "",
    deskripsi: s.deskripsi || "",
    opsiText: (s.opsi_lanjutan || []).join(", "),
    butuh_input: Boolean(s.butuh_input),
    label_input: s.label_input || "",
    placeholder_input: s.placeholder_input || "",
  }));
}

function draftsToPayload(drafts: SkenarioDraft[]): HadiahSkenario[] {
  return drafts
    .filter((d) => d.nama.trim())
    .map((d, idx) => {
      const opsi_lanjutan = d.opsiText
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      return {
        id: d.id || `sk_${idx + 1}`,
        nama: d.nama.trim(),
        ...(d.deskripsi.trim() ? { deskripsi: d.deskripsi.trim() } : {}),
        ...(opsi_lanjutan.length > 0 ? { opsi_lanjutan } : {}),
        ...(d.butuh_input
          ? {
              butuh_input: true,
              label_input: d.label_input.trim() || "Detail / Nomor Tujuan",
              ...(d.placeholder_input.trim() ? { placeholder_input: d.placeholder_input.trim() } : {}),
            }
          : {}),
      };
    });
}

export function KlaimHadiahView({
  currentUser,
  isSuperAdmin,
  readOnly = false,
  onToast,
  refreshTick,
}: KlaimHadiahViewProps) {
  const [pending, setPending] = useState<KlaimItem[]>([]);
  const [riwayat, setRiwayat] = useState<KlaimItem[]>([]);
  const [hadiah, setHadiah] = useState<HadiahItem[]>([]);
  const [groups, setGroups] = useState<BotGroup[]>([]);
  const [loading, setLoading] = useState(true);

  // Santri mode state
  const [myPoin, setMyPoin] = useState(0);
  const [poinPending, setPoinPending] = useState(0);
  const [poinTersedia, setPoinTersedia] = useState(0);
  const [santriHadiah, setSantriHadiah] = useState<SantriHadiahItem[]>([]);
  const [riwayatSaya, setRiwayatSaya] = useState<KlaimItem[]>([]);
  const [giftScenariosById, setGiftScenariosById] = useState<Record<string, HadiahSkenario[]>>({});
  const [feedItems, setFeedItems] = useState<KlaimItem[]>([]);
  const [claimModal, setClaimModal] = useState<{
    mode: "new" | "edit_pending";
    pendingKlaimId?: string;
    gift: { id: string; nama: string; poin: number; skenario?: HadiahSkenario[] };
    skenarioId: string;
    opsiLanjutan: string;
    detailInput: string;
  } | null>(null);
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [cancelingId, setCancelingId] = useState<string | null>(null);

  // Staff gift add/edit modal
  const [giftModalOpen, setGiftModalOpen] = useState(false);
  const [editingGiftId, setEditingGiftId] = useState<string | null>(null);
  const [showScenarioBuilder, setShowScenarioBuilder] = useState(false);
  const [form, setForm] = useState({
    nama: "",
    deskripsi: "",
    poin: "25",
    batas_tipe: "per_santri",
    batas: "1",
    batas_global: "",
  });
  const [skenarioDrafts, setSkenarioDrafts] = useState<SkenarioDraft[]>([]);
  const [savingGift, setSavingGift] = useState(false);

  // Staff reject & approval modals
  const [rejectModal, setRejectModal] = useState<{ item: KlaimItem; catatan: string } | null>(null);
  const [askingId, setAskingId] = useState<string | null>(null);
  const [proofModal, setProofModal] = useState<{
    mode: "approve" | "edit";
    item: KlaimItem;
    gift: HadiahItem | null;
    skenarioId: string;
    opsiLanjutan: string;
    detailInput: string;
    teks: string;
    media: KlaimBuktiMedia[];
    notifSemuaUser: boolean;
    kirimNotifUpdate: boolean;
    kirimKeGrup: boolean;
    grupId: string;
  } | null>(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      if (readOnly) {
        const [sRes, fRes] = await Promise.all([
          apiFetch<{
            ok: boolean;
            myPoin: number;
            poinPending?: number;
            poinTersedia?: number;
            hadiah: SantriHadiahItem[];
            riwayatSaya: KlaimItem[];
            giftScenariosById?: Record<string, HadiahSkenario[]>;
          }>("/api/klaim/santri"),
          apiFetch<{ ok: boolean; items: KlaimItem[] }>("/api/klaim/feed"),
        ]);
        const rawPoin = sRes.myPoin ?? 0;
        const pendingSum = sRes.poinPending ?? 0;
        setMyPoin(rawPoin);
        setPoinPending(pendingSum);
        setPoinTersedia(sRes.poinTersedia ?? Math.max(0, rawPoin - pendingSum));
        setSantriHadiah(sRes.hadiah || []);
        setRiwayatSaya(sRes.riwayatSaya || []);
        setGiftScenariosById(sRes.giftScenariosById || {});
        setFeedItems(fRes.items || []);
      } else {
        const [kRes, hRes] = await Promise.all([
          apiFetch<{
            ok: boolean;
            pending: KlaimItem[];
            riwayat: KlaimItem[];
            groups?: BotGroup[];
            hadiah?: HadiahItem[];
          }>("/api/klaim"),
          apiFetch<{ ok: boolean; items: HadiahItem[] }>("/api/hadiah"),
        ]);
        setPending(kRes.pending || []);
        setRiwayat(kRes.riwayat || []);
        setGroups(kRes.groups || []);
        setHadiah(hRes.items || kRes.hadiah || []);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data klaim", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick, readOnly]);

  function openCreateGiftModal() {
    setEditingGiftId(null);
    setForm({
      nama: "",
      deskripsi: "",
      poin: "25",
      batas_tipe: "per_santri",
      batas: "1",
      batas_global: "",
    });
    setSkenarioDrafts([]);
    setShowScenarioBuilder(false);
    setGiftModalOpen(true);
  }

  function openEditGiftModal(item: HadiahItem) {
    const drafts = toDraftsFromGift(item.skenario);
    setEditingGiftId(item.id);
    setForm({
      nama: item.nama,
      deskripsi: item.deskripsi || "",
      poin: String(item.poin),
      batas_tipe: item.batas_tipe,
      batas: String(item.batas),
      batas_global: item.batas_global ? String(item.batas_global) : "",
    });
    setSkenarioDrafts(drafts);
    setShowScenarioBuilder(drafts.length > 0);
    setGiftModalOpen(true);
  }

  function applyCashTransferExample() {
    setShowScenarioBuilder(true);
    setSkenarioDrafts([
      {
        id: "cash",
        nama: "Cash (Tunai)",
        deskripsi: "Pengambilan uang tunai langsung melalui admin/bendahara.",
        opsiText: "",
        butuh_input: false,
        label_input: "",
        placeholder_input: "",
      },
      {
        id: "non_tunai",
        nama: "Non-Tunai (E-Wallet / Transfer)",
        deskripsi: "Transfer saldo ke e-wallet santri.",
        opsiText: "ShopeePay, OVO, GoPay, DANA",
        butuh_input: true,
        label_input: "Nomor HP / Akun & Atas Nama",
        placeholder_input: "Contoh: 081234567890 a.n. Ibnu Azka",
      },
    ]);
  }

  function addEmptySkenarioDraft() {
    setShowScenarioBuilder(true);
    setSkenarioDrafts((prev) => [
      ...prev,
      {
        id: `sk_${Date.now().toString().slice(-4)}_${prev.length + 1}`,
        nama: "",
        deskripsi: "",
        opsiText: "",
        butuh_input: false,
        label_input: "",
        placeholder_input: "",
      },
    ]);
  }

  async function handleSaveGift() {
    setSavingGift(true);
    try {
      const skenarioPayload = draftsToPayload(skenarioDrafts);
      const body = {
        ...form,
        skenario: skenarioPayload,
      };
      if (editingGiftId) {
        await apiFetch(`/api/hadiah/${encodeURIComponent(editingGiftId)}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
        onToast("Data & skenario hadiah berhasil diperbarui.");
      } else {
        await apiFetch("/api/hadiah", {
          method: "POST",
          body: JSON.stringify(body),
        });
        onToast("Hadiah baru ditambahkan ke katalog.");
      }
      setGiftModalOpen(false);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan hadiah", "err");
    } finally {
      setSavingGift(false);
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

  function openClaimModal(gift: SantriHadiahItem) {
    const firstSk = gift.skenario?.[0];
    setClaimModal({
      mode: "new",
      gift: { id: gift.id, nama: gift.nama, poin: gift.poin, skenario: gift.skenario },
      skenarioId: firstSk?.id || "",
      opsiLanjutan: firstSk?.opsi_lanjutan?.[0] || "",
      detailInput: "",
    });
  }

  function openEditPendingScenarioModal(item: KlaimItem, skList: HadiahSkenario[]) {
    const chosenId = item.skenario?.skenario_id || skList[0]?.id || "";
    const chosenSk = skList.find((s) => s.id === chosenId) || skList[0];
    setClaimModal({
      mode: "edit_pending",
      pendingKlaimId: item.id,
      gift: { id: item.hadiah_id, nama: item.hadiah_nama, poin: item.poin, skenario: skList },
      skenarioId: chosenSk?.id || "",
      opsiLanjutan: item.skenario?.opsi_lanjutan || chosenSk?.opsi_lanjutan?.[0] || "",
      detailInput: item.skenario?.detail_input || "",
    });
  }

  async function handleSubmitSantriClaim() {
    if (!claimModal) return;
    const { mode, pendingKlaimId, gift, skenarioId, opsiLanjutan, detailInput } = claimModal;
    const chosenSk = gift.skenario?.find((s) => s.id === skenarioId);

    if (gift.skenario && gift.skenario.length > 0) {
      if (!chosenSk) {
        onToast("Pilih salah satu metode / skenario klaim terlebih dahulu.", "err");
        return;
      }
      if (chosenSk.opsi_lanjutan?.length && !opsiLanjutan) {
        onToast(`Pilih salah satu opsi untuk ${chosenSk.nama}.`, "err");
        return;
      }
      if (chosenSk.butuh_input && !detailInput.trim()) {
        onToast(`Isi kolom "${chosenSk.label_input || "Detail tujuan"}" terlebih dahulu.`, "err");
        return;
      }
    }

    const skenarioPayload: KlaimSkenarioDipilih | undefined =
      gift.skenario && gift.skenario.length > 0 && chosenSk
        ? {
            skenario_id: chosenSk.id,
            skenario_nama: chosenSk.nama,
            opsi_lanjutan: chosenSk.opsi_lanjutan?.length ? opsiLanjutan : null,
            detail_input: chosenSk.butuh_input ? detailInput.trim() : null,
            diisiOleh: "web_santri",
            diisiAt: Date.now(),
          }
        : undefined;

    const isSandbox = Boolean(currentUser.isPreviewMode || currentUser.isTesterSandbox);
    if (isSandbox) {
      if (mode === "edit_pending" && pendingKlaimId) {
        setRiwayatSaya((prev) =>
          prev.map((row) =>
            row.id === pendingKlaimId ? { ...row, skenario: skenarioPayload || null } : row,
          ),
        );
        onToast("Simulasi perubahan metode klaim diterapkan (mode pratinjau baca-saja).");
      } else {
        const simItem: KlaimItem = {
          id: `sim_${Date.now()}`,
          username: currentUser.username,
          nama: `${currentUser.displayName} (Simulasi)`,
          hadiah_id: gift.id,
          hadiah_nama: gift.nama,
          poin: gift.poin,
          status: "pending",
          at: Date.now(),
          ...(skenarioPayload ? { skenario: skenarioPayload } : {}),
        };
        setRiwayatSaya((prev) => [simItem, ...prev]);
        setPoinPending((prev) => prev + gift.poin);
        setPoinTersedia((prev) => Math.max(0, prev - gift.poin));
        onToast(`Simulasi pengajuan klaim "${gift.nama}" berhasil (mode pratinjau — tidak mengubah data asli).`);
      }
      setClaimModal(null);
      return;
    }

    setSubmittingClaim(true);
    try {
      if (mode === "edit_pending" && pendingKlaimId) {
        await apiFetch(`/api/klaim/${encodeURIComponent(pendingKlaimId)}/skenario-saya`, {
          method: "PUT",
          body: JSON.stringify({ skenario: skenarioPayload }),
        });
        onToast(`Metode klaim untuk "${gift.nama}" berhasil diperbarui.`);
      } else {
        await apiFetch("/api/klaim/ajukan", {
          method: "POST",
          body: JSON.stringify({
            hadiah_id: gift.id,
            ...(skenarioPayload ? { skenario: skenarioPayload } : {}),
          }),
        });
        onToast(`Pengajuan klaim "${gift.nama}" berhasil dikirim ke admin.`);
      }
      setClaimModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memproses klaim", "err");
    } finally {
      setSubmittingClaim(false);
    }
  }

  async function handleCancelMyClaim(item: KlaimItem) {
    const isSandbox = Boolean(currentUser.isPreviewMode || currentUser.isTesterSandbox);
    if (isSandbox) {
      setRiwayatSaya((prev) => prev.filter((x) => x.id !== item.id));
      setPoinPending((prev) => Math.max(0, prev - item.poin));
      setPoinTersedia((prev) => Math.min(myPoin, prev + item.poin));
      onToast("Simulasi pembatalan klaim diterapkan (mode pratinjau).");
      return;
    }

    setCancelingId(item.id);
    try {
      await apiFetch(`/api/klaim/${encodeURIComponent(item.id)}/batalkan`, { method: "POST" });
      onToast(`Pengajuan klaim "${item.hadiah_nama}" dibatalkan.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membatalkan klaim", "err");
    } finally {
      setCancelingId(null);
    }
  }

  async function handleAskScenarioTelegram(item: KlaimItem) {
    setAskingId(item.id);
    try {
      const res = await apiFetch<{ ok: boolean; viaBotApi: boolean }>(
        `/api/klaim/${encodeURIComponent(item.id)}/tanya-skenario`,
        { method: "POST" },
      );
      onToast(
        res.viaBotApi
          ? `Pilihan skenario dikirim ke Telegram ${item.nama}.`
          : `Pesan pilihan skenario masuk ke outbox Telegram untuk ${item.nama}.`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim pilihan ke Telegram", "err");
    } finally {
      setAskingId(null);
    }
  }

  function openApproveModal(item: KlaimItem) {
    const gift = hadiah.find((h) => h.id === item.hadiah_id) || null;
    setProofModal({
      mode: "approve",
      item,
      gift,
      skenarioId: item.skenario?.skenario_id || "",
      opsiLanjutan: item.skenario?.opsi_lanjutan || "",
      detailInput: item.skenario?.detail_input || "",
      teks: "",
      media: [],
      notifSemuaUser: true,
      kirimNotifUpdate: true,
      kirimKeGrup: false,
      grupId: groups[0] ? String(groups[0].id) : "",
    });
  }

  function openEditProofModal(item: KlaimItem) {
    const gift = hadiah.find((h) => h.id === item.hadiah_id) || null;
    setProofModal({
      mode: "edit",
      item,
      gift,
      skenarioId: item.skenario?.skenario_id || "",
      opsiLanjutan: item.skenario?.opsi_lanjutan || "",
      detailInput: item.skenario?.detail_input || "",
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

      let skenarioPayload: Record<string, unknown> | undefined;
      if (proofModal.mode === "approve" && proofModal.gift?.skenario?.length) {
        if (proofModal.skenarioId) {
          const matched = proofModal.gift.skenario.find((s) => s.id === proofModal.skenarioId);
          skenarioPayload = {
            skenario_id: proofModal.skenarioId,
            skenario_nama: matched?.nama || proofModal.item.skenario?.skenario_nama || proofModal.skenarioId,
            opsi_lanjutan: proofModal.opsiLanjutan.trim() || null,
            detail_input: proofModal.detailInput.trim() || null,
          };
        }
      }

      if (proofModal.mode === "approve") {
        const res = await apiFetch<{ ok: boolean; sisaPoin: number; notifiedUsersCount: number }>(
          `/api/klaim/${encodeURIComponent(proofModal.item.id)}/setuju`,
          {
            method: "POST",
            body: JSON.stringify({
              ...(skenarioPayload ? { skenario: skenarioPayload } : {}),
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

  if (loading && !hadiah.length && !santriHadiah.length) {
    return (
      <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  /* ── VIEW SANTRI / PREVIEW SANTRI ── */
  if (readOnly) {
    const isSandbox = Boolean(currentUser.isPreviewMode || currentUser.isTesterSandbox);
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Poin Tersedia untuk Klaim
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {poinTersedia}
              </span>
              {poinPending > 0 && (
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  (Total {myPoin})
                </span>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {poinPending > 0
                ? `${poinPending} poin sedang menunggu persetujuan admin`
                : "Siap ditukarkan langsung dengan hadiah aktif di bawah"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Hadiah Aktif</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {santriHadiah.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {santriHadiah.filter((h) => poinTersedia >= h.poin && (h.sisaKuota === null || h.sisaKuota > 0)).length} dapat langsung diklaim sekarang
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Riwayat Klaim Saya</div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {riwayatSaya.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {riwayatSaya.filter((r) => r.status === "pending").length} menunggu persetujuan admin
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Katalog Hadiah Tersedia
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih hadiah yang ingin kamu tukar langsung lewat web
                </p>
              </div>
              <Gift className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {santriHadiah.length ? (
                santriHadiah.map((h) => {
                  const cukupPoin = poinTersedia >= h.poin;
                  const kuotaHabis = h.sisaKuota !== null && h.sisaKuota <= 0;
                  const disabled = !cukupPoin || kuotaHabis;
                  return (
                    <div key={h.id} className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {h.nama}
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {h.poin} poin
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {h.deskripsi || "Penukaran poin santri"} · Sisa kuota:{" "}
                          <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                            {h.sisaKuota ?? "∞"}
                          </span>
                          {h.klaimSayaCount > 0 && ` · Kamu sudah klaim ${h.klaimSayaCount}x`}
                        </div>
                        {h.skenario && h.skenario.length > 0 && (
                          <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                            Pilihan metode: {h.skenario.map((s) => s.nama).join(" · ")}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => openClaimModal(h)}
                        title={
                          kuotaHabis
                            ? "Kuota klaim habis"
                            : !cukupPoin
                              ? `Butuh ${h.poin} poin (poin tersedia ${poinTersedia})`
                              : isSandbox
                                ? `Simulasikan klaim ${h.nama}`
                                : `Ajukan klaim ${h.nama}`
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-400 whitespace-nowrap shrink-0"
                      >
                        <span>
                          {kuotaHabis
                            ? "Kuota Habis"
                            : !cukupPoin
                              ? "Poin Kurang"
                              : isSandbox
                                ? "Simulasi Klaim"
                                : "Ajukan Klaim"}
                        </span>
                      </button>
                    </div>
                  );
                })
              ) : (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  Belum ada hadiah yang aktif saat ini.
                </div>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pengajuan &amp; Riwayat Klaim Saya ({riwayatSaya.length})
              </h2>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {riwayatSaya.length ? (
                riwayatSaya.map((r) => {
                  const skOptions = giftScenariosById[r.hadiah_id] || [];
                  return (
                    <div key={r.id} className="px-5 py-3.5 text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {r.hadiah_nama}{" "}
                          <span className="font-mono font-normal tabular-nums text-slate-500">
                            (-{r.poin} poin)
                          </span>
                        </span>
                        <span
                          className={
                            r.status === "disetujui"
                              ? "font-semibold text-emerald-700 dark:text-emerald-400"
                              : r.status === "ditolak"
                                ? "font-semibold text-rose-700 dark:text-rose-400"
                                : "font-semibold text-amber-700 dark:text-amber-400"
                          }
                        >
                          {r.status}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
                        {formatDateWib(r.at)}
                        {r.diproseOleh ? ` · diproses @${r.diproseOleh}` : ""}
                      </div>
                      {r.skenario && (
                        <div className="mt-1 text-slate-600 dark:text-slate-300">
                          Metode: <span className="font-medium">{formatSkenarioSummary(r.skenario)}</span>
                        </div>
                      )}
                      {r.status === "pending" && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {skOptions.length > 0 && (
                            <button
                              type="button"
                              onClick={() => openEditPendingScenarioModal(r, skOptions)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>{r.skenario ? "Ubah Metode" : "Pilih Metode"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={cancelingId === r.id}
                            onClick={() => handleCancelMyClaim(r)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
                          >
                            <X className="h-3 w-3" />
                            <span>{cancelingId === r.id ? "Membatalkan..." : "Batalkan Klaim"}</span>
                          </button>
                        </div>
                      )}
                      {r.catatan && (
                        <div className="mt-1 text-rose-600 dark:text-rose-400">Catatan: {r.catatan}</div>
                      )}
                      {r.bukti?.teks && (
                        <div className="mt-1 text-slate-600 dark:text-slate-300">Bukti: {r.bukti.teks}</div>
                      )}
                      {r.bukti?.media && r.bukti.media.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {r.bukti.media.map((m) => (
                            <a
                              key={m.id}
                              href={m.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                            >
                              <Download className="h-3 w-3" />
                              <span>{m.originalName}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  Kamu belum pernah mengajukan klaim hadiah.
                </div>
              )}
            </div>
          </section>
        </div>

        {feedItems.length > 0 && (
          <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Papan Klaim Disetujui Terbaru
              </h3>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {feedItems.slice(0, 8).map((k) => {
                const isSelf = isCurrentUserRecord(currentUser, k);
                return (
                  <div key={k.id} className={`px-5 py-3 text-xs ${isSelf ? SELF_ROW_CLASS : ""}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-slate-800 dark:text-slate-200">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{k.nama}</span>
                        {isSelf && <SelfMark />} mengklaim{" "}
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {k.hadiah_nama}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {formatDateWib(k.diproseAt || k.at)}
                      </span>
                    </div>
                    {k.skenario && (
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Metode: {formatSkenarioSummary(k.skenario)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Modal Ajukan Klaim Santri / Edit Metode Klaim Pending */}
        <Modal
          open={Boolean(claimModal)}
          title={
            claimModal
              ? claimModal.mode === "edit_pending"
                ? `Ubah Metode Klaim — ${claimModal.gift.nama}`
                : `Ajukan Klaim — ${claimModal.gift.nama}`
              : ""
          }
          onClose={() => setClaimModal(null)}
        >
          {claimModal && (() => {
            const skList = claimModal.gift.skenario || [];
            const selectedSk = skList.find((s) => s.id === claimModal.skenarioId);
            return (
              <div className="space-y-4 text-xs">
                {isSandbox && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Mode Pratinjau Baca-Saja: Anda dapat menguji alur pengajuan klaim &amp; skenario di bawah secara simulasi tanpa mengubah data santri asli.
                  </div>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {claimModal.gift.nama}
                  </div>
                  <div className="mt-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    Biaya: {claimModal.gift.poin} poin · Poin tersedia: {poinTersedia} poin
                  </div>
                </div>

                {skList.length > 0 ? (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        Pilih Metode / Skenario Pengambilan
                      </div>
                      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                        {skList.map((sk) => {
                          const active = claimModal.skenarioId === sk.id;
                          return (
                            <label
                              key={sk.id}
                              className={`flex cursor-pointer items-start gap-2.5 px-3.5 py-2.5 ${
                                active ? "bg-emerald-50/60 dark:bg-emerald-950/20" : ""
                              }`}
                            >
                              <input
                                type="radio"
                                name="santri_skenario"
                                checked={active}
                                onChange={() =>
                                  setClaimModal({
                                    ...claimModal,
                                    skenarioId: sk.id,
                                    opsiLanjutan: sk.opsi_lanjutan?.[0] || "",
                                    detailInput: "",
                                  })
                                }
                                className="mt-0.5"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {sk.nama}
                                </div>
                                {sk.deskripsi && (
                                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                                    {sk.deskripsi}
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {selectedSk?.opsi_lanjutan && selectedSk.opsi_lanjutan.length > 0 && (
                      <div>
                        <label className="mb-1.5 block font-semibold text-slate-800 dark:text-slate-200">
                          Pilih Channel / Opsi ({selectedSk.nama})
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {selectedSk.opsi_lanjutan.map((opt) => {
                            const selected = claimModal.opsiLanjutan === opt;
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setClaimModal({ ...claimModal, opsiLanjutan: opt })}
                                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                                  selected
                                    ? "border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300"
                                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                                }`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {selectedSk?.butuh_input && (
                      <div>
                        <label className="mb-1 block font-semibold text-slate-800 dark:text-slate-200">
                          {selectedSk.label_input || "Detail / Nomor Tujuan"}
                        </label>
                        <input
                          type="text"
                          value={claimModal.detailInput}
                          onChange={(e) => setClaimModal({ ...claimModal, detailInput: e.target.value })}
                          placeholder={selectedSk.placeholder_input || "Masukkan detail tujuan klaim"}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-600 dark:text-slate-300">
                    Hadiah ini tidak memiliki pilihan skenario khusus. Kirim pengajuan klaim sekarang? Poin akan dipotong setelah disetujui oleh admin.
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setClaimModal(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={submittingClaim}
                    onClick={handleSubmitSantriClaim}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      {submittingClaim
                        ? "Mengirim..."
                        : claimModal.mode === "edit_pending"
                          ? "Simpan Metode Klaim"
                          : isSandbox
                            ? "Simulasikan Pengajuan Klaim"
                            : "Kirim Pengajuan Klaim"}
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}
        </Modal>
      </div>
    );
  }

  /* ── VIEW STAFF (ADMIN / DOSEN) ── */
  const hadiahById = new Map(hadiah.map((h) => [h.id, h]));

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
                const giftDef = hadiahById.get(item.hadiah_id);
                const giftHasScenarios = Boolean(giftDef?.skenario && giftDef.skenario.length > 0);
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center ${
                      isSelf ? SELF_ROW_CLASS : ""
                    }`}
                  >
                    <div className="min-w-0">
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

                      {item.skenario ? (
                        <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                          Metode:{" "}
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatSkenarioSummary(item.skenario)}
                          </span>
                        </div>
                      ) : giftHasScenarios ? (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
                          <span>Santri belum memilih skenario ({giftDef?.skenario?.map((s) => s.nama).join(" / ")})</span>
                          <button
                            type="button"
                            disabled={askingId === item.id}
                            onClick={() => handleAskScenarioTelegram(item)}
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300 whitespace-nowrap"
                          >
                            <Send className="h-3 w-3" />
                            <span>{askingId === item.id ? "Mengirim..." : "Tanya ke Telegram"}</span>
                          </button>
                        </div>
                      ) : null}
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
                onClick={openCreateGiftModal}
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
                <div className="min-w-0">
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
                    {h.skenario && h.skenario.length > 0 && (
                      <span className="text-slate-600 dark:text-slate-300">
                        {" "}· {h.skenario.length} skenario ({h.skenario.map((s) => s.nama).join(" / ")})
                      </span>
                    )}
                  </div>
                </div>
                {isSuperAdmin && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditGiftModal(h)}
                      title="Edit hadiah & atur skenario"
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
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
                <th className="px-4 py-2.5 font-medium">Hadiah &amp; Skenario</th>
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
                      {r.skenario && (
                        <div className="mt-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          Metode: {formatSkenarioSummary(r.skenario)}
                        </div>
                      )}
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
        {proofModal && (() => {
          const giftSkenarios = proofModal.gift?.skenario || [];
          const activeSk = giftSkenarios.find((s) => s.id === proofModal.skenarioId);
          return (
            <div className="space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Penerima: {proofModal.item.nama} (@{proofModal.item.username})
                </div>
                <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                  Hadiah: {proofModal.item.hadiah_nama} · {proofModal.item.poin} poin
                </div>
                {proofModal.mode === "edit" && proofModal.item.skenario && (
                  <div className="mt-1 font-medium text-emerald-700 dark:text-emerald-400">
                    Metode klaim: {formatSkenarioSummary(proofModal.item.skenario)}
                  </div>
                )}
              </div>

              {proofModal.mode === "approve" && giftSkenarios.length > 0 && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    Skenario / Metode Klaim (Opsional / Verifikasi Pilihan Santri)
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-slate-600 dark:text-slate-400">
                        Metode Dipilih
                      </label>
                      <select
                        value={proofModal.skenarioId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const nextSk = giftSkenarios.find((s) => s.id === nextId);
                          setProofModal({
                            ...proofModal,
                            skenarioId: nextId,
                            opsiLanjutan: nextSk?.opsi_lanjutan?.[0] || "",
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        <option value="">-- Tanpa keterangan skenario --</option>
                        {giftSkenarios.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nama}
                          </option>
                        ))}
                      </select>
                    </div>

                    {activeSk?.opsi_lanjutan && activeSk.opsi_lanjutan.length > 0 && (
                      <div>
                        <label className="mb-1 block text-slate-600 dark:text-slate-400">
                          Channel / Opsi Lanjutan
                        </label>
                        <select
                          value={proofModal.opsiLanjutan}
                          onChange={(e) => setProofModal({ ...proofModal, opsiLanjutan: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                        >
                          <option value="">-- Pilih channel --</option>
                          {activeSk.opsi_lanjutan.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {(activeSk?.butuh_input || proofModal.detailInput) && (
                    <div>
                      <label className="mb-1 block text-slate-600 dark:text-slate-400">
                        {activeSk?.label_input || "Detail Tujuan / Nomor Akun"}
                      </label>
                      <input
                        type="text"
                        value={proofModal.detailInput}
                        onChange={(e) => setProofModal({ ...proofModal, detailInput: e.target.value })}
                        placeholder={activeSk?.placeholder_input || "Contoh: 0812xxx a.n. Santri"}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  Bukti / Catatan Penyerahan Teks (Opsional)
                </label>
                <textarea
                  rows={3}
                  value={proofModal.teks}
                  onChange={(e) => setProofModal({ ...proofModal, teks: e.target.value })}
                  placeholder="Contoh: Transfer ShopeePay 20rb berhasil dikirim / Hadiah tunai diserahkan langsung"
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
          );
        })()}
      </Modal>

      {/* Modal Tambah / Edit Hadiah (+ Builder Skenario Opsional) */}
      <Modal
        open={giftModalOpen}
        title={editingGiftId ? "Edit Hadiah & Atur Skenario" : "Tambah Hadiah Baru"}
        onClose={() => setGiftModalOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-sm">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Nama Hadiah
            </label>
            <input
              type="text"
              value={form.nama}
              onChange={(e) => setForm({ ...form, nama: e.target.value })}
              placeholder="Contoh: Uang Tunai 20.000 atau Susu Indomilk"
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

          {/* Builder Skenario Opsional (Default kosong) */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => setShowScenarioBuilder((v) => !v)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs"
            >
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Skenario Pilihan Klaim (Opsional — Default: Tanpa Skenario)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {skenarioDrafts.length > 0
                    ? `${skenarioDrafts.length} skenario aktif untuk hadiah ini`
                    : "Kosongkan bila hadiah diklaim langsung tanpa pilihan metode (seperti Cash/E-Wallet)."}
                </div>
              </div>
              {showScenarioBuilder ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              )}
            </button>

            {showScenarioBuilder && (
              <div className="space-y-3 border-t border-slate-200 px-3.5 py-3 text-xs dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={addEmptySkenarioDraft}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Tambah Skenario</span>
                  </button>
                  <button
                    type="button"
                    onClick={applyCashTransferExample}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <span>Terapkan Contoh: Cash / Non-Tunai E-Wallet</span>
                  </button>
                  {skenarioDrafts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSkenarioDrafts([])}
                      className="ml-auto text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-400"
                    >
                      Hapus Semua Skenario
                    </button>
                  )}
                </div>

                {skenarioDrafts.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Belum ada skenario. Santri akan langsung mengajukan klaim tanpa pilihan metode tambahan.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                    {skenarioDrafts.map((sk, idx) => (
                      <div key={sk.id} className="space-y-2.5 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-500">
                            Skenario #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSkenarioDrafts((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline dark:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Hapus</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Nama Skenario
                            </label>
                            <input
                              type="text"
                              value={sk.nama}
                              onChange={(e) =>
                                setSkenarioDrafts((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, nama: e.target.value } : row)),
                                )
                              }
                              placeholder="Contoh: Cash / Non-Tunai"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                              Deskripsi Singkat (Opsional)
                            </label>
                            <input
                              type="text"
                              value={sk.deskripsi}
                              onChange={(e) =>
                                setSkenarioDrafts((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, deskripsi: e.target.value } : row,
                                  ),
                                )
                              }
                              placeholder="Penjelasan metode ini"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Opsi Lanjutan / Channel (pisahkan dengan koma, opsional)
                          </label>
                          <input
                            type="text"
                            value={sk.opsiText}
                            onChange={(e) =>
                              setSkenarioDrafts((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, opsiText: e.target.value } : row)),
                              )
                            }
                            placeholder="Contoh: ShopeePay, OVO, GoPay, DANA"
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>

                        <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={sk.butuh_input}
                            onChange={(e) =>
                              setSkenarioDrafts((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, butuh_input: e.target.checked } : row,
                                ),
                              )
                            }
                          />
                          <span>Minta santri mengisi detail tambahan (mis. nomor HP e-wallet / rekening)</span>
                        </label>

                        {sk.butuh_input && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Label Kolom Input
                              </label>
                              <input
                                type="text"
                                value={sk.label_input}
                                onChange={(e) =>
                                  setSkenarioDrafts((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, label_input: e.target.value } : row,
                                    ),
                                  )
                                }
                                placeholder="Nomor HP / Rekening & Atas Nama"
                                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Placeholder (Opsional)
                              </label>
                              <input
                                type="text"
                                value={sk.placeholder_input}
                                onChange={(e) =>
                                  setSkenarioDrafts((prev) =>
                                    prev.map((row, i) =>
                                      i === idx ? { ...row, placeholder_input: e.target.value } : row,
                                    ),
                                  )
                                }
                                placeholder="Contoh: 0812xxx a.n. Nama"
                                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setGiftModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={savingGift}
              onClick={handleSaveGift}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {savingGift ? "Menyimpan..." : editingGiftId ? "Simpan Perubahan" : "Simpan Hadiah"}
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
