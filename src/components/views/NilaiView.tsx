import { useEffect, useState } from "react";
import {
  Crosshair,
  FileSpreadsheet,
  Link2,
  MessageSquare,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Trophy,
  Upload,
  Users,
} from "lucide-react";
import { apiFetch } from "../../lib/api";
import { isCurrentUserRecord, scrollToMarkedElement } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { Modal } from "../Modal";
import { CsvImportModal } from "../CsvImportModal";
import { GoogleSheetSyncModal } from "../GoogleSheetSyncModal";
import { Top3RewardModal } from "../Top3RewardModal";
import type { BobotNilaiMatkul, MatkulNilai, NilaiSheetSource, SantriNilai, SessionUser } from "../../types";

function scoreToHuruf(avg: number | null): string {
  if (avg === null || isNaN(avg)) return "-";
  if (avg >= 85) return "A";
  if (avg >= 80) return "A-";
  if (avg >= 75) return "B+";
  if (avg >= 70) return "B";
  if (avg >= 65) return "B-";
  if (avg >= 60) return "C+";
  if (avg >= 55) return "C";
  if (avg >= 50) return "C-";
  if (avg >= 40) return "D";
  return "E";
}

function getSantriTugasNumericList(s: SantriNilai): number[] {
  const nums: number[] = [];
  for (const v of Object.values(s.nilai_pertemuan || {})) {
    if (v?.nilai !== null && v?.nilai !== undefined && !isNaN(Number(v.nilai))) {
      nums.push(Number(v.nilai));
    }
  }
  return nums;
}

function getMergedUjianMap(s: SantriNilai): Record<string, number | null | undefined> {
  const u = s.ujian || {};
  return {
    ...u,
    uts_quiz: s.uts_quiz ?? u.uts_quiz ?? null,
    uts_praktik: s.uts_praktik ?? u.uts_praktik ?? null,
    uas_quiz: s.uas_quiz ?? u.uas_quiz ?? null,
    uas_praktik: s.uas_praktik ?? u.uas_praktik ?? null,
  };
}

function getSantriTugasSubtotal(s: SantriNilai, bulatkan?: boolean): number | null {
  const nums = getSantriTugasNumericList(s);
  if (!nums.length) return null;
  const raw = nums.reduce((a, b) => a + b, 0) / nums.length;
  return bulatkan ? Math.round(raw) : Math.round((raw + Number.EPSILON) * 100) / 100;
}

function getSantriUjianAvgDisplay(s: SantriNilai): number | null {
  const merged = getMergedUjianMap(s);
  const vals = Object.values(merged).filter(
    (x): x is number => x !== null && x !== undefined && !isNaN(Number(x)),
  );
  if (!vals.length) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length + Number.EPSILON) * 100) / 100;
}

function previewSantriWeightedScore(s: SantriNilai, bobot: BobotNilaiMatkul): number | null {
  const nums = getSantriTugasNumericList(s);
  const merged = getMergedUjianMap(s);
  const extra = Object.values(merged).filter(
    (x): x is number => x !== null && x !== undefined && !isNaN(Number(x)),
  );

  if (bobot.mode === "rata_rata_semua") {
    const all = [...nums, ...extra];
    if (!all.length) return null;
    return Math.round(all.reduce((a, b) => a + b, 0) / all.length);
  }

  const rawTugasAvg = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  const tugasScore =
    rawTugasAvg !== null ? (bobot.bulatkanTugas ? Math.round(rawTugasAvg) : rawTugasAvg) : null;
  const dec = Math.max(0, Math.min(2, bobot.desimal ?? 2));
  const factor = 10 ** dec;

  const buckets: Array<{ weight: number; score: number | null }> = [];
  if (bobot.mode === "tugas_dan_ujian_avg") {
    const ujianAvg = extra.length > 0 ? extra.reduce((a, b) => a + b, 0) / extra.length : null;
    buckets.push({ weight: Number(bobot.tugasPersen) || 0, score: tugasScore });
    buckets.push({ weight: Number(bobot.ujianAvgPersen) || 0, score: ujianAvg });
  } else {
    buckets.push({ weight: Number(bobot.tugasPersen) || 0, score: tugasScore });
    for (const [k, w] of Object.entries(bobot.komponenUjianPersen || {})) {
      const rv = merged[k];
      const sv = rv !== null && rv !== undefined && !isNaN(Number(rv)) ? Number(rv) : null;
      buckets.push({ weight: Number(w) || 0, score: sv });
    }
  }

  if (!buckets.some((b) => b.score !== null && b.weight > 0)) return null;
  if (bobot.kosongSebagaiNol) {
    const totalW = buckets.reduce((sum, b) => sum + Math.max(0, b.weight), 0);
    if (totalW <= 0) return null;
    const weighted = buckets.reduce((sum, b) => sum + Math.max(0, b.weight) * (b.score ?? 0), 0);
    return Math.round((weighted / totalW + Number.EPSILON) * factor) / factor;
  }
  const active = buckets.filter((b) => b.score !== null && b.weight > 0);
  const activeW = active.reduce((sum, b) => sum + b.weight, 0);
  if (activeW <= 0) return null;
  const weighted = active.reduce((sum, b) => sum + b.weight * (b.score as number), 0);
  return Math.round((weighted / activeW + Number.EPSILON) * factor) / factor;
}

interface NilaiViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
  readOnly?: boolean;
}

