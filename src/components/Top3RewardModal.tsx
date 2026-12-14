import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, RefreshCw, Send, Shuffle, Trophy } from "lucide-react";
import { apiFetch, formatDateWib } from "../lib/api";
import { Modal } from "./Modal";
import {
  TOP3_ANNOUNCEMENT_TEMPLATES,
  pickNextTop3TemplateForGroup,
  renderTop3Announcement,
  type Top3TemplateMeta,
} from "../../shared/top3Templates";
import type { BotGroup, Top3AwardRecord, Top3CandidateStudent } from "../types";

interface PreviewMatkulData {
  matkul: string;
  dosen: string;
  allowed: boolean;
  kelasKeys: string[];
  byKelas: Record<string, Top3CandidateStudent[]>;
  allStudents: Top3CandidateStudent[];
}

interface Top3PreviewResponse {
  ok: boolean;
  matkuls: PreviewMatkulData[];
  allowedMatkuls: string[];
  allStudents: Top3CandidateStudent[];
  groups: BotGroup[];
  templates: Top3TemplateMeta[];
  usedTemplateIdsByGroup: Record<string, string[]>;
  recentAwards: Top3AwardRecord[];
}

interface WinnerDraft {
  rank: 1 | 2 | 3;
  studentKey: string;
  nama: string;
  username: string | null;
  backup_id: string | null;
  chat_id: number | null;
  no_induk: string | null;
  kelas: string | null;
  rataRata: number | null;
  huruf: string | null;
  poin: string;
  alasan: string;
}

interface Top3RewardModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (msg: string, type?: "ok" | "err") => void;
  onSuccess: () => void;
  initialMatkul?: string;
  initialKelasKey?: string;
}

const DEFAULT_RANK_POINTS: Record<1 | 2 | 3, string> = {
  1: "50",
  2: "40",
  3: "30",
};

function makeWinnerFromCandidate(
  rank: 1 | 2 | 3,
  candidate: Top3CandidateStudent | undefined,
  matkulName: string,
  prevPoin?: string,
): WinnerDraft {
  return {
    rank,
    studentKey: candidate?.key || "",
    nama: candidate?.nama || "",
    username: candidate?.username ?? null,
    backup_id: candidate?.backup_id ?? null,
    chat_id: candidate?.chat_id ?? null,
    no_induk: candidate?.no_induk ?? null,
    kelas: candidate?.kelas ?? null,
    rataRata: candidate?.rataRata ?? null,
    huruf: candidate?.huruf ?? null,
    poin: prevPoin || DEFAULT_RANK_POINTS[rank],
    alasan: `Juara ${rank} Matkul ${matkulName || "-"}`,
  };
}

