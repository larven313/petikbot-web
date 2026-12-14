import { useEffect, useState } from "react";
import { Link2, RefreshCw, Search, Trash2, Unlink } from "lucide-react";
import { apiFetch } from "../lib/api";
import { Modal } from "./Modal";
import type { BobotNilaiMatkul, NilaiSheetColumnMapping, NilaiSheetSource } from "../types";

interface InspectResponse {
  ok: boolean;
  exportCsvUrl: string;
  headers: string[];
  rows: Record<string, string>[];
  totalRows: number;
  rawPreviewRows: string[][];
  detectedHeaderRow: number;
  suggestedMapping: NilaiSheetColumnMapping;
  suggestedBobot?: BobotNilaiMatkul;
  metadata?: { matkul?: string; dosen?: string; jumlahPertemuan?: number };
}

interface GoogleSheetSyncModalProps {
  open: boolean;
  onClose: () => void;
  existingMatkulList: string[];
  taughtMatkulList?: string[];
  allMatkulList?: string[];
  existingKelasList: string[];
  defaultMatkul?: string;
  defaultKelas?: string;
  existingSheet?: NilaiSheetSource | null;
  onToast: (msg: string, type?: "ok" | "err") => void;
  onSuccess: (result?: { matkul?: string; kelasKey?: string }) => void;
}

const CUSTOM_MATKUL_SENTINEL = "__CUSTOM_MATKUL__";
const STANDARD_EXAM_KEYS = ["uts_quiz", "uts_praktik", "uas_quiz", "uas_praktik"] as const;

function buildDefaultUjianMap(m: Partial<NilaiSheetColumnMapping> | undefined): Array<{ header: string; key: string; label?: string }> {
  if (!m) return [];
  if (Array.isArray(m.ujianMap) && m.ujianMap.length > 0) {
    return m.ujianMap.map((u) => ({
      header: u.header,
      key: u.key,
      label: u.label || u.header,
    }));
  }
  const out: Array<{ header: string; key: string; label?: string }> = [];
  if (m.utsQuizCol) out.push({ header: m.utsQuizCol, key: "uts_quiz", label: m.utsQuizCol });
  if (m.utsPraktikCol) out.push({ header: m.utsPraktikCol, key: "uts_praktik", label: m.utsPraktikCol });
  if (m.uasQuizCol) out.push({ header: m.uasQuizCol, key: "uas_quiz", label: m.uasQuizCol });
  if (m.uasPraktikCol) out.push({ header: m.uasPraktikCol, key: "uas_praktik", label: m.uasPraktikCol });
  return out;
}

function slugifyExamLabel(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ujian"
  );
}