export function NilaiView({ currentUser, onToast, refreshTick, readOnly = false }: NilaiViewProps) {
  const [nilaiList, setNilaiList] = useState<MatkulNilai[]>([]);
  const [kelasTersedia, setKelasTersedia] = useState<string[]>(["ppw", "ppm", "psj"]);
  const [selectedMatkulName, setSelectedMatkulName] = useState("");
  const [selectedKelas, setSelectedKelas] = useState("ppw");
  const [ampu, setAmpu] = useState<string[]>([]);
  const [semuaMapel, setSemuaMapel] = useState<string[]>([]);
  const [addMapel, setAddMapel] = useState("");
  const [serverSelfOnly, setServerSelfOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [initializingRoster, setInitializingRoster] = useState(false);
  const [syncingUsernames, setSyncingUsernames] = useState(false);
  const [checkedNoInduk, setCheckedNoInduk] = useState<string[]>([]);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvTargetMatkul, setCsvTargetMatkul] = useState<string | undefined>(undefined);
  const [csvTargetKelas, setCsvTargetKelas] = useState<string | undefined>(undefined);
  const [sheetSources, setSheetSources] = useState<NilaiSheetSource[]>([]);
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [sheetTargetMatkul, setSheetTargetMatkul] = useState<string | undefined>(undefined);
  const [sheetTargetKelas, setSheetTargetKelas] = useState<string | undefined>(undefined);
  const [editingSheet, setEditingSheet] = useState<NilaiSheetSource | null>(null);
  const [syncingSheetId, setSyncingSheetId] = useState<string | null>(null);

  const [editModal, setEditModal] = useState<{
    matkul: string;
    kelasKey: string;
    santri: SantriNilai;
    allowSelectSantri?: boolean;
    pertemuan: string;
    nilai: string;
    komentar: string;
    kirimNotif: boolean;
  } | null>(null);

  const [examModal, setExamModal] = useState<{
    matkul: string;
    kelasKey: string;
    santri: SantriNilai;
    allowSelectSantri?: boolean;
    examKey: string;
    examLabel: string;
    customLabel: string;
    nilai: string;
    kirimNotif: boolean;
  } | null>(null);

  const [bulkModal, setBulkModal] = useState<{
    open: boolean;
    pertemuan: string;
    komentar: string;
    mode: "timpa" | "kosong_saja" | "append";
    kirimNotif: boolean;
    selectedIds: string[];
  }>({
    open: false,
    pertemuan: "1",
    komentar: "",
    mode: "timpa",
    kirimNotif: false,
    selectedIds: [],
  });

  const [bobotModal, setBobotModal] = useState<{
    matkul: string;
    mode: BobotNilaiMatkul["mode"];
    tugasPersen: string;
    ujianAvgPersen: string;
    komponenUjianPersen: Record<string, string>;
    bulatkanTugas: boolean;
    desimal: number;
    kosongSebagaiNol: boolean;
  } | null>(null);
  const [savingBobot, setSavingBobot] = useState(false);
  const [top3ModalOpen, setTop3ModalOpen] = useState(false);

  async function loadData(focusTarget?: { matkul?: string; kelasKey?: string }) {
    setLoading(true);
    try {
      const nRes = await apiFetch<{
        ok: boolean;
        data: MatkulNilai[];
        kelasTersedia?: string[];
        matkulAmpu?: string[];
        semuaMapel?: string[];
        santriSelfOnly?: boolean;
      }>("/api/nilai");
      setNilaiList(nRes.data);
      setServerSelfOnly(Boolean(nRes.santriSelfOnly));
      const nextKelasTersedia =
        nRes.kelasTersedia && nRes.kelasTersedia.length > 0
          ? nRes.kelasTersedia
          : ["ppw", "ppm", "psj"];
      setKelasTersedia(nextKelasTersedia);

      let loadedAmpu = nRes.matkulAmpu || [];
      let loadedAllMapel = nRes.semuaMapel || [];

      if (!readOnly) {
        const [mRes, sRes] = await Promise.all([
          apiFetch<{ ok: boolean; semuaMapel: string[]; ampu: string[] }>("/api/matkulku"),
          apiFetch<{ ok: boolean; sheets: NilaiSheetSource[] }>("/api/nilai/sheets"),
        ]);
        loadedAmpu = mRes.ampu;
        loadedAllMapel = mRes.semuaMapel;
        setSemuaMapel(mRes.semuaMapel);
        setAmpu(mRes.ampu);
        setSheetSources(sRes.sheets || []);
        const availableToAdd = mRes.semuaMapel.filter((x) => !mRes.ampu.includes(x));
        setAddMapel(availableToAdd[0] || "");
      } else {
        setSemuaMapel(loadedAllMapel);
        setAmpu(loadedAmpu);
        setSheetSources([]);
      }

      const selectableNames = readOnly
        ? nRes.data.map((m) => m.matkul)
        : [
            ...new Set([
              ...loadedAmpu,
              ...nRes.data.map((m) => m.matkul),
            ]),
          ];

      const preferredMatkul = focusTarget?.matkul
        ? selectableNames.find((x) => x.toLowerCase() === focusTarget.matkul!.toLowerCase()) ||
          focusTarget.matkul
        : selectableNames.find((x) => x.toLowerCase() === selectedMatkulName.toLowerCase()) ||
          loadedAmpu[0] ||
          nRes.data[0]?.matkul ||
          "";

      if (preferredMatkul !== selectedMatkulName) {
        setSelectedMatkulName(preferredMatkul);
      }

      const targetMatkulObj = nRes.data.find(
        (m) => m.matkul.toLowerCase() === preferredMatkul.toLowerCase(),
      );
      const kelasKeysInMatkul = targetMatkulObj
        ? targetMatkulObj.kelas.flatMap((ko) => Object.keys(ko).filter((k) => Array.isArray(ko[k])))
        : [];
      const availableKelas = readOnly
        ? kelasKeysInMatkul
        : [...new Set([...kelasKeysInMatkul, ...nextKelasTersedia])];

      if (focusTarget?.kelasKey && availableKelas.includes(focusTarget.kelasKey)) {
        setSelectedKelas(focusTarget.kelasKey);
      } else if (!availableKelas.includes(selectedKelas)) {
        setSelectedKelas(availableKelas[0] || "ppw");
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat nilai", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  const nilaiMatkulSet = new Set(nilaiList.map((m) => m.matkul.toLowerCase()));
  const taughtOptions = readOnly ? [] : [...new Set(ampu)];
  const taughtLowerSet = new Set(taughtOptions.map((m) => m.toLowerCase()));
  const otherGradedOptions = nilaiList
    .map((m) => m.matkul)
    .filter((m) => !taughtLowerSet.has(m.toLowerCase()));
  const allRekapOptions = readOnly
    ? nilaiList.map((m) => m.matkul)
    : [...taughtOptions, ...otherGradedOptions];

  const activeMatkulName = allRekapOptions.includes(selectedMatkulName)
    ? selectedMatkulName
    : allRekapOptions[0] || "";

  const currentMatkul = nilaiList.find(
    (m) => m.matkul.toLowerCase() === activeMatkulName.toLowerCase(),
  );
  const kelasKeysFromMatkul = currentMatkul
    ? currentMatkul.kelas.flatMap((ko) => Object.keys(ko).filter((k) => Array.isArray(ko[k])))
    : [];
  const kelasKeys = readOnly
    ? kelasKeysFromMatkul
    : [...new Set([...kelasKeysFromMatkul, ...kelasTersedia])];
  const activeKelasKey = kelasKeys.includes(selectedKelas) ? selectedKelas : kelasKeys[0] || "ppw";

  let santriRows: SantriNilai[] = [];
  if (currentMatkul && activeKelasKey) {
    for (const ko of currentMatkul.kelas) {
      if (Array.isArray(ko[activeKelasKey])) {
        santriRows = ko[activeKelasKey];
        break;
      }
    }
  }
  if (readOnly && !serverSelfOnly) {
    santriRows = santriRows.filter((s) => isCurrentUserRecord(currentUser, s));
  }

  const pertemuanKeys = [
    ...new Set(santriRows.flatMap((s) => Object.keys(s.nilai_pertemuan || {}))),
  ].sort((a, b) => Number(a) - Number(b));
  const nextPertemuanKey = String(
    Math.max(0, ...pertemuanKeys.map((p) => Number(p)).filter((n) => !isNaN(n))) + 1,
  );

  const DEFAULT_EXAM_LABELS: Record<string, string> = {
    uts_quiz: "UTS Quiz",
    uts_praktik: "UTS Praktik",
    uas_quiz: "UAS Quiz",
    uas_praktik: "UAS Praktik",
  };
  const STANDARD_EXAM_ORDER = ["uts_quiz", "uts_praktik", "uas_quiz", "uas_praktik"];

  function getSantriExamValue(s: SantriNilai, key: string): number | null {
    const fromObj = s.ujian?.[key];
    if (fromObj !== undefined && fromObj !== null) return fromObj;
    if (key === "uts_quiz") return s.uts_quiz ?? null;
    if (key === "uts_praktik") return s.uts_praktik ?? null;
    if (key === "uas_quiz") return s.uas_quiz ?? null;
    if (key === "uas_praktik") return s.uas_praktik ?? null;
    return null;
  }

  const activeSheetForExam =
    !readOnly && activeMatkulName && activeKelasKey
      ? sheetSources.find(
          (s) =>
            s.matkul.toLowerCase() === activeMatkulName.toLowerCase() &&
            s.kelasKey.toLowerCase() === activeKelasKey.toLowerCase(),
        ) || null
      : null;

  const examKeySet = new Set<string>();
  for (const key of Object.keys(currentMatkul?.ujian_labels || {})) {
    examKeySet.add(key);
  }
  for (const item of activeSheetForExam?.mapping?.ujianMap || []) {
    if (item.key) examKeySet.add(item.key);
  }
  for (const s of santriRows) {
    for (const k of Object.keys(s.ujian || {})) {
      if (s.ujian?.[k] !== null && s.ujian?.[k] !== undefined) {
        examKeySet.add(k);
      }
    }
    if (s.uts_quiz !== null && s.uts_quiz !== undefined) examKeySet.add("uts_quiz");
    if (s.uts_praktik !== null && s.uts_praktik !== undefined) examKeySet.add("uts_praktik");
    if (s.uas_quiz !== null && s.uas_quiz !== undefined) examKeySet.add("uas_quiz");
    if (s.uas_praktik !== null && s.uas_praktik !== undefined) examKeySet.add("uas_praktik");
  }

  const orderedExamKeys = [
    ...STANDARD_EXAM_ORDER.filter((k) => examKeySet.has(k)),
    ...[...examKeySet].filter((k) => !STANDARD_EXAM_ORDER.includes(k)),
  ];
  const examColumns = orderedExamKeys.map((key) => {
    const sheetLabel = activeSheetForExam?.mapping?.ujianMap?.find((u) => u.key === key)?.label;
    const label =
      currentMatkul?.ujian_labels?.[key] ||
      sheetLabel ||
      DEFAULT_EXAM_LABELS[key] ||
      key.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
    return { key, label };
  });

  const visibleIds = santriRows.map((s) => s.no_induk);
  const selectedInView = checkedNoInduk.filter((id) => visibleIds.includes(id));
  const allChecked = visibleIds.length > 0 && selectedInView.length === visibleIds.length;
  const hasSelfInNilaiRows = santriRows.some((s) => isCurrentUserRecord(currentUser, s));

  function toggleRowCheck(noInduk: string) {
    setCheckedNoInduk((prev) =>
      prev.includes(noInduk) ? prev.filter((id) => id !== noInduk) : [...prev, noInduk],
    );
  }

  function toggleAllRows() {
    if (allChecked) {
      setCheckedNoInduk([]);
    } else {
      setCheckedNoInduk(visibleIds);
    }
  }

  function openCsvFor(matkulName?: string, kelasKey?: string) {
    setCsvTargetMatkul(matkulName ?? activeMatkulName);
    setCsvTargetKelas(kelasKey ?? activeKelasKey);
    setCsvModalOpen(true);
  }

  function findSheetFor(matkulName: string, kelasKey: string): NilaiSheetSource | null {
    return (
      sheetSources.find(
        (s) =>
          s.matkul.toLowerCase() === matkulName.toLowerCase() &&
          s.kelasKey.toLowerCase() === kelasKey.toLowerCase(),
      ) || null
    );
  }

  function openSheetModalFor(matkulName?: string, kelasKey?: string) {
    const mk = matkulName ?? activeMatkulName;
    const kl = kelasKey ?? activeKelasKey;
    setSheetTargetMatkul(mk);
    setSheetTargetKelas(kl);
    setEditingSheet(mk && kl ? findSheetFor(mk, kl) : null);
    setSheetModalOpen(true);
  }

  async function handleSyncSheetNow(sheet: NilaiSheetSource) {
    setSyncingSheetId(sheet.id);
    try {
      const res = await apiFetch<{
        ok: boolean;
        sheet: NilaiSheetSource;
        syncResult: { summary: string; notified: number };
      }>(`/api/nilai/sheets/${sheet.id}/sync`, { method: "POST" });
      onToast(
        `Sinkronisasi selesai (${sheet.matkul} · ${sheet.kelasKey.toUpperCase()}): ${res.syncResult.summary}`,
      );
      await loadData({ matkul: sheet.matkul, kelasKey: sheet.kelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyinkronkan Google Sheets", "err");
      await loadData({ matkul: sheet.matkul, kelasKey: sheet.kelasKey });
    } finally {
      setSyncingSheetId(null);
    }
  }

  const activeSheet =
    !readOnly && activeMatkulName && activeKelasKey
      ? findSheetFor(activeMatkulName, activeKelasKey)
      : null;

  const activeBobot = currentMatkul?.bobot_nilai;
  const isWeightedFormula = Boolean(activeBobot && activeBobot.mode !== "rata_rata_semua");

  function describeActiveFormula(): string {
    if (!activeBobot || activeBobot.mode === "rata_rata_semua") {
      return "Rata-rata sederhana (semua pertemuan + ujian)";
    }
    if (activeBobot.mode === "tugas_dan_ujian_avg") {
      return `${activeBobot.tugasPersen}% Tugas + ${activeBobot.ujianAvgPersen ?? 0}% Rata-rata Ujian`;
    }
    const parts = [`${activeBobot.tugasPersen}% Tugas`];
    for (const [k, w] of Object.entries(activeBobot.komponenUjianPersen || {})) {
      if (w > 0) {
        const label =
          examColumns.find((ec) => ec.key === k)?.label ||
          currentMatkul?.ujian_labels?.[k] ||
          DEFAULT_EXAM_LABELS[k] ||
          k.replace(/_/g, " ");
        parts.push(`${w}% ${label}`);
      }
    }
    return parts.join(" + ");
  }

  function openBobotModal() {
    const targetMatkulName = currentMatkul?.matkul || activeMatkulName;
    if (!targetMatkulName) return;

    const existing = currentMatkul?.bobot_nilai;
    const examKeysForForm = [...new Set([
      ...examColumns.map((ec) => ec.key),
      ...Object.keys(existing?.komponenUjianPersen || {}),
    ])];

    const fallbackKeys = examKeysForForm.length > 0 ? examKeysForForm : ["uts_quiz", "uas_quiz"];
    const defaultPerExam = fallbackKeys.length > 0 ? Math.round((60 / fallbackKeys.length) * 10) / 10 : 30;
    const komponenStrMap: Record<string, string> = {};
    for (const k of fallbackKeys) {
      const savedW = existing?.komponenUjianPersen?.[k];
      komponenStrMap[k] =
        savedW !== undefined ? String(savedW) : existing?.mode === "per_komponen" ? "0" : String(defaultPerExam);
    }

    setBobotModal({
      matkul: targetMatkulName,
      mode: existing?.mode || "rata_rata_semua",
      tugasPersen: existing ? String(existing.tugasPersen) : "40",
      ujianAvgPersen:
        existing?.ujianAvgPersen !== undefined ? String(existing.ujianAvgPersen) : "45",
      komponenUjianPersen: komponenStrMap,
      bulatkanTugas: existing?.bulatkanTugas ?? true,
      desimal: existing?.desimal ?? 2,
      kosongSebagaiNol: existing?.kosongSebagaiNol ?? false,
    });
  }

  function buildBobotPayloadFromModal(m: NonNullable<typeof bobotModal>): BobotNilaiMatkul {
    if (m.mode === "rata_rata_semua") {
      return { mode: "rata_rata_semua", tugasPersen: 0 };
    }
    if (m.mode === "tugas_dan_ujian_avg") {
      return {
        mode: "tugas_dan_ujian_avg",
        tugasPersen: Number(m.tugasPersen) || 0,
        ujianAvgPersen: Number(m.ujianAvgPersen) || 0,
        bulatkanTugas: m.bulatkanTugas,
        desimal: m.desimal,
        kosongSebagaiNol: m.kosongSebagaiNol,
      };
    }
    const komponenUjianPersen: Record<string, number> = {};
    for (const [k, v] of Object.entries(m.komponenUjianPersen)) {
      const num = Number(v);
      if (!isNaN(num) && num >= 0) komponenUjianPersen[k] = num;
    }
    return {
      mode: "per_komponen",
      tugasPersen: Number(m.tugasPersen) || 0,
      komponenUjianPersen,
      bulatkanTugas: m.bulatkanTugas,
      desimal: m.desimal,
      kosongSebagaiNol: m.kosongSebagaiNol,
    };
  }

  async function handleSaveBobot() {
    if (!bobotModal) return;
    const payload = buildBobotPayloadFromModal(bobotModal);
    setSavingBobot(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>("/api/nilai/bobot", {
        method: "POST",
        body: JSON.stringify({
          matkul: bobotModal.matkul,
          bobot: payload,
        }),
      });
      onToast(res.message);
      setBobotModal(null);
      await loadData({ matkul: bobotModal.matkul, kelasKey: activeKelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan rumus bobot nilai", "err");
    } finally {
      setSavingBobot(false);
    }
  }

  function openBulkCommentModal() {
    const defaultPertemuan = pertemuanKeys[0] || "1";
    const initialIds = selectedInView.length > 0 ? selectedInView : visibleIds;
    setBulkModal({
      open: true,
      pertemuan: defaultPertemuan,
      komentar: "",
      mode: "timpa",
      kirimNotif: false,
      selectedIds: initialIds,
    });
  }

  function toggleModalCheck(noInduk: string) {
    setBulkModal((prev) => ({
      ...prev,
      selectedIds: prev.selectedIds.includes(noInduk)
        ? prev.selectedIds.filter((id) => id !== noInduk)
        : [...prev.selectedIds, noInduk],
    }));
  }

  function selectModalSubset(mode: "all" | "none" | "empty_comment") {
    if (mode === "none") {
      setBulkModal((prev) => ({ ...prev, selectedIds: [] }));
      return;
    }
    if (mode === "all") {
      setBulkModal((prev) => ({ ...prev, selectedIds: visibleIds }));
      return;
    }
    const p = bulkModal.pertemuan;
    const emptyIds = santriRows
      .filter((s) => !(s.nilai_pertemuan?.[p]?.komentar || "").trim())
      .map((s) => s.no_induk);
    setBulkModal((prev) => ({ ...prev, selectedIds: emptyIds }));
  }

  async function handleMatkulAction(action: "tambah" | "hapus", matkul: string) {
    if (!matkul) return;
    try {
      const res = await apiFetch<{ ok: boolean; ampu: string[] }>("/api/matkulku", {
        method: "POST",
        body: JSON.stringify({ action, matkul }),
      });
      setAmpu(res.ampu);
      const nextAvail = semuaMapel.filter((x) => !res.ampu.includes(x));
      setAddMapel(nextAvail[0] || "");
      if (action === "tambah") {
        setSelectedMatkulName(matkul);
        setCheckedNoInduk([]);
      }
      onToast("Daftar matkul ampu diperbarui.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memperbarui matkulku", "err");
    }
  }

  async function handleInitRoster() {
    if (!activeMatkulName || !activeKelasKey) return;
    setInitializingRoster(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        matkul: string;
        kelasKey: string;
        message: string;
      }>("/api/nilai/init-matkul", {
        method: "POST",
        body: JSON.stringify({
          matkul: activeMatkulName,
          kelasKey: activeKelasKey,
        }),
      });
      onToast(res.message);
      await loadData({ matkul: res.matkul, kelasKey: res.kelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat roster santri", "err");
    } finally {
      setInitializingRoster(false);
    }
  }

  async function handleSyncUsernames() {
    setSyncingUsernames(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>("/api/users/sync-nilai", {
        method: "POST",
      });
      onToast(res.message);
      await loadData({ matkul: activeMatkulName, kelasKey: activeKelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyinkronkan username", "err");
    } finally {
      setSyncingUsernames(false);
    }
  }

  async function handleSaveNilai() {
    if (!editModal) return;
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>("/api/nilai/ubah", {
        method: "POST",
        body: JSON.stringify({
          matkul: editModal.matkul,
          kelasKey: editModal.kelasKey,
          no_induk: editModal.santri.no_induk,
          no: editModal.santri.no,
          pertemuan: editModal.pertemuan,
          nilai: editModal.nilai,
          komentar: editModal.komentar,
          kirimNotif: editModal.kirimNotif,
        }),
      });
      onToast(res.message);
      setEditModal(null);
      loadData({ matkul: editModal.matkul, kelasKey: editModal.kelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan nilai", "err");
    }
  }

  async function handleSaveExam() {
    if (!examModal) return;
    const isCustom = examModal.examKey === "__custom__";
    const finalLabel = isCustom ? examModal.customLabel.trim() : examModal.examLabel;
    const finalKey = isCustom
      ? finalLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
      : examModal.examKey;

    if (!finalKey || !finalLabel) {
      onToast("Nama komponen ujian / assesmen wajib diisi.", "err");
      return;
    }
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>("/api/nilai/ubah-ujian", {
        method: "POST",
        body: JSON.stringify({
          matkul: examModal.matkul,
          kelasKey: examModal.kelasKey,
          no_induk: examModal.santri.no_induk,
          no: examModal.santri.no,
          examKey: finalKey,
          examLabel: finalLabel,
          nilai: examModal.nilai,
          kirimNotif: examModal.kirimNotif,
        }),
      });
      onToast(res.message);
      setExamModal(null);
      loadData({ matkul: examModal.matkul, kelasKey: examModal.kelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan nilai ujian", "err");
    }
  }

  async function handleSaveBulkKomentar() {
    if (!currentMatkul || !activeKelasKey) return;
    if (!bulkModal.selectedIds.length) {
      onToast("Centang minimal 1 santri pada checklist terlebih dahulu.", "err");
      return;
    }
    try {
      const res = await apiFetch<{ ok: boolean; ditimpa: number; dilewati: number }>(
        "/api/nilai/komentar-massal",
        {
          method: "POST",
          body: JSON.stringify({
            matkul: currentMatkul.matkul,
            kelasKey: activeKelasKey,
            pertemuan: bulkModal.pertemuan,
            komentar: bulkModal.komentar,
            mode: bulkModal.mode,
            kirimNotif: bulkModal.kirimNotif,
            targetNoInduk: bulkModal.selectedIds,
          }),
        },
      );
      onToast(`Komentar diperbarui untuk ${res.ditimpa} santri (${res.dilewati} dilewati).`);
      setBulkModal((prev) => ({ ...prev, open: false }));
      setCheckedNoInduk([]);
      loadData({ matkul: currentMatkul.matkul, kelasKey: activeKelasKey });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan komentar", "err");
    }
  }

  if (loading && !nilaiList.length && !ampu.length) {
    return (
      <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  const availableMapel = semuaMapel.filter((x) => !ampu.includes(x));

  return (
    <div className="space-y-6">
      {!readOnly && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Mata Kuliah yang Diampu (/matkulku)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Daftar mata kuliah aktif untuk akun Anda saat ini — siap diisi nilai atau impor CSV
              </p>
            </div>
            {availableMapel.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={addMapel}
                  onChange={(e) => setAddMapel(e.target.value)}
                  aria-label="Pilih mata kuliah"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {availableMapel.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleMatkulAction("tambah", addMapel)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
            )}
          </div>

          <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {ampu.length ? (
              ampu.map((m) => {
                const matkulObj = nilaiList.find((x) => x.matkul.toLowerCase() === m.toLowerCase());
                const kelasNames = matkulObj
                  ? matkulObj.kelas.flatMap((ko) =>
                      Object.keys(ko).filter((k) => Array.isArray(ko[k]) && ko[k].length > 0),
                    )
                  : [];
                const totalSantri = matkulObj
                  ? matkulObj.kelas.reduce(
                      (sum, ko) =>
                        sum +
                        Object.values(ko).reduce(
                          (s, arr) => s + (Array.isArray(arr) ? arr.length : 0),
                          0,
                        ),
                      0,
                    )
                  : 0;
                const isSelected = activeMatkulName.toLowerCase() === m.toLowerCase();

                return (
                  <div
                    key={m}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMatkulName(m);
                          setCheckedNoInduk([]);
                        }}
                        className={`text-left font-medium transition-colors ${
                          isSelected
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-slate-800 hover:text-emerald-700 dark:text-slate-200 dark:hover:text-emerald-400"
                        }`}
                      >
                        {m}
                      </button>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {totalSantri > 0
                          ? `Sudah ada nilai · ${totalSantri} santri (${kelasNames.map((k) => k.toUpperCase()).join(", ")})`
                          : "Belum ada nilai"}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMatkulName(m);
                          setCheckedNoInduk([]);
                          openSheetModalFor(m, kelasNames[0] || activeKelasKey);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:text-sky-800 dark:text-sky-400 dark:hover:text-sky-300 whitespace-nowrap shrink-0"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        <span>Live Sheet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedMatkulName(m);
                          setCheckedNoInduk([]);
                          openCsvFor(m, kelasNames[0] || activeKelasKey);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 whitespace-nowrap shrink-0"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Import CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMatkulAction("hapus", m)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-4 text-xs text-slate-500">
                Belum ada mata kuliah yang dipilih.
              </div>
            )}
          </div>
        </section>
      )}

      {readOnly && nilaiList.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Daftar Nilai Saya
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hanya menampilkan nilai pribadi Anda · klik mata kuliah untuk melihat rincian pertemuan &amp; ujian
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-5 py-2.5 font-medium">Mata Kuliah</th>
                  <th className="px-4 py-2.5 font-medium">Dosen</th>
                  <th className="px-4 py-2.5 font-medium">Kelas</th>
                  <th className="px-4 py-2.5 text-right font-medium">Rata-rata</th>
                  <th className="px-4 py-2.5 text-center font-medium">Huruf</th>
                  <th className="px-5 py-2.5 text-right font-medium">Peringkat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {nilaiList.flatMap((m) =>
                  m.kelas.flatMap((ko) =>
                    Object.entries(ko)
                      .filter(([, arr]) => Array.isArray(arr) && arr.length > 0)
                      .map(([kKey, arr]) => {
                        const myRow = serverSelfOnly
                          ? arr[0]
                          : arr.find((s) => isCurrentUserRecord(currentUser, s));
                        if (!myRow) return null;
                        const isSelectedRow =
                          activeMatkulName.toLowerCase() === m.matkul.toLowerCase() &&
                          activeKelasKey === kKey;
                        return (
                          <tr
                            key={`my-sum-${m.matkul}-${kKey}`}
                            onClick={() => {
                              setSelectedMatkulName(m.matkul);
                              setSelectedKelas(kKey);
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSelectedRow
                                ? "bg-emerald-50/70 dark:bg-emerald-950/30"
                                : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            }`}
                          >
                            <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                              {m.matkul}
                            </td>
                            <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                              {m.dosen || "-"}
                            </td>
                            <td className="px-4 py-2.5 font-mono uppercase text-slate-600 dark:text-slate-400">
                              {kKey}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {myRow["rata-rata"] ?? "-"}
                            </td>
                            <td className="px-4 py-2.5 text-center font-semibold text-emerald-700 dark:text-emerald-400">
                              {myRow.huruf || "-"}
                            </td>
                            <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {myRow.peringkat ? `#${myRow.peringkat}` : "-"}
                            </td>
                          </tr>
                        );
                      }),
                  ),
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5">
            {allRekapOptions.length > 0 && (
              <select
                value={activeMatkulName}
                onChange={(e) => {
                  setSelectedMatkulName(e.target.value);
                  setCheckedNoInduk([]);
                }}
                aria-label="Pilih mata kuliah rekap"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {!readOnly && taughtOptions.length > 0 && (
                  <optgroup label="Matkul yang Diampu">
                    {taughtOptions.map((m) => (
                      <option key={`rekap-ampu-${m}`} value={m}>
                        {m}
                        {nilaiMatkulSet.has(m.toLowerCase()) ? "" : " (Belum ada nilai)"}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!readOnly && otherGradedOptions.length > 0 && (
                  <optgroup label="Matkul Lain (Sudah Ada Nilai)">
                    {otherGradedOptions.map((m) => (
                      <option key={`rekap-other-${m}`} value={m}>
                        {m}
                      </option>
                    ))}
                  </optgroup>
                )}
                {readOnly &&
                  allRekapOptions.map((m) => (
                    <option key={`rekap-ro-${m}`} value={m}>
                      {m}
                    </option>
                  ))}
              </select>
            )}

            {kelasKeys.length > 0 && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {kelasKeys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setSelectedKelas(k);
                      setCheckedNoInduk([]);
                    }}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeKelasKey === k
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                    }`}
                  >
                    {k.toUpperCase()}
                  </button>
                ))}
              </div>
            )}

            {readOnly && currentMatkul?.dosen && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Dosen: <span className="font-medium text-slate-700 dark:text-slate-300">{currentMatkul.dosen}</span>
              </span>
            )}

            {!readOnly && hasSelfInNilaiRows && (
              <button
                type="button"
                onClick={() => scrollToMarkedElement("nilai-self-row")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-950 whitespace-nowrap shrink-0"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>Ke Baris Saya</span>
              </button>
            )}
          </div>

          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedInView.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCheckedNoInduk([])}
                  className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap"
                >
                  Bersihkan ({selectedInView.length})
                </button>
              )}
              <button
                type="button"
                disabled={syncingUsernames}
                onClick={handleSyncUsernames}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingUsernames ? "animate-spin" : ""}`} />
                <span>{syncingUsernames ? "Menyinkronkan..." : "Sinkronkan Username"}</span>
              </button>
              <button
                type="button"
                onClick={() => openSheetModalFor(activeMatkulName, activeKelasKey)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>{activeSheet ? "Atur Live Sheet" : "Live Spreadsheet"}</span>
              </button>
              {activeMatkulName && (
                <>
                  <button
                    type="button"
                    onClick={openBobotModal}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Atur Rumus &amp; Bobot</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTop3ModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-950 whitespace-nowrap shrink-0"
                  >
                    <Trophy className="h-3.5 w-3.5" />
                    <span>Beri Poin Top 3</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => openCsvFor(activeMatkulName, activeKelasKey)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import CSV</span>
              </button>
              {santriRows.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const firstSantri = santriRows[0];
                      if (!firstSantri) return;
                      setEditModal({
                        matkul: currentMatkul?.matkul || activeMatkulName,
                        kelasKey: activeKelasKey,
                        santri: firstSantri,
                        allowSelectSantri: true,
                        pertemuan: nextPertemuanKey,
                        nilai: "",
                        komentar: "",
                        kirimNotif: true,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Input P{nextPertemuanKey}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const firstSantri = santriRows[0];
                      if (!firstSantri) return;
                      const firstExam = examColumns[0] || { key: "uts_quiz", label: "UTS Quiz" };
                      const val = getSantriExamValue(firstSantri, firstExam.key);
                      setExamModal({
                        matkul: currentMatkul?.matkul || activeMatkulName,
                        kelasKey: activeKelasKey,
                        santri: firstSantri,
                        allowSelectSantri: true,
                        examKey: firstExam.key,
                        examLabel: firstExam.label,
                        customLabel: "",
                        nilai: val !== null && val !== undefined ? String(val) : "",
                        kirimNotif: true,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Input Ujian / Assesmen</span>
                  </button>
                  <button
                    type="button"
                    onClick={openBulkCommentModal}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      selectedInView.length > 0
                        ? "bg-emerald-600 text-white hover:bg-emerald-700"
                        : "border border-slate-300 bg-white font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>
                      {selectedInView.length > 0
                        ? `Tambah / Update Komentar (${selectedInView.length})`
                        : "Tambah / Update Komentar"}
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {activeSheet && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="min-w-0 space-y-0.5">
              <div className="text-slate-700 dark:text-slate-300">
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  Terhubung ke Google Sheets
                </span>
                {" · "}
                <span>
                  {activeSheet.enabled && activeSheet.autoSyncMinutes > 0
                    ? `Auto-sync tiap ${activeSheet.autoSyncMinutes} menit`
                    : "Sinkronisasi manual"}
                </span>
                {" · "}
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {activeSheet.lastSyncedAt
                    ? `Terakhir sinkron ${new Date(activeSheet.lastSyncedAt).toLocaleString("id-ID", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`
                    : "Belum pernah disinkronkan"}
                </span>
                {activeSheet.lastSyncSummary && activeSheet.lastSyncStatus === "ok" && (
                  <>
                    {" · "}
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      {activeSheet.lastSyncSummary}
                    </span>
                  </>
                )}
              </div>
              {activeSheet.lastSyncStatus === "error" && activeSheet.lastError && (
                <div className="text-rose-600 dark:text-rose-400">
                  Gagal sinkron terakhir: {activeSheet.lastError}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={syncingSheetId === activeSheet.id}
                onClick={() => handleSyncSheetNow(activeSheet)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingSheetId === activeSheet.id ? "animate-spin" : ""}`}
                />
                <span>
                  {syncingSheetId === activeSheet.id ? "Menyinkronkan..." : "Sinkronkan Live"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => openSheetModalFor(activeSheet.matkul, activeSheet.kelasKey)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Atur Sheet
              </button>
            </div>
          </div>
        )}

        {isWeightedFormula && activeBobot && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/50 px-5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
            <div>
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Rumus Nilai Akhir:
              </span>{" "}
              <span className="font-mono text-emerald-700 dark:text-emerald-400">
                {describeActiveFormula()}
              </span>
              {" · "}
              <span>
                {activeBobot.bulatkanTugas ? "Rata tugas dibulatkan" : "Rata tugas tanpa pembulatan"}
              </span>
              {" · "}
              <span className="tabular-nums">{activeBobot.desimal ?? 2} desimal</span>
              {activeBobot.kosongSebagaiNol && " · Kosong dihitung 0"}
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={openBobotModal}
                className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400 whitespace-nowrap shrink-0"
              >
                Ubah Rumus
              </button>
            )}
          </div>
        )}

        {santriRows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileSpreadsheet className="mx-auto mb-3 h-9 w-9 text-slate-300 dark:text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {readOnly && !activeMatkulName
                ? "Belum ada data nilai untuk akun Anda"
                : `Belum ada nilai untuk ${activeMatkulName || "mata kuliah ini"} (${activeKelasKey.toUpperCase()})`}
            </h3>
            <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {readOnly
                ? "Nilai pribadi Anda akan muncul di sini setelah dosen mengimpor atau mempublikasikan nilai yang terhubung ke akun Anda."
                : "Hubungkan Google Sheets agar nilai selalu sinkron otomatis, impor file CSV nilai, atau muat roster santri kelas untuk input manual per pertemuan."}
            </p>
            {!readOnly && activeMatkulName && (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openSheetModalFor(activeMatkulName, activeKelasKey)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>Hubungkan Google Sheets</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCsvFor(activeMatkulName, activeKelasKey)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import CSV {activeMatkulName}</span>
                </button>
                <button
                  type="button"
                  disabled={initializingRoster}
                  onClick={handleInitRoster}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>
                    {initializingRoster
                      ? "Memuat Roster..."
                      : `Muat Roster Santri (${activeKelasKey.toUpperCase()})`}
                  </span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    {!readOnly && (
                      <th className="w-10 px-4 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={allChecked}
                          onChange={toggleAllRows}
                          aria-label="Pilih semua santri"
                        />
                      </th>
                    )}
                    {!readOnly && <th className="px-3 py-2.5 font-medium">No</th>}
                    <th className="px-4 py-2.5 font-medium">Nama Santri</th>
                    {!readOnly && <th className="px-4 py-2.5 font-medium">Username</th>}
                    {pertemuanKeys.map((p) => (
                      <th key={p} className="px-3 py-2.5 text-center font-medium">
                        P{p}
                      </th>
                    ))}
                    {isWeightedFormula && (
                      <th className="px-3 py-2.5 text-right font-medium text-sky-700 whitespace-nowrap dark:text-sky-400">
                        Rata Tugas
                      </th>
                    )}
                    {examColumns.map((ec) => (
                      <th
                        key={`th-exam-${ec.key}`}
                        className="px-3 py-2.5 text-center font-medium text-emerald-700 whitespace-nowrap dark:text-emerald-400"
                      >
                        {ec.label}
                      </th>
                    ))}
                    {activeBobot?.mode === "tugas_dan_ujian_avg" && (
                      <th className="px-3 py-2.5 text-right font-medium text-sky-700 whitespace-nowrap dark:text-sky-400">
                        Rata Ujian
                      </th>
                    )}
                    <th className="px-4 py-2.5 text-right font-medium">Rata-rata</th>
                    <th className="px-4 py-2.5 text-center font-medium">Huruf</th>
                    <th className="px-4 py-2.5 text-right font-medium">Rank</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {santriRows.map((s) => {
                    const isChecked = checkedNoInduk.includes(s.no_induk);
                    const isSelf = isCurrentUserRecord(currentUser, s);
                    return (
                      <tr
                        key={s.no_induk}
                        id={isSelf ? "nilai-self-row" : undefined}
                        className={
                          isSelf || isChecked
                            ? SELF_ROW_CLASS
                            : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        }
                      >
                        {!readOnly && (
                          <td className="px-4 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleRowCheck(s.no_induk)}
                              aria-label={`Pilih ${s.nama}`}
                            />
                          </td>
                        )}
                        {!readOnly && <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">{s.no}</td>}
                        <td className="px-4 py-2.5 font-medium whitespace-nowrap text-slate-900 dark:text-slate-100">
                          {s.nama}
                          {isSelf && <SelfMark />}
                        </td>
                        {!readOnly && (
                          <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                            {s.username
                              ? `@${s.username}`
                              : s.backup_id || (s.chat_id ? `ID ${s.chat_id}` : "-")}
                          </td>
                        )}
                        {pertemuanKeys.map((p) => {
                          const cell = s.nilai_pertemuan?.[p];
                          const hasVal = cell?.nilai !== null && cell?.nilai !== undefined;
                          return (
                            <td key={p} className="px-2 py-1.5 text-center">
                              <button
                                type="button"
                                disabled={readOnly}
                                onClick={() => {
                                  if (readOnly) return;
                                  setEditModal({
                                    matkul: currentMatkul?.matkul || activeMatkulName,
                                    kelasKey: activeKelasKey,
                                    santri: s,
                                    pertemuan: p,
                                    nilai: hasVal ? String(cell.nilai) : "",
                                    komentar: cell?.komentar || "",
                                    kirimNotif: true,
                                  });
                                }}
                                title={
                                  cell?.komentar ||
                                  (readOnly ? "Nilai pertemuan" : "Klik untuk mengubah nilai")
                                }
                                className={`inline-flex min-w-[44px] items-center justify-center gap-1 rounded px-2 py-1 font-mono tabular-nums text-slate-800 dark:text-slate-200 ${
                                  readOnly
                                    ? "cursor-default"
                                    : "transition-colors hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-300"
                                }`}
                              >
                                <span>{hasVal ? cell.nilai : "—"}</span>
                                {cell?.komentar && (
                                  <MessageSquare
                                    className="h-3 w-3 text-slate-400"
                                    aria-label="Memiliki komentar"
                                  />
                                )}
                              </button>
                            </td>
                          );
                        })}
                        {isWeightedFormula && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-sky-700 dark:text-sky-400">
                            {getSantriTugasSubtotal(s, activeBobot?.bulatkanTugas) ?? "—"}
                          </td>
                        )}
                        {examColumns.map((ec) => {
                          const val = getSantriExamValue(s, ec.key);
                          const hasVal = val !== null && val !== undefined;
                          return (
                            <td key={`td-exam-${ec.key}`} className="px-2 py-1.5 text-center">
                              <button
                                type="button"
                                disabled={readOnly}
                                onClick={() => {
                                  if (readOnly) return;
                                  setExamModal({
                                    matkul: currentMatkul?.matkul || activeMatkulName,
                                    kelasKey: activeKelasKey,
                                    santri: s,
                                    examKey: ec.key,
                                    examLabel: ec.label,
                                    customLabel: "",
                                    nilai: hasVal ? String(val) : "",
                                    kirimNotif: true,
                                  });
                                }}
                                title={
                                  readOnly
                                    ? `Nilai ${ec.label}`
                                    : `Klik untuk mengubah nilai ${ec.label}`
                                }
                                className={`inline-flex min-w-[44px] items-center justify-center rounded px-2 py-1 font-mono font-medium tabular-nums text-emerald-800 dark:text-emerald-300 ${
                                  readOnly
                                    ? "cursor-default"
                                    : "transition-colors hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-200"
                                }`}
                              >
                                {hasVal ? val : "—"}
                              </button>
                            </td>
                          );
                        })}
                        {activeBobot?.mode === "tugas_dan_ujian_avg" && (
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-sky-700 dark:text-sky-400">
                            {getSantriUjianAvgDisplay(s) ?? "—"}
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {s["rata-rata"] ?? "-"}
                        </td>
                        <td className="px-4 py-2.5 text-center font-semibold text-slate-700 dark:text-slate-300">
                          {s.huruf || "-"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {s.peringkat ? `#${s.peringkat}` : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {readOnly && santriRows[0] && (() => {
              const notes = pertemuanKeys
                .map((p) => ({
                  p,
                  nilai: santriRows[0].nilai_pertemuan?.[p]?.nilai ?? null,
                  komentar: (santriRows[0].nilai_pertemuan?.[p]?.komentar || "").trim(),
                }))
                .filter((x) => x.komentar.length > 0);
              if (notes.length === 0) return null;
              return (
                <div className="border-t border-slate-200 px-5 py-3 text-xs dark:border-slate-800">
                  <div className="mb-1.5 font-medium text-slate-700 dark:text-slate-300">
                    Catatan / Komentar Dosen
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {notes.map((n) => (
                      <div key={`kom-${n.p}`} className="text-slate-600 dark:text-slate-400">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-200">
                          P{n.p}
                          {n.nilai !== null ? ` (${n.nilai})` : ""}:
                        </span>{" "}
                        {n.komentar}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            <div className="border-t border-slate-200 px-5 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {readOnly
                ? "Menampilkan hanya nilai pribadi Anda. Nilai santri lain disembunyikan untuk menjaga privasi."
                : "Centang santri untuk memperbarui komentar massal, atau klik angka pertemuan (P1..Pn) maupun kolom ujian/assesmen untuk edit satuan."}
            </div>
          </>
        )}
      </section>

      <Modal
        open={Boolean(editModal)}
        title={editModal ? `Input / Ubah Nilai — ${editModal.matkul} (P${editModal.pertemuan})` : ""}
        onClose={() => setEditModal(null)}
      >
        {editModal && (
          <div className="space-y-4 text-sm">
            {editModal.allowSelectSantri ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Santri
                  </label>
                  <select
                    value={editModal.santri.no_induk}
                    onChange={(e) => {
                      const nextSantri = santriRows.find((s) => s.no_induk === e.target.value);
                      if (!nextSantri) return;
                      const cell = nextSantri.nilai_pertemuan?.[editModal.pertemuan];
                      setEditModal({
                        ...editModal,
                        santri: nextSantri,
                        nilai:
                          cell?.nilai !== null && cell?.nilai !== undefined
                            ? String(cell.nilai)
                            : "",
                        komentar: cell?.komentar || "",
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {santriRows.map((s) => (
                      <option key={s.no_induk} value={s.no_induk}>
                        {s.no}. {s.nama}{isCurrentUserRecord(currentUser, s) ? " (Anda)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Pertemuan
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={editModal.pertemuan}
                    onChange={(e) => setEditModal({ ...editModal, pertemuan: e.target.value || "1" })}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              </div>
            ) : (
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Santri:{" "}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {editModal.santri.nama}
                  {isCurrentUserRecord(currentUser, editModal.santri) && <SelfMark />}
                </span>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nilai (0–100)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.1}
                value={editModal.nilai}
                onChange={(e) => setEditModal({ ...editModal, nilai: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Komentar Dosen
              </label>
              <textarea
                rows={3}
                value={editModal.komentar}
                onChange={(e) => setEditModal({ ...editModal, komentar: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={editModal.kirimNotif}
                onChange={(e) => setEditModal({ ...editModal, kirimNotif: e.target.checked })}
              />
              <span>Kirim notifikasi pembaruan ke DM Telegram santri</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveNilai}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Simpan Nilai
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={bulkModal.open}
        title={`Tambah / Update Komentar — ${currentMatkul?.matkul || ""} (${activeKelasKey.toUpperCase()})`}
        onClose={() => setBulkModal((prev) => ({ ...prev, open: false }))}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Pertemuan
              </label>
              <select
                value={bulkModal.pertemuan}
                onChange={(e) => setBulkModal({ ...bulkModal, pertemuan: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {(pertemuanKeys.length ? pertemuanKeys : ["1", "2", "3"]).map((p) => (
                  <option key={p} value={p}>
                    Pertemuan {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Mode Pembaruan Komentar
              </label>
              <select
                value={bulkModal.mode}
                onChange={(e) =>
                  setBulkModal({
                    ...bulkModal,
                    mode: e.target.value as "timpa" | "kosong_saja" | "append",
                  })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="timpa">Timpa komentar santri terpilih</option>
                <option value="append">Tambahkan di belakang komentar lama</option>
                <option value="kosong_saja">Isi hanya yang belum berkomentar</option>
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Checklist Santri ({bulkModal.selectedIds.length}/{santriRows.length} dipilih)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectModalSubset("all")}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Pilih Semua
                </button>
                <button
                  type="button"
                  onClick={() => selectModalSubset("empty_comment")}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Yang Kosong
                </button>
                <button
                  type="button"
                  onClick={() => selectModalSubset("none")}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  Kosongkan
                </button>
              </div>
            </div>

            <div className="max-h-48 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
              {santriRows.map((s) => {
                const checked = bulkModal.selectedIds.includes(s.no_induk);
                const isSelf = isCurrentUserRecord(currentUser, s);
                const curComment = s.nilai_pertemuan?.[bulkModal.pertemuan]?.komentar || "";
                const curScore = s.nilai_pertemuan?.[bulkModal.pertemuan]?.nilai;
                return (
                  <label
                    key={s.no_induk}
                    className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs ${
                      isSelf ? SELF_ROW_CLASS : "hover:bg-white dark:hover:bg-slate-900"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleModalCheck(s.no_induk)}
                      />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {s.nama}
                        {isSelf && <SelfMark />}
                      </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        ({curScore ?? "—"})
                      </span>
                    </span>
                    <span className="max-w-[200px] truncate text-slate-500 dark:text-slate-400">
                      {curComment || "Belum ada komentar"}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Isi Komentar
            </label>
            <textarea
              rows={3}
              value={bulkModal.komentar}
              onChange={(e) => setBulkModal({ ...bulkModal, komentar: e.target.value })}
              placeholder="Contoh: Tugas sudah diperiksa, pertahankan kualitas kode."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={bulkModal.kirimNotif}
              onChange={(e) => setBulkModal({ ...bulkModal, kirimNotif: e.target.checked })}
            />
            <span>Kirim notifikasi catatan ke DM Telegram santri yang dipilih</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBulkModal((prev) => ({ ...prev, open: false }))}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSaveBulkKomentar}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Terapkan ke {bulkModal.selectedIds.length} Santri
            </button>
          </div>
        </div>
      </Modal>
      <CsvImportModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        defaultMode="nilai"
        existingMatkulList={nilaiList.map((m) => m.matkul)}
        taughtMatkulList={ampu}
        allMatkulList={semuaMapel}
        existingKelasList={kelasKeys}
        defaultMatkul={csvTargetMatkul ?? activeMatkulName}
        defaultKelas={csvTargetKelas ?? activeKelasKey}
        onToast={onToast}
        onSuccess={(result) => loadData(result)}
      />
      <GoogleSheetSyncModal
        open={sheetModalOpen}
        onClose={() => setSheetModalOpen(false)}
        existingMatkulList={nilaiList.map((m) => m.matkul)}
        taughtMatkulList={ampu}
        allMatkulList={semuaMapel}
        existingKelasList={kelasKeys}
        defaultMatkul={sheetTargetMatkul ?? activeMatkulName}
        defaultKelas={sheetTargetKelas ?? activeKelasKey}
        existingSheet={editingSheet}
        onToast={onToast}
        onSuccess={(result) => loadData(result)}
      />
      <Modal
        open={Boolean(examModal)}
        title={
          examModal
            ? `Input / Ubah Nilai Ujian — ${examModal.matkul} (${
                examModal.examKey === "__custom__"
                  ? examModal.customLabel || "Assesmen Kustom"
                  : examModal.examLabel
              })`
            : ""
        }
        onClose={() => setExamModal(null)}
      >
        {examModal && (
          <div className="space-y-4 text-sm">
            {examModal.allowSelectSantri ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Santri
                  </label>
                  <select
                    value={examModal.santri.no_induk}
                    onChange={(e) => {
                      const nextSantri = santriRows.find((s) => s.no_induk === e.target.value);
                      if (!nextSantri) return;
                      const val =
                        examModal.examKey !== "__custom__"
                          ? getSantriExamValue(nextSantri, examModal.examKey)
                          : null;
                      setExamModal({
                        ...examModal,
                        santri: nextSantri,
                        nilai: val !== null && val !== undefined ? String(val) : "",
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {santriRows.map((s) => (
                      <option key={s.no_induk} value={s.no_induk}>
                        {s.no}. {s.nama}
                        {isCurrentUserRecord(currentUser, s) ? " (Anda)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Komponen Ujian / Assesmen
                  </label>
                  <select
                    value={examModal.examKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      if (nextKey === "__custom__") {
                        setExamModal({
                          ...examModal,
                          examKey: "__custom__",
                          examLabel: "",
                          nilai: "",
                        });
                        return;
                      }
                      const foundCol = examColumns.find((ec) => ec.key === nextKey);
                      const nextLabel =
                        foundCol?.label || DEFAULT_EXAM_LABELS[nextKey] || nextKey;
                      const val = getSantriExamValue(examModal.santri, nextKey);
                      setExamModal({
                        ...examModal,
                        examKey: nextKey,
                        examLabel: nextLabel,
                        nilai: val !== null && val !== undefined ? String(val) : "",
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {[
                      ...examColumns,
                      ...[
                        { key: "uts_quiz", label: "UTS Quiz" },
                        { key: "uts_praktik", label: "UTS Praktik" },
                        { key: "uas_quiz", label: "UAS Quiz" },
                        { key: "uas_praktik", label: "UAS Praktik" },
                      ].filter((d) => !examColumns.some((ec) => ec.key === d.key)),
                    ].map((opt) => (
                      <option key={`ex-opt-${opt.key}`} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="__custom__">+ Komponen Baru (Assesmen / Dll)...</option>
                  </select>
                </div>
              </div>
            ) : (
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Santri:{" "}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {examModal.santri.nama}
                  {isCurrentUserRecord(currentUser, examModal.santri) && <SelfMark />}
                </span>
              </div>
            )}

            {examModal.examKey === "__custom__" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Nama Komponen Ujian / Assesmen
                </label>
                <input
                  type="text"
                  value={examModal.customLabel}
                  onChange={(e) => setExamModal({ ...examModal, customLabel: e.target.value })}
                  placeholder="Contoh: Assesmen, Ujian Lisan, Project Akhir"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nilai (0–100, kosongkan untuk menghapus)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step={0.1}
                value={examModal.nilai}
                onChange={(e) => setExamModal({ ...examModal, nilai: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={examModal.kirimNotif}
                onChange={(e) => setExamModal({ ...examModal, kirimNotif: e.target.checked })}
              />
              <span>Kirim notifikasi pembaruan ke DM Telegram santri</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setExamModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveExam}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
              >
                Simpan Nilai Ujian
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(bobotModal)}
        title={bobotModal ? `Atur Rumus & Bobot Nilai — ${bobotModal.matkul}` : ""}
        onClose={() => setBobotModal(null)}
        maxWidthClass="max-w-2xl"
      >
        {bobotModal && (() => {
          const examFieldKeys = [
            ...new Set([
              ...examColumns.map((ec) => ec.key),
              ...Object.keys(bobotModal.komponenUjianPersen),
            ]),
          ];
          const draftBobot = buildBobotPayloadFromModal(bobotModal);
          const totalWeight =
            bobotModal.mode === "rata_rata_semua"
              ? 100
              : bobotModal.mode === "tugas_dan_ujian_avg"
                ? (Number(bobotModal.tugasPersen) || 0) + (Number(bobotModal.ujianAvgPersen) || 0)
                : (Number(bobotModal.tugasPersen) || 0) +
                  Object.values(bobotModal.komponenUjianPersen).reduce(
                    (s, v) => s + (Number(v) || 0),
                    0,
                  );
          const weightValid = Math.abs(totalWeight - 100) < 0.01;
          const sampleSantri = santriRows[0];
          const sampleTugasAvg = sampleSantri
            ? getSantriTugasSubtotal(sampleSantri, bobotModal.bulatkanTugas)
            : null;
          const sampleUjianAvg = sampleSantri ? getSantriUjianAvgDisplay(sampleSantri) : null;
          const sampleFinal = sampleSantri
            ? previewSantriWeightedScore(sampleSantri, draftBobot)
            : null;

          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                <span className="font-medium text-slate-600 dark:text-slate-400">
                  Preset Cepat:
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setBobotModal({
                        ...bobotModal,
                        mode: "rata_rata_semua",
                        desimal: 0,
                      })
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Rata-rata Biasa
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setBobotModal({
                        ...bobotModal,
                        mode: "tugas_dan_ujian_avg",
                        tugasPersen: "55",
                        ujianAvgPersen: "45",
                        bulatkanTugas: true,
                        desimal: 2,
                      })
                    }
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    55% Tugas + 45% Ujian
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const keys = examFieldKeys.length > 0 ? examFieldKeys : ["uts_quiz", "uas_quiz"];
                      const nextMap: Record<string, string> = {};
                      if (keys.length === 2) {
                        nextMap[keys[0]] = "30";
                        nextMap[keys[1]] = "30";
                      } else {
                        const split = Math.round((60 / keys.length) * 10) / 10;
                        keys.forEach((k) => {
                          nextMap[k] = String(split);
                        });
                      }
                      setBobotModal({
                        ...bobotModal,
                        mode: "per_komponen",
                        tugasPersen: "40",
                        komponenUjianPersen: nextMap,
                        bulatkanTugas: true,
                        desimal: 2,
                      });
                    }}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    40% Tugas + 30% Ujian 1 + 30% Ujian 2
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Metode Perhitungan Nilai Akhir
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    {
                      id: "rata_rata_semua" as const,
                      title: "Rata-rata Sederhana",
                      desc: "Semua P1..Pn + ujian dijumlah lalu dibagi rata",
                    },
                    {
                      id: "tugas_dan_ujian_avg" as const,
                      title: "Tugas % + Rata-rata Ujian %",
                      desc: "Misal: (55% × Rata Tugas) + (45% × Rata Ujian)",
                    },
                    {
                      id: "per_komponen" as const,
                      title: "Per Komponen Ujian",
                      desc: "Misal: 40% Tugas + 30% Ujian 1 + 30% Ujian 2",
                    },
                  ].map((opt) => {
                    const active = bobotModal.mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBobotModal({ ...bobotModal, mode: opt.id })}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          active
                            ? "border-emerald-600 bg-emerald-50/70 dark:border-emerald-500 dark:bg-emerald-950/40"
                            : "border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-900"
                        }`}
                      >
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {opt.title}
                        </div>
                        <div className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {bobotModal.mode !== "rata_rata_semua" && (
                <>
                  <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Bobot Persentase Penilaian
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          weightValid
                            ? "text-emerald-700 dark:text-emerald-400"
                            : totalWeight > 100.5
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        Total: {Math.round(totalWeight * 100) / 100}%
                        {weightValid ? " (Pas 100%)" : " (Disarankan 100%)"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                          Rata-rata Tugas / Pertemuan (P1..Pn) (%)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          value={bobotModal.tugasPersen}
                          onChange={(e) =>
                            setBobotModal({ ...bobotModal, tugasPersen: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                        />
                      </div>

                      {bobotModal.mode === "tugas_dan_ujian_avg" ? (
                        <div>
                          <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                            Rata-rata Semua Ujian (%)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            value={bobotModal.ujianAvgPersen}
                            onChange={(e) =>
                              setBobotModal({ ...bobotModal, ujianAvgPersen: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                          />
                        </div>
                      ) : (
                        examFieldKeys.map((k) => {
                          const label =
                            examColumns.find((ec) => ec.key === k)?.label ||
                            currentMatkul?.ujian_labels?.[k] ||
                            DEFAULT_EXAM_LABELS[k] ||
                            k.replace(/_/g, " ");
                          return (
                            <div key={`bobot-ex-${k}`}>
                              <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                                {label} (%)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={0.5}
                                value={bobotModal.komponenUjianPersen[k] ?? "0"}
                                onChange={(e) =>
                                  setBobotModal({
                                    ...bobotModal,
                                    komponenUjianPersen: {
                                      ...bobotModal.komponenUjianPersen,
                                      [k]: e.target.value,
                                    },
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
                              />
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                        Angka Desimal Nilai Akhir
                      </label>
                      <select
                        value={bobotModal.desimal}
                        onChange={(e) =>
                          setBobotModal({ ...bobotModal, desimal: Number(e.target.value) })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                      >
                        <option value={0}>0 desimal (contoh: 78)</option>
                        <option value={1}>1 desimal (contoh: 77.7)</option>
                        <option value={2}>2 desimal (contoh: 77.75)</option>
                      </select>
                    </div>
                    <div className="flex flex-col justify-center space-y-2 pt-1">
                      <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={bobotModal.bulatkanTugas}
                          onChange={(e) =>
                            setBobotModal({ ...bobotModal, bulatkanTugas: e.target.checked })
                          }
                        />
                        <span>Bulatkan rata-rata tugas (P1..Pn) ke bilangan bulat</span>
                      </label>
                      <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={bobotModal.kosongSebagaiNol}
                          onChange={(e) =>
                            setBobotModal({ ...bobotModal, kosongSebagaiNol: e.target.checked })
                          }
                        />
                        <span>Hitung komponen ujian yang masih kosong sebagai 0</span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              {sampleSantri && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950">
                  <div className="font-medium text-slate-700 dark:text-slate-300">
                    Pratinjau Perhitungan ({sampleSantri.nama})
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span>Rata Tugas: {sampleTugasAvg ?? "—"}</span>
                    {bobotModal.mode === "tugas_dan_ujian_avg" ? (
                      <span>Rata Ujian: {sampleUjianAvg ?? "—"}</span>
                    ) : (
                      examColumns.map((ec) => (
                        <span key={`prev-${ec.key}`}>
                          {ec.label}: {getSantriExamValue(sampleSantri, ec.key) ?? "—"}
                        </span>
                      ))
                    )}
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      Hasil Akhir: {sampleFinal ?? "—"} ({scoreToHuruf(sampleFinal)})
                    </span>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBobotModal(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={savingBobot || totalWeight <= 0 || totalWeight > 100.5}
                  onClick={handleSaveBobot}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savingBobot ? "Menyimpan..." : "Simpan Rumus & Hitung Ulang"}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <Top3RewardModal
        open={top3ModalOpen}
        onClose={() => setTop3ModalOpen(false)}
        onToast={onToast}
        onSuccess={() => loadData({ matkul: activeMatkulName, kelasKey: activeKelasKey })}
        initialMatkul={activeMatkulName}
        initialKelasKey={activeKelasKey}
      />
    </div>
  );
}