export function Top3RewardModal({
  open,
  onClose,
  onToast,
  onSuccess,
  initialMatkul,
  initialKelasKey,
}: Top3RewardModalProps) {
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState<Top3PreviewResponse | null>(null);

  const [selectedMatkul, setSelectedMatkul] = useState("");
  const [selectedKelas, setSelectedKelas] = useState("all");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(TOP3_ANNOUNCEMENT_TEMPLATES[0].id);
  const [messageText, setMessageText] = useState("");
  const [messageManuallyEdited, setMessageManuallyEdited] = useState(false);
  const [kirimDmPemenang, setKirimDmPemenang] = useState(true);
  const [verifiedChecked, setVerifiedChecked] = useState(false);
  const [winners, setWinners] = useState<WinnerDraft[]>([]);

  const allowedMatkuls = useMemo(
    () => (preview?.matkuls || []).filter((m) => m.allowed),
    [preview],
  );

  const activeMatkulObj = useMemo(
    () =>
      allowedMatkuls.find((m) => m.matkul.toLowerCase() === selectedMatkul.toLowerCase()) ||
      allowedMatkuls[0] ||
      null,
    [allowedMatkuls, selectedMatkul],
  );

  const matkulPoolStudents = useMemo(() => {
    if (!activeMatkulObj) return [];
    if (selectedKelas !== "all" && activeMatkulObj.byKelas[selectedKelas]) {
      return activeMatkulObj.byKelas[selectedKelas];
    }
    return activeMatkulObj.allStudents || [];
  }, [activeMatkulObj, selectedKelas]);

  const fallbackPoolStudents = useMemo(() => {
    const existingKeys = new Set(matkulPoolStudents.map((s) => s.key.toLowerCase()));
    return (preview?.allStudents || []).filter((s) => !existingKeys.has(s.key.toLowerCase()));
  }, [matkulPoolStudents, preview?.allStudents]);

  const allSelectableStudents = useMemo(
    () => [...matkulPoolStudents, ...fallbackPoolStudents],
    [matkulPoolStudents, fallbackPoolStudents],
  );

  const usedInSelectedGroup = useMemo(() => {
    if (!selectedGroupId || !preview?.usedTemplateIdsByGroup) return [];
    return preview.usedTemplateIdsByGroup[selectedGroupId] || [];
  }, [preview?.usedTemplateIdsByGroup, selectedGroupId]);

  const allTemplatesExhaustedInGroup = useMemo(() => {
    const usedSet = new Set(usedInSelectedGroup);
    return TOP3_ANNOUNCEMENT_TEMPLATES.every((t) => usedSet.has(t.id));
  }, [usedInSelectedGroup]);

  function applyAutoWinners(
    matkulName: string,
    pool: Top3CandidateStudent[],
    fallbackPool: Top3CandidateStudent[],
  ): WinnerDraft[] {
    const combined = [...pool, ...fallbackPool];
    return ([1, 2, 3] as const).map((rank, idx) =>
      makeWinnerFromCandidate(rank, combined[idx], matkulName),
    );
  }

  function rebuildMessage(
    tplId: string,
    matkulName: string,
    kelasKey: string,
    nextWinners: WinnerDraft[],
  ) {
    const kelasLabel = kelasKey === "all" ? "Semua Kelas" : kelasKey.toUpperCase();
    const rendered = renderTop3Announcement(tplId, {
      matkul: matkulName,
      kelasLabel,
      winners: nextWinners.map((w) => ({
        rank: w.rank,
        nama: w.nama || `Juara ${w.rank}`,
        poin: parseInt(w.poin, 10) || 0,
      })),
    });
    setMessageText(rendered);
  }

  async function loadPreview() {
    setLoading(true);
    try {
      const res = await apiFetch<Top3PreviewResponse>("/api/poin/top3-preview");
      setPreview(res);

      const allowed = res.matkuls.filter((m) => m.allowed);
      const preferredMatkul =
        (initialMatkul && allowed.find((m) => m.matkul.toLowerCase() === initialMatkul.toLowerCase())) ||
        allowed[0] ||
        null;
      const matkulName = preferredMatkul?.matkul || "";
      const kelasKey =
        initialKelasKey &&
        preferredMatkul &&
        preferredMatkul.kelasKeys.includes(initialKelasKey.toLowerCase())
          ? initialKelasKey.toLowerCase()
          : "all";

      setSelectedMatkul(matkulName);
      setSelectedKelas(kelasKey);

      const groupDefault =
        res.groups.find((g) =>
          kelasKey !== "all" ? (g.jurusan || "").toLowerCase().includes(kelasKey) : false,
        ) || res.groups[0];
      const gIdStr = groupDefault ? String(groupDefault.id) : "";
      setSelectedGroupId(gIdStr);

      const usedForG = gIdStr ? res.usedTemplateIdsByGroup[gIdStr] || [] : [];
      const nextTpl = pickNextTop3TemplateForGroup(usedForG).template.id;
      setSelectedTemplateId(nextTpl);

      const pool = preferredMatkul
        ? kelasKey !== "all" && preferredMatkul.byKelas[kelasKey]
          ? preferredMatkul.byKelas[kelasKey]
          : preferredMatkul.allStudents
        : [];
      const poolKeys = new Set(pool.map((s) => s.key.toLowerCase()));
      const extraPool = res.allStudents.filter((s) => !poolKeys.has(s.key.toLowerCase()));
      const nextWinners = applyAutoWinners(matkulName, pool, extraPool);
      setWinners(nextWinners);
      setMessageManuallyEdited(false);
      setVerifiedChecked(false);
      rebuildMessage(nextTpl, matkulName, kelasKey, nextWinners);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data Top 3 mata kuliah", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      loadPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleChangeMatkul(nextMatkulName: string) {
    setSelectedMatkul(nextMatkulName);
    const mObj = allowedMatkuls.find((m) => m.matkul === nextMatkulName) || null;
    const nextKelas = mObj && mObj.kelasKeys.includes(selectedKelas) ? selectedKelas : "all";
    setSelectedKelas(nextKelas);

    const pool = mObj
      ? nextKelas !== "all" && mObj.byKelas[nextKelas]
        ? mObj.byKelas[nextKelas]
        : mObj.allStudents
      : [];
    const poolKeys = new Set(pool.map((s) => s.key.toLowerCase()));
    const extraPool = (preview?.allStudents || []).filter((s) => !poolKeys.has(s.key.toLowerCase()));
    const nextWinners = applyAutoWinners(nextMatkulName, pool, extraPool);
    setWinners(nextWinners);
    setVerifiedChecked(false);
    if (!messageManuallyEdited) {
      rebuildMessage(selectedTemplateId, nextMatkulName, nextKelas, nextWinners);
    }
  }

  function handleChangeKelas(nextKelas: string) {
    setSelectedKelas(nextKelas);
    const pool = activeMatkulObj
      ? nextKelas !== "all" && activeMatkulObj.byKelas[nextKelas]
        ? activeMatkulObj.byKelas[nextKelas]
        : activeMatkulObj.allStudents
      : [];
    const poolKeys = new Set(pool.map((s) => s.key.toLowerCase()));
    const extraPool = (preview?.allStudents || []).filter((s) => !poolKeys.has(s.key.toLowerCase()));
    const nextWinners = applyAutoWinners(selectedMatkul, pool, extraPool);
    setWinners(nextWinners);
    setVerifiedChecked(false);
    if (!messageManuallyEdited) {
      rebuildMessage(selectedTemplateId, selectedMatkul, nextKelas, nextWinners);
    }
  }

  function handleChangeGroup(nextGroupId: string) {
    setSelectedGroupId(nextGroupId);
    const usedForG = preview?.usedTemplateIdsByGroup?.[nextGroupId] || [];
    const nextTpl = pickNextTop3TemplateForGroup(usedForG).template.id;
    setSelectedTemplateId(nextTpl);
    if (!messageManuallyEdited) {
      rebuildMessage(nextTpl, selectedMatkul, selectedKelas, winners);
    }
  }

  function handleSelectTemplate(nextTplId: string) {
    setSelectedTemplateId(nextTplId);
    setMessageManuallyEdited(false);
    rebuildMessage(nextTplId, selectedMatkul, selectedKelas, winners);
  }

  function handlePickRandomFreshTemplate() {
    const usedSet = new Set(usedInSelectedGroup);
    const pool = allTemplatesExhaustedInGroup
      ? TOP3_ANNOUNCEMENT_TEMPLATES
      : TOP3_ANNOUNCEMENT_TEMPLATES.filter((t) => !usedSet.has(t.id));
    const others = pool.filter((t) => t.id !== selectedTemplateId);
    const candidates = others.length ? others : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)] || TOP3_ANNOUNCEMENT_TEMPLATES[0];
    handleSelectTemplate(picked.id);
  }

  function updateWinner(rank: 1 | 2 | 3, patch: Partial<WinnerDraft>) {
    setWinners((prev) => {
      const next = prev.map((w) => (w.rank === rank ? { ...w, ...patch } : w));
      if (!messageManuallyEdited) {
        rebuildMessage(selectedTemplateId, selectedMatkul, selectedKelas, next);
      }
      return next;
    });
    setVerifiedChecked(false);
  }

  function handlePickStudentForRank(rank: 1 | 2 | 3, studentKey: string) {
    const found = allSelectableStudents.find((s) => s.key === studentKey);
    if (!found) return;
    const prevPoin = winners.find((w) => w.rank === rank)?.poin;
    const draft = makeWinnerFromCandidate(rank, found, selectedMatkul, prevPoin);
    updateWinner(rank, draft);
  }

  async function handleSubmit() {
    if (!selectedMatkul || !selectedGroupId || winners.length !== 3) {
      onToast("Lengkapi pilihan mata kuliah, grup tujuan, dan 3 pemenang.", "err");
      return;
    }
    if (!verifiedChecked) {
      onToast("Centang kotak verifikasi Juara 1–3 terlebih dahulu.", "err");
      return;
    }
    setSending(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        award: Top3AwardRecord;
        deliveredViaBotApi: boolean;
        broadcastError?: string | null;
      }>("/api/poin/top3-send", {
        method: "POST",
        body: JSON.stringify({
          matkul: selectedMatkul,
          kelasKey: selectedKelas,
          groupId: Number(selectedGroupId),
          templateId: selectedTemplateId,
          pesan: messageText,
          verified: true,
          kirimDmPemenang,
          winners: winners.map((w) => ({
            rank: w.rank,
            key: w.studentKey,
            nama: w.nama,
            username: w.username,
            backup_id: w.backup_id,
            chat_id: w.chat_id,
            no_induk: w.no_induk,
            kelas: w.kelas,
            rataRata: w.rataRata,
            huruf: w.huruf,
            poin: parseInt(w.poin, 10) || 0,
            alasan: w.alasan,
          })),
        }),
      });

      if (res.broadcastError) {
        onToast(`Poin Top 3 ditambahkan, namun broadcast grup ada kendala: ${res.broadcastError}`, "err");
      } else {
        onToast(
          `Poin Top 3 ${selectedMatkul} ditambahkan & pengumuman terkirim ke "${res.award.groupTitle}".`,
        );
      }
      onSuccess();
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim poin & pengumuman Top 3", "err");
    } finally {
      setSending(false);
    }
  }

  const duplicateWinners = useMemo(() => {
    const keys = winners.map((w) => w.studentKey).filter(Boolean);
    return new Set(keys).size !== keys.length;
  }, [winners]);

  const templateUsedAlready =
    !allTemplatesExhaustedInGroup && usedInSelectedGroup.includes(selectedTemplateId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Apresiasi Top 3 Mata Kuliah & Pengumuman Grup"
      maxWidthClass="max-w-4xl"
    >
      {loading && !preview ? (
        <div className="space-y-3 py-6">
          <div className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
          <div className="h-44 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
        </div>
      ) : allowedMatkuls.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">
          Belum ada mata kuliah dengan data nilai yang dapat Anda kelola. Tambahkan mata kuliah di menu Nilai terlebih dahulu.
        </div>
      ) : (
        <div className="space-y-5 text-xs">
          {/* 1. Pemilihan Matkul, Kelas & Grup Tujuan */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                Mata Kuliah
              </label>
              <select
                value={selectedMatkul}
                onChange={(e) => handleChangeMatkul(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {allowedMatkuls.map((m) => (
                  <option key={m.matkul} value={m.matkul}>
                    {m.matkul}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                Cakupan Kelas
              </label>
              <select
                value={selectedKelas}
                onChange={(e) => handleChangeKelas(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="all">Semua Kelas ({activeMatkulObj?.allStudents.length || 0} santri)</option>
                {(activeMatkulObj?.kelasKeys || []).map((k) => (
                  <option key={k} value={k}>
                    Kelas {k.toUpperCase()} ({activeMatkulObj?.byKelas[k]?.length || 0} santri)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                Grup Telegram Tujuan
              </label>
              <select
                value={selectedGroupId}
                onChange={(e) => handleChangeGroup(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {(preview?.groups || []).map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 2. Tabel Verifikasi Manual Top 3 */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <Trophy className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <span>Verifikasi &amp; Penyesuaian Manual Peringkat 1–3</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = applyAutoWinners(selectedMatkul, matkulPoolStudents, fallbackPoolStudents);
                  setWinners(next);
                  setVerifiedChecked(false);
                  if (!messageManuallyEdited) {
                    rebuildMessage(selectedTemplateId, selectedMatkul, selectedKelas, next);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Reset dari Rekap Nilai</span>
              </button>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {winners.map((w) => {
                const medal = w.rank === 1 ? "🥇 Juara 1" : w.rank === 2 ? "🥈 Juara 2" : "🥉 Juara 3";
                return (
                  <div
                    key={w.rank}
                    className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-12 sm:items-end"
                  >
                    <div className="sm:col-span-5">
                      <label className="mb-1 flex items-center justify-between font-semibold text-slate-800 dark:text-slate-200">
                        <span>{medal}</span>
                        <span className="font-mono font-normal tabular-nums text-slate-500 dark:text-slate-400">
                          {w.rataRata !== null ? `Nilai ${w.rataRata} (${w.huruf || "-"})` : "Manual"}
                        </span>
                      </label>
                      <select
                        value={w.studentKey}
                        onChange={(e) => handlePickStudentForRank(w.rank, e.target.value)}
                        aria-label={`Pilih santri untuk ${medal}`}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="">-- Pilih Santri --</option>
                        {matkulPoolStudents.length > 0 && (
                          <optgroup label={`Peserta ${selectedMatkul}`}>
                            {matkulPoolStudents.map((s) => (
                              <option key={`mk-${w.rank}-${s.key}`} value={s.key}>
                                {s.nama} — {s.rataRata ?? "Kosong"} ({s.huruf || "-"}) · {s.kelas}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {fallbackPoolStudents.length > 0 && (
                          <optgroup label="Santri Lain (Direktori)">
                            {fallbackPoolStudents.map((s) => (
                              <option key={`fb-${w.rank}-${s.key}`} value={s.key}>
                                {s.nama} {s.username ? `(@${s.username})` : ""}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                        Bonus Poin
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        value={w.poin}
                        onChange={(e) => updateWinner(w.rank, { poin: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-5">
                      <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                        Keterangan Riwayat Poin
                      </label>
                      <input
                        type="text"
                        value={w.alasan}
                        onChange={(e) => updateWinner(w.rank, { alasan: e.target.value })}
                        placeholder={`Juara ${w.rank} Matkul ${selectedMatkul}`}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {duplicateWinners && (
              <div className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Ada santri yang dipilih lebih dari satu kali. Pastikan Juara 1, 2, dan 3 adalah 3 orang berbeda.
              </div>
            )}
          </div>

          {/* 3. Template Variasi Per Grup & Pratinjau Pesan */}
          <div className="space-y-2.5 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Variasi Pesan Pengumuman Grup
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {allTemplatesExhaustedInGroup
                    ? "Semua 10 variasi sudah dipakai di grup ini — siklus variasi akan dimulai ulang."
                    : `Terpakai ${usedInSelectedGroup.length} dari ${TOP3_ANNOUNCEMENT_TEMPLATES.length} variasi di grup ini (grup lain bebas memakai variasi sama).`}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedTemplateId}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  aria-label="Pilih variasi template pengumuman"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {TOP3_ANNOUNCEMENT_TEMPLATES.map((t) => {
                    const isUsed = !allTemplatesExhaustedInGroup && usedInSelectedGroup.includes(t.id);
                    return (
                      <option key={t.id} value={t.id} disabled={isUsed}>
                        {t.label} — {t.vibe} {isUsed ? "(Sudah dipakai di grup ini)" : ""}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={handlePickRandomFreshTemplate}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  <span>Acak Variasi Baru</span>
                </button>
              </div>
            </div>

            {templateUsedAlready && (
              <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                Variasi ini sudah pernah dikirim ke grup yang sama. Silakan klik &quot;Acak Variasi Baru&quot; atau pilih variasi lain.
              </div>
            )}

            <textarea
              rows={10}
              value={messageText}
              onChange={(e) => {
                setMessageText(e.target.value);
                setMessageManuallyEdited(true);
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs leading-relaxed text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {messageManuallyEdited && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMessageManuallyEdited(false);
                    rebuildMessage(selectedTemplateId, selectedMatkul, selectedKelas, winners);
                  }}
                  className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  Sinkronkan ulang teks dari template &amp; daftar juara
                </button>
              </div>
            )}
          </div>

          {/* 4. Konfirmasi & DM */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <label className="flex cursor-pointer items-start gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={kirimDmPemenang}
                onChange={(e) => setKirimDmPemenang(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Kirim juga pesan ucapan pribadi &amp; rincian tambahan poin ke Telegram masing-masing juara
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-2 font-medium text-slate-900 dark:text-slate-100">
              <input
                type="checkbox"
                checked={verifiedChecked}
                onChange={(e) => setVerifiedChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Saya sudah memverifikasi kesesuaian Juara 1–3, nominal poin, keterangan, dan pesan pengumuman grup
              </span>
            </label>
          </div>

          {/* 5. Riwayat Apresiasi Top 3 Terbaru */}
          {preview?.recentAwards && preview.recentAwards.length > 0 && (
            <details className="rounded-lg border border-slate-200 dark:border-slate-800">
              <summary className="cursor-pointer px-4 py-2.5 font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/40">
                Riwayat Pengumuman Top 3 Terakhir ({preview.recentAwards.length})
              </summary>
              <div className="max-h-44 divide-y divide-slate-200 overflow-y-auto border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {preview.recentAwards.slice(0, 8).map((item) => (
                  <div key={item.id} className="px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-900 dark:text-slate-100">
                      <span>
                        {item.matkul} → {item.groupTitle}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                        {formatDateWib(item.sentAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-slate-600 dark:text-slate-400">
                      {item.winners.map((w) => `#${w.rank} ${w.nama} (+${w.poin})`).join(" · ")}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={sending || !verifiedChecked || duplicateWinners || templateUsedAlready}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {verifiedChecked ? <Send className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              <span>{sending ? "Mengirim..." : "Tambahkan Poin & Kirim Pengumuman"}</span>
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