export function GoogleSheetSyncModal({
  open,
  onClose,
  existingMatkulList,
  taughtMatkulList = [],
  allMatkulList = [],
  existingKelasList,
  defaultMatkul = "",
  defaultKelas = "ppw",
  existingSheet = null,
  onToast,
  onSuccess,
}: GoogleSheetSyncModalProps) {
  const existingLowerSet = new Set(existingMatkulList.map((x) => x.toLowerCase()));
  const taughtOptions = [...new Set(taughtMatkulList)];
  const taughtLowerSet = new Set(taughtOptions.map((x) => x.toLowerCase()));
  const otherExistingOptions = existingMatkulList.filter(
    (m) => !taughtLowerSet.has(m.toLowerCase()),
  );
  const otherCatalogOptions = allMatkulList.filter(
    (m) => !taughtLowerSet.has(m.toLowerCase()) && !existingLowerSet.has(m.toLowerCase()),
  );
  const allSelectableCourses = [
    ...taughtOptions,
    ...otherExistingOptions,
    ...otherCatalogOptions,
  ];
  const kelasOptions = [...new Set(["ppw", "ppm", "psj", ...existingKelasList])];

  const [useNewMatkul, setUseNewMatkul] = useState(false);
  const [matkul, setMatkul] = useState("");
  const [newMatkulName, setNewMatkulName] = useState("");
  const [kelasKey, setKelasKey] = useState("ppw");
  const [dosen, setDosen] = useState("");
  const [sheetUrl, setSheetUrl] = useState("");
  const [headerRowHint, setHeaderRowHint] = useState<string>("");
  const [autoSyncMinutes, setAutoSyncMinutes] = useState<number>(15);
  const [enabled, setEnabled] = useState(true);
  const [kirimNotif, setKirimNotif] = useState(false);

  const [inspecting, setInspecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [showRawRows, setShowRawRows] = useState(false);

  const [inspectData, setInspectData] = useState<InspectResponse | null>(null);
  const [mapping, setMapping] = useState<NilaiSheetColumnMapping>({
    namaCol: "",
    ujianMap: [],
    pertemuanMap: [],
  });

  useEffect(() => {
    if (!open) return;
    setConfirmUnlink(false);
    setShowRawRows(false);
    setInspectData(null);

    const prefMatkul = existingSheet?.matkul || defaultMatkul || taughtOptions[0] || allSelectableCourses[0] || "";
    if (prefMatkul) {
      const canonical = allSelectableCourses.find(
        (m) => m.toLowerCase() === prefMatkul.toLowerCase(),
      );
      if (canonical) {
        setUseNewMatkul(false);
        setMatkul(canonical);
        setNewMatkulName("");
      } else {
        setUseNewMatkul(true);
        setNewMatkulName(prefMatkul);
      }
    } else {
      setUseNewMatkul(true);
      setNewMatkulName("");
    }

    setKelasKey(existingSheet?.kelasKey || defaultKelas || kelasOptions[0] || "ppw");
    setDosen(existingSheet?.dosen || "");
    setSheetUrl(existingSheet?.sheetUrl || "");
    setHeaderRowHint(existingSheet?.headerRowHint ? String(existingSheet.headerRowHint) : "");
    setAutoSyncMinutes(existingSheet?.autoSyncMinutes ?? 15);
    setEnabled(existingSheet?.enabled ?? true);
    setKirimNotif(existingSheet?.kirimNotif ?? false);
    if (existingSheet?.mapping) {
      setMapping({
        ...existingSheet.mapping,
        ujianMap: buildDefaultUjianMap(existingSheet.mapping),
      });
    } else {
      setMapping({
        namaCol: "",
        ujianMap: [],
        pertemuanMap: [],
      });
    }
  }, [open, existingSheet, defaultMatkul, defaultKelas]);

  const activeMatkulName = useNewMatkul ? newMatkulName.trim() : matkul;

  async function runInspect(overrideHint?: string) {
    const cleanUrl = sheetUrl.trim();
    if (!cleanUrl) {
      onToast("Masukkan link Google Sheets terlebih dahulu.", "err");
      return;
    }
    const hintToSend = overrideHint !== undefined ? overrideHint : headerRowHint;
    setInspecting(true);
    try {
      const res = await apiFetch<InspectResponse>("/api/nilai/sheets/inspect", {
        method: "POST",
        body: JSON.stringify({
          sheetUrl: cleanUrl,
          headerRowHint: hintToSend ? Number(hintToSend) : undefined,
        }),
      });
      setInspectData(res);

      const headersSet = new Set(res.headers);
      if (
        existingSheet &&
        existingSheet.sheetUrl === cleanUrl &&
        existingSheet.mapping.namaCol &&
        headersSet.has(existingSheet.mapping.namaCol) &&
        overrideHint === undefined
      ) {
        setMapping({
          ...existingSheet.mapping,
          ujianMap: buildDefaultUjianMap(existingSheet.mapping),
        });
      } else {
        setMapping({
          ...res.suggestedMapping,
          ujianMap: buildDefaultUjianMap(res.suggestedMapping),
        });
      }

      if (res.metadata?.dosen && !dosen.trim()) {
        setDosen(res.metadata.dosen);
      }
      if (res.metadata?.matkul && !activeMatkulName) {
        const match = allSelectableCourses.find(
          (c) => c.toLowerCase() === res.metadata!.matkul!.toLowerCase(),
        );
        if (match) {
          setUseNewMatkul(false);
          setMatkul(match);
        } else {
          setUseNewMatkul(true);
          setNewMatkulName(res.metadata.matkul);
        }
      }
      onToast(`Spreadsheet terbaca: ${res.totalRows} baris dan ${res.headers.length} kolom.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membaca Google Sheets.", "err");
    } finally {
      setInspecting(false);
    }
  }

  function togglePertemuanHeader(header: string) {
    setMapping((prev) => {
      const exists = prev.pertemuanMap.find((p) => p.header === header);
      if (exists) {
        return {
          ...prev,
          pertemuanMap: prev.pertemuanMap.filter((p) => p.header !== header),
        };
      }
      const nextNum =
        Math.max(
          0,
          ...prev.pertemuanMap.map((p) => parseInt(p.pKey, 10)).filter((n) => !isNaN(n)),
        ) + 1;
      const numFromHeader = header.match(/(\d{1,2})/)?.[1];
      const candidateKey =
        numFromHeader && !prev.pertemuanMap.some((p) => p.pKey === numFromHeader)
          ? numFromHeader
          : String(nextNum);
      return {
        ...prev,
        ujianMap: (prev.ujianMap || []).filter((u) => u.header !== header),
        pertemuanMap: [...prev.pertemuanMap, { header, pKey: candidateKey }],
      };
    });
  }

  function updatePertemuanKey(header: string, nextKey: string) {
    const clean = nextKey.replace(/[^0-9]/g, "").slice(0, 2);
    setMapping((prev) => ({
      ...prev,
      pertemuanMap: prev.pertemuanMap.map((p) =>
        p.header === header ? { ...p, pKey: clean } : p,
      ),
    }));
  }

  function toggleUjianHeader(header: string) {
    setMapping((prev) => {
      const currentUjian = prev.ujianMap || [];
      const exists = currentUjian.find((u) => u.header === header);
      if (exists) {
        return {
          ...prev,
          ujianMap: currentUjian.filter((u) => u.header !== header),
        };
      }
      const cleanLabel = header.replace(/\s*\(\s*\d+(?:[.,]\d+)?\s*%\s*\)\s*$/i, "").trim() || header;
      const usedKeys = new Set(currentUjian.map((u) => u.key));
      let key = slugifyExamLabel(cleanLabel);
      if (/uts.*praktik|praktik.*uts/i.test(cleanLabel) && !usedKeys.has("uts_praktik")) key = "uts_praktik";
      else if (/uas.*praktik|praktik.*uas/i.test(cleanLabel) && !usedKeys.has("uas_praktik")) key = "uas_praktik";
      else if (/^(uts|pts|ujian\s*1)\b/i.test(cleanLabel) && !usedKeys.has("uts_quiz")) key = "uts_quiz";
      else if (/^(uas|pas|ujian\s*2)\b/i.test(cleanLabel) && !usedKeys.has("uas_quiz")) key = "uas_quiz";
      else if (usedKeys.has(key)) key = `${key}_${currentUjian.length + 1}`;

      return {
        ...prev,
        pertemuanMap: prev.pertemuanMap.filter((p) => p.header !== header),
        ujianMap: [...currentUjian, { header, key, label: cleanLabel }],
      };
    });
  }

  function updateUjianSlot(header: string, slot: string) {
    setMapping((prev) => ({
      ...prev,
      ujianMap: (prev.ujianMap || []).map((u) => {
        if (u.header !== header) return u;
        if (slot === "custom") {
          const cleanLabel = u.label || u.header;
          return {
            ...u,
            key: STANDARD_EXAM_KEYS.includes(u.key as (typeof STANDARD_EXAM_KEYS)[number])
              ? slugifyExamLabel(cleanLabel)
              : u.key,
          };
        }
        return { ...u, key: slot };
      }),
    }));
  }

  function updateUjianLabel(header: string, nextLabel: string) {
    setMapping((prev) => ({
      ...prev,
      ujianMap: (prev.ujianMap || []).map((u) => {
        if (u.header !== header) return u;
        const isStandard = STANDARD_EXAM_KEYS.includes(u.key as (typeof STANDARD_EXAM_KEYS)[number]);
        return {
          ...u,
          label: nextLabel,
          key: isStandard ? u.key : slugifyExamLabel(nextLabel || u.header),
        };
      }),
    }));
  }

  async function handleSaveAndSync() {
    if (!activeMatkulName || !kelasKey || !sheetUrl.trim()) {
      onToast("Mata kuliah, kelas, dan link Google Sheets wajib diisi.", "err");
      return;
    }
    if (!mapping.namaCol) {
      onToast("Klik 'Muat & Deteksi Kolom' lalu pilih kolom Nama Santri.", "err");
      return;
    }
    setSaving(true);
    try {
      const ujianMap = (mapping.ujianMap || []).map((u) => ({
        header: u.header,
        key: u.key,
        label: (u.label || u.header).trim(),
      }));
      const payloadMapping: NilaiSheetColumnMapping = {
        ...mapping,
        utsQuizCol: ujianMap.find((u) => u.key === "uts_quiz")?.header,
        utsPraktikCol: ujianMap.find((u) => u.key === "uts_praktik")?.header,
        uasQuizCol: ujianMap.find((u) => u.key === "uas_quiz")?.header,
        uasPraktikCol: ujianMap.find((u) => u.key === "uas_praktik")?.header,
        ujianMap,
      };

      const res = await apiFetch<{
        ok: boolean;
        sheet: NilaiSheetSource;
        syncResult?: {
          ok: boolean;
          message?: string;
          addedCount?: number;
          updatedCount?: number;
          notified?: number;
        };
      }>("/api/nilai/sheets", {
        method: "POST",
        body: JSON.stringify({
          id: existingSheet?.id,
          matkul: activeMatkulName,
          kelasKey,
          dosen: dosen.trim() || undefined,
          sheetUrl: sheetUrl.trim(),
          headerRowHint: headerRowHint ? Number(headerRowHint) : null,
          mapping: payloadMapping,
          autoSyncMinutes,
          enabled,
          kirimNotif,
          syncNow: true,
        }),
      });
      if (res.syncResult && !res.syncResult.ok) {
        onToast(
          `Tautan disimpan, tetapi sinkronisasi awal gagal: ${res.syncResult.message || "Periksa format sheet."}`,
          "err",
        );
      } else {
        const added = res.syncResult?.addedCount ?? 0;
        const updated = res.syncResult?.updatedCount ?? 0;
        onToast(
          `Spreadsheet tersambung ke ${activeMatkulName} (${kelasKey.toUpperCase()}): ${added} baru, ${updated} diperbarui.`,
        );
      }
      onSuccess({ matkul: activeMatkulName, kelasKey });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan tautan spreadsheet.", "err");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteLink() {
    if (!existingSheet) return;
    if (!confirmUnlink) {
      setConfirmUnlink(true);
      return;
    }
    setDeleting(true);
    try {
      await apiFetch(`/api/nilai/sheets/${existingSheet.id}`, {
        method: "DELETE",
      });
      onToast("Tautan Google Sheets diputuskan. Nilai yang sudah tersimpan tetap aman.");
      onSuccess({ matkul: existingSheet.matkul, kelasKey: existingSheet.kelasKey });
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memutus tautan spreadsheet.", "err");
    } finally {
      setDeleting(false);
      setConfirmUnlink(false);
    }
  }

  const ujianMapList = mapping.ujianMap || [];
  const allHeaders = inspectData?.headers || (
    mapping.namaCol
      ? [
          ...new Set([
            mapping.noCol,
            mapping.noIndukCol,
            mapping.namaCol,
            mapping.usernameCol,
            mapping.komentarCol,
            ...ujianMapList.map((u) => u.header),
            ...mapping.pertemuanMap.map((p) => p.header),
          ].filter((x): x is string => Boolean(x))),
        ]
      : []
  );

  const identityReservedHeaders = new Set(
    [
      mapping.noCol,
      mapping.noIndukCol,
      mapping.namaCol,
      mapping.usernameCol,
      mapping.komentarCol,
    ].filter(Boolean),
  );
  const pertemuanHeaderSet = new Set(mapping.pertemuanMap.map((p) => p.header));
  const ujianHeaderSet = new Set(ujianMapList.map((u) => u.header));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={existingSheet ? `Atur Live Google Sheets — ${existingSheet.matkul}` : "Hubungkan Live Google Sheets"}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-5 text-sm">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Mata Kuliah
            </label>
            <select
              value={useNewMatkul ? CUSTOM_MATKUL_SENTINEL : matkul}
              onChange={(e) => {
                if (e.target.value === CUSTOM_MATKUL_SENTINEL) {
                  setUseNewMatkul(true);
                } else {
                  setUseNewMatkul(false);
                  setMatkul(e.target.value);
                }
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {taughtOptions.length > 0 && (
                <optgroup label="Matkul yang Anda Ampu">
                  {taughtOptions.map((m) => (
                    <option key={`gs-ampu-${m}`} value={m}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherExistingOptions.length > 0 && (
                <optgroup label="Matkul Lain (Sudah Ada Nilai)">
                  {otherExistingOptions.map((m) => (
                    <option key={`gs-ex-${m}`} value={m}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherCatalogOptions.length > 0 && (
                <optgroup label="Katalog Jadwal (Belum Ada Nilai)">
                  {otherCatalogOptions.map((m) => (
                    <option key={`gs-cat-${m}`} value={m}>
                      {m}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value={CUSTOM_MATKUL_SENTINEL}>+ Ketik Nama Mata Kuliah Baru...</option>
            </select>
            {useNewMatkul && (
              <input
                type="text"
                value={newMatkulName}
                onChange={(e) => setNewMatkulName(e.target.value)}
                placeholder="Nama mata kuliah"
                className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Kelas
            </label>
            <select
              value={kelasKey}
              onChange={(e) => setKelasKey(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {kelasOptions.map((k) => (
                <option key={k} value={k}>
                  {k.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Nama Dosen (Opsional)
            </label>
            <input
              type="text"
              value={dosen}
              onChange={(e) => setDosen(e.target.value)}
              placeholder="Otomatis dari profil akun"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Link Google Sheets
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={sheetUrl}
              onChange={(e) => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/.../edit?gid=0#gid=0"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <select
              value={headerRowHint}
              onChange={(e) => {
                const v = e.target.value;
                setHeaderRowHint(v);
                if (sheetUrl.trim()) {
                  runInspect(v);
                }
              }}
              aria-label="Baris Header"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="">Header: Deteksi Otomatis</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => (
                <option key={r} value={String(r)}>
                  Header di Baris {r}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={inspecting || !sheetUrl.trim()}
              onClick={() => runInspect()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Search className={`h-3.5 w-3.5 ${inspecting ? "animate-spin" : ""}`} />
              <span>{inspecting ? "Memuat..." : "Muat & Deteksi Kolom"}</span>
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Atur izin spreadsheet ke <span className="font-medium text-slate-700 dark:text-slate-300">Anyone with the link can view</span> (atau <span className="font-medium text-slate-700 dark:text-slate-300">Publish to web · CSV</span>). Sertakan <span className="font-mono">#gid=...</span> jika ingin mengambil tab sheet tertentu.
          </p>
        </div>

        {inspectData && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Header terdeteksi di <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">Baris {inspectData.detectedHeaderRow}</span> · <span className="tabular-nums">{inspectData.totalRows}</span> baris data siap disinkronkan
              </span>
              {inspectData.rawPreviewRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRawRows((v) => !v)}
                  className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  {showRawRows ? "Sembunyikan Baris Mentah" : "Baris Header Salah? Pilih Baris Mentah"}
                </button>
              )}
            </div>

            {inspectData.suggestedBobot && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
                <span className="font-semibold">Bobot nilai terdeteksi otomatis:</span>{" "}
                {inspectData.suggestedBobot.mode === "tugas_dan_ujian_avg"
                  ? `${inspectData.suggestedBobot.tugasPersen}% Tugas + ${inspectData.suggestedBobot.ujianAvgPersen ?? 0}% Rata-rata Ujian`
                  : `${inspectData.suggestedBobot.tugasPersen}% Tugas + ${Object.entries(
                      inspectData.suggestedBobot.komponenUjianPersen || {},
                    )
                      .map(([k, v]) => `${v}% ${k.replace(/_/g, " ")}`)
                      .join(" + ")}`}{" "}
                (akan diterapkan otomatis jika rumus matkul belum diatur).
              </div>
            )}

            {showRawRows && inspectData.rawPreviewRows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">Baris</th>
                      <th className="px-3 py-1.5 font-medium">Aksi</th>
                      <th className="px-3 py-1.5 font-medium">Contoh Isi Sel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {inspectData.rawPreviewRows.map((cells, idx) => {
                      const rowNum = idx + 1;
                      const isCurrentHeader = rowNum === inspectData.detectedHeaderRow;
                      return (
                        <tr key={rowNum} className={isCurrentHeader ? "bg-emerald-50/70 dark:bg-emerald-950/30" : ""}>
                          <td className="px-3 py-1.5 font-mono tabular-nums text-slate-500">{rowNum}</td>
                          <td className="px-3 py-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setHeaderRowHint(String(rowNum));
                                runInspect(String(rowNum));
                              }}
                              className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400 whitespace-nowrap"
                            >
                              {isCurrentHeader ? "Header Aktif" : "Jadikan Header"}
                            </button>
                          </td>
                          <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">
                            {cells.filter(Boolean).slice(0, 6).join(" | ") || "(baris kosong)"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {inspectData.rows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      {inspectData.headers.slice(0, 12).map((h) => (
                        <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {inspectData.rows.slice(0, 5).map((r, idx) => (
                      <tr key={idx}>
                        {inspectData.headers.slice(0, 12).map((h) => (
                          <td key={h} className="px-3 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                            {r[h] || "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {allHeaders.length > 0 && (
          <div className="space-y-4 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Pemetaan Kolom Adaptif
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Sesuaikan kolom identitas, pertemuan, serta komponen ujian / assesmen jika format sheet berbeda antar mata kuliah.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Kolom Nama Santri (Wajib)
                </label>
                <select
                  value={mapping.namaCol || ""}
                  onChange={(e) => setMapping({ ...mapping, namaCol: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">-- Pilih kolom nama --</option>
                  {allHeaders.map((h) => (
                    <option key={`map-nama-${h}`} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Kolom NIM / No. Induk
                </label>
                <select
                  value={mapping.noIndukCol || ""}
                  onChange={(e) => setMapping({ ...mapping, noIndukCol: e.target.value || undefined })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">(Tidak ada / Otomatis)</option>
                  {allHeaders.map((h) => (
                    <option key={`map-nim-${h}`} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Kolom Username Telegram
                </label>
                <select
                  value={mapping.usernameCol || ""}
                  onChange={(e) => setMapping({ ...mapping, usernameCol: e.target.value || undefined })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">(Tidak ada / Cocokkan Nama)</option>
                  {allHeaders.map((h) => (
                    <option key={`map-user-${h}`} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Kolom Komentar Umum
                </label>
                <select
                  value={mapping.komentarCol || ""}
                  onChange={(e) => setMapping({ ...mapping, komentarCol: e.target.value || undefined })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">(Tidak ada)</option>
                  {allHeaders.map((h) => (
                    <option key={`map-kom-${h}`} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Kolom Nilai Ujian / Assesmen ({ujianMapList.length} dipilih)
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Centang kolom Ujian 1/2, UTS/UAS Quiz/Praktik, Assesmen, atau komponen kustom lainnya
                </span>
              </div>
              <div className="max-h-48 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                {allHeaders
                  .filter((h) => !identityReservedHeaders.has(h) && !pertemuanHeaderSet.has(h))
                  .map((h) => {
                    const entry = ujianMapList.find((u) => u.header === h);
                    const isStd = entry
                      ? STANDARD_EXAM_KEYS.includes(entry.key as (typeof STANDARD_EXAM_KEYS)[number])
                      : false;
                    return (
                      <div key={`um-${h}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(entry)}
                            onChange={() => toggleUjianHeader(h)}
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {h}
                          </span>
                        </label>
                        {entry && (
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <select
                              value={isStd ? entry.key : "custom"}
                              onChange={(e) => updateUjianSlot(h, e.target.value)}
                              aria-label={`Jenis ujian ${h}`}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                            >
                              <option value="uts_quiz">Ujian 1 / UTS Quiz</option>
                              <option value="uts_praktik">UTS Praktik</option>
                              <option value="uas_quiz">Ujian 2 / UAS Quiz</option>
                              <option value="uas_praktik">UAS Praktik</option>
                              <option value="custom">Assesmen / Kustom</option>
                            </select>
                            <input
                              type="text"
                              value={entry.label || ""}
                              onChange={(e) => updateUjianLabel(h, e.target.value)}
                              placeholder="Label tampilan"
                              className="w-28 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Kolom Nilai Pertemuan ({mapping.pertemuanMap.length} dipilih)
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Centang kolom tugas/pertemuan lalu atur nomor P1..Pn
                </span>
              </div>
              <div className="max-h-44 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                {allHeaders
                  .filter((h) => !identityReservedHeaders.has(h) && !ujianHeaderSet.has(h))
                  .map((h) => {
                    const entry = mapping.pertemuanMap.find((p) => p.header === h);
                    return (
                      <div key={`pm-${h}`} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(entry)}
                            onChange={() => togglePertemuanHeader(h)}
                          />
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {h}
                          </span>
                        </label>
                        {entry && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-slate-500">Pertemuan P</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={entry.pKey}
                              onChange={(e) => updatePertemuanKey(h, e.target.value)}
                              className="w-12 rounded border border-slate-300 bg-white px-2 py-0.5 text-center font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Jadwal Auto-Sync Live
            </label>
            <select
              value={autoSyncMinutes}
              onChange={(e) => setAutoSyncMinutes(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value={0}>Manual saja (Klik Sinkronkan)</option>
              <option value={5}>Setiap 5 menit</option>
              <option value={15}>Setiap 15 menit</option>
              <option value={30}>Setiap 30 menit</option>
              <option value={60}>Setiap 60 menit</option>
            </select>
          </div>
          <div className="flex flex-col justify-end gap-2 pb-1 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              <span>Aktifkan sinkronisasi terjadwal</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={kirimNotif}
                onChange={(e) => setKirimNotif(e.target.checked)}
              />
              <span>Kirim notifikasi Telegram jika ada nilai berubah</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div>
            {existingSheet && (
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40 whitespace-nowrap shrink-0"
              >
                {confirmUnlink ? <Trash2 className="h-3.5 w-3.5" /> : <Unlink className="h-3.5 w-3.5" />}
                <span>
                  {deleting
                    ? "Memutuskan..."
                    : confirmUnlink
                      ? "Klik Lagi untuk Putuskan Tautan"
                      : "Putuskan Tautan"}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAndSync}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
              <span>{saving ? "Menyinkronkan..." : "Simpan & Sinkronkan Live"}</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
