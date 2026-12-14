import { recalcAllNilai, saveDb, writeLog } from "./store";
import { dispatchTelegramMessage } from "./telegram";
import { ensureFallbackIdentity, findBestBotUserForSantri } from "./usernameReminder";
import type { BobotNilaiMatkul, BotDatabase, NilaiSheetColumnMapping, SantriNilai } from "./types";
import type { SessionUser } from "./auth";

export interface ParsedSpreadsheetResult {
  headers: string[];
  rows: Record<string, string>[];
  metadata?: { matkul?: string; dosen?: string; jumlahPertemuan?: number };
  tugasWeightHint?: number;
  rawPreviewRows: string[][];
  detectedHeaderRow: number; // 1-based row index
}

const NAMA_HEADER_RE =
  /^(nama|nama[\s_.]*(santri|mahasantri|mahasiswa|siswa|peserta|lengkap)|mahasantri|name)$/i;
const SUMMARY_CELL_RE = /^(rata-rata|rata2|average|jumlah|total|nilai terendah|nilai tertinggi|min|max)$/i;

function normCell(v: string): string {
  return String(v || "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPercentFromText(text: string): number | undefined {
  const m = String(text || "").match(/\(?\s*(\d+(?:[.,]\d+)?)\s*%\s*\)?/);
  if (!m) return undefined;
  const val = Number(m[1].replace(",", "."));
  return !isNaN(val) && val > 0 && val <= 100 ? val : undefined;
}

function normHeaderKey(h: string): string {
  return String(h || "")
    .toLowerCase()
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeCsvMatrix(rawText: string): string[][] {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return [];

  let inQ = false;
  let commaCount = 0;
  let semiCount = 0;
  let lineHits = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQ && clean[i + 1] === '"') i++;
      else inQ = !inQ;
    } else if (!inQ) {
      if (ch === ",") commaCount++;
      else if (ch === ";") semiCount++;
      else if (ch === "\n") {
        lineHits++;
        if (lineHits >= 10) break;
      }
    }
  }
  const delim = semiCount > commaCount ? ";" : ",";

  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      currentRow.push(cur.trim());
      cur = "";
    } else if ((ch === "\r" || ch === "\n") && !inQuotes) {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      currentRow.push(cur.trim());
      matrix.push(currentRow);
      currentRow = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || currentRow.length > 0) {
    currentRow.push(cur.trim());
    matrix.push(currentRow);
  }
  return matrix;
}

export function parseSpreadsheetCsv(
  rawText: string,
  options?: { headerRowHint?: number | null },
): ParsedSpreadsheetResult {
  const matrix = tokenizeCsvMatrix(rawText);
  if (!matrix.length) {
    return { headers: [], rows: [], rawPreviewRows: [], detectedHeaderRow: 1 };
  }

  let headerRowIdx = 0;
  let namaColIdx = -1;
  let foundStructuredHeader = false;

  if (
    options?.headerRowHint &&
    Number.isInteger(options.headerRowHint) &&
    options.headerRowHint >= 1 &&
    options.headerRowHint <= matrix.length
  ) {
    headerRowIdx = options.headerRowHint - 1;
    const cells = matrix[headerRowIdx].map(normCell);
    const nIdx = cells.findIndex((c) => NAMA_HEADER_RE.test(c));
    if (nIdx !== -1) namaColIdx = nIdx;
    foundStructuredHeader = true;
  } else {
    const scanLimit = Math.min(matrix.length, 25);
    for (let r = 0; r < scanLimit; r++) {
      const cells = matrix[r].map(normCell);
      const nIdx = cells.findIndex((c) => NAMA_HEADER_RE.test(c));
      if (nIdx !== -1) {
        headerRowIdx = r;
        namaColIdx = nIdx;
        foundStructuredHeader = true;
        break;
      }
      const lc = cells.map((c) => c.toLowerCase());
      if (
        lc.includes("hari") &&
        (lc.includes("tanggal") || lc.includes("tgl")) &&
        (lc.includes("mapel") || lc.includes("matkul") || lc.includes("mata kuliah"))
      ) {
        headerRowIdx = r;
        foundStructuredHeader = true;
        break;
      }
    }
  }

  const metadata: { matkul?: string; dosen?: string; jumlahPertemuan?: number } = {};
  for (let r = 0; r < headerRowIdx; r++) {
    const cells = matrix[r].map(normCell);
    for (let c = 0; c < cells.length; c++) {
      const key = cells[c].toLowerCase().replace(/[:]/g, "").trim();
      if (!key) continue;
      const nextVal = cells.slice(c + 1).find((v) => v.length > 0);
      if (!nextVal) continue;
      if ((key === "materi" || key === "mata kuliah" || key === "matkul") && !metadata.matkul) {
        metadata.matkul = nextVal;
      } else if ((key === "dosen" || key === "pengampu" || key === "dosen pengampu") && !metadata.dosen) {
        metadata.dosen = nextVal;
      } else if (key === "jumlah pertemuan" && !metadata.jumlahPertemuan) {
        const parsed = parseInt(nextVal, 10);
        if (!isNaN(parsed) && parsed > 0) metadata.jumlahPertemuan = parsed;
      }
    }
  }

  const primaryRow = matrix[headerRowIdx].map(normCell);
  const nextRow = matrix[headerRowIdx + 1]?.map(normCell);
  let hasSubHeader = false;
  if (foundStructuredHeader && nextRow) {
    const checkIdx = namaColIdx !== -1 ? namaColIdx : 0;
    const namaNextEmpty = !nextRow[checkIdx];
    const hasNumericSubCols = nextRow.some((c) => /^\d{1,2}$/.test(c));
    if (namaNextEmpty && hasNumericSubCols) {
      hasSubHeader = true;
    }
  }

  const colCount = Math.max(primaryRow.length, hasSubHeader && nextRow ? nextRow.length : 0);
  const headers: string[] = [];
  const usedHeaderNames = new Map<string, number>();
  let currentGroupPrimary = "";
  let tugasWeightHint: number | undefined;
  for (let c = 0; c < colCount; c++) {
    const p = primaryRow[c] || "";
    const s = hasSubHeader && nextRow ? nextRow[c] || "" : "";
    if (p) currentGroupPrimary = p;
    let hName = "";
    if (hasSubHeader) {
      if (/^\d{1,2}$/.test(s)) {
        hName = `P${s}`;
        const pct = extractPercentFromText(p || currentGroupPrimary);
        if (pct && tugasWeightHint === undefined) {
          tugasWeightHint = pct;
        }
      } else if (p && s && p.toLowerCase() !== s.toLowerCase()) {
        hName = `${p} (${s})`;
      } else {
        hName = p || s;
      }
      if (SUMMARY_CELL_RE.test(s) && tugasWeightHint === undefined) {
        const grp = p || currentGroupPrimary;
        if (/(tugas|kuis|quiz|pertemuan|latihan|praktik)/i.test(grp)) {
          const pct = extractPercentFromText(grp);
          if (pct) tugasWeightHint = pct;
        }
      }
    } else {
      hName = p;
      if (/(tugas|kuis|quiz|pertemuan|latihan)/i.test(p) && !/ujian|uts|uas|asses?men/i.test(p)) {
        const pct = extractPercentFromText(p);
        if (pct && tugasWeightHint === undefined) tugasWeightHint = pct;
      }
    }
    if (!hName) hName = `Kolom_${c + 1}`;
    const count = usedHeaderNames.get(hName) || 0;
    usedHeaderNames.set(hName, count + 1);
    headers.push(count > 0 ? `${hName}_${count + 1}` : hName);
  }

  const dataStartIdx = headerRowIdx + (hasSubHeader ? 2 : 1);
  const rows: Record<string, string>[] = [];
  for (let r = dataStartIdx; r < matrix.length; r++) {
    const vals = matrix[r];
    if (!vals || vals.every((v) => !v.trim())) continue;
    if (namaColIdx !== -1) {
      const namaVal = normCell(vals[namaColIdx] || "");
      const hasSummary = vals.some((v) => SUMMARY_CELL_RE.test(normCell(v)));
      if (!namaVal || SUMMARY_CELL_RE.test(namaVal) || (hasSummary && !namaVal)) {
        continue;
      }
    }
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (vals[idx] ?? "").trim();
    });
    rows.push(obj);
  }

  const rawPreviewRows = matrix.slice(0, 10).map((r) => r.slice(0, 12).map(normCell));

  return {
    headers,
    rows,
    metadata: Object.keys(metadata).length ? metadata : undefined,
    ...(tugasWeightHint !== undefined ? { tugasWeightHint } : {}),
    rawPreviewRows,
    detectedHeaderRow: headerRowIdx + 1,
  };
}

function cleanExamDisplayLabel(header: string): string {
  const cleaned = String(header || "")
    .replace(/\r?\n/g, " ")
    .replace(/\s*\(\s*\d+(?:[.,]\d+)?\s*%\s*\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || String(header || "").trim();
}

function slugifyExamKey(label: string, usedKeys: Set<string>): string {
  const base =
    cleanExamDisplayLabel(label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "ujian";
  let candidate = base;
  let n = 2;
  while (usedKeys.has(candidate)) {
    candidate = `${base}_${n++}`;
  }
  usedKeys.add(candidate);
  return candidate;
}

const SUMMARY_SKIP_RE =
  /(rata-rata|rata2|average|total\s*nilai|nilai\s*akhir|jumlah|huruf|grade|rank|peringkat|status|nilai terendah|nilai tertinggi)/i;
const EXAM_HEADER_RE =
  /\b(asses?men[t]?|asesmen|ujian|uts|uas|pts|pas|evaluasi|tryout|try\s*out|ukom|kompetensi|remedial|project|proyek|post[\s_-]*test|pre[\s_-]*test|final|midterm)\b/i;

export function autoDetectNilaiMapping(
  headers: string[],
  rows: Record<string, string>[],
  options?: { tugasWeightHint?: number },
): NilaiSheetColumnMapping & { suggestedBobot?: BobotNilaiMatkul } {
  const findCol = (candidates: string[]) => headers.find((h) => candidates.includes(normHeaderKey(h)));
  const findColMatch = (re: RegExp) =>
    headers.find((h) => !SUMMARY_SKIP_RE.test(normHeaderKey(h)) && re.test(normHeaderKey(h)));

  const noCol = findCol(["no", "no."]);
  const noIndukCol = findCol(["no_induk", "no. induk", "no induk", "nim", "nis", "id"]);
  const namaCol =
    findCol([
      "nama",
      "nama_santri",
      "nama santri",
      "nama_mahasantri",
      "nama mahasantri",
      "nama mahasiswa",
      "nama siswa",
      "nama peserta",
      "nama lengkap",
      "mahasantri",
      "name",
    ]) ||
    findColMatch(/^nama[\s_.]*(santri|mahasantri|mahasiswa|siswa|peserta|lengkap)?$/i) ||
    findColMatch(/nama/i) ||
    "";
  const usernameCol = findCol(["username", "telegram", "uname", "akun telegram"]);
  const komentarCol = findCol(["komentar", "catatan", "comment", "keterangan"]);

  const utsPraktikCol =
    findCol(["uts_praktik", "uts praktik", "uts praktek", "praktik uts", "praktek uts"]) ||
    findColMatch(/^(?:uts[\s_.-]*prakti?k|prakti?k[\s_.-]*uts|ujian[\s_.-]*prakti?k[\s_.-]*1)\b/i);
  const uasPraktikCol =
    findCol(["uas_praktik", "uas praktik", "uas praktek", "praktik uas", "praktek uas"]) ||
    findColMatch(/^(?:uas[\s_.-]*prakti?k|prakti?k[\s_.-]*uas|ujian[\s_.-]*prakti?k[\s_.-]*2)\b/i);

  const utsQuizCol =
    findCol(["uts_quiz", "uts quiz", "uts teori", "uts", "pts", "midterm", "ujian 1"]) ||
    headers.find(
      (h) =>
        h !== utsPraktikCol &&
        !SUMMARY_SKIP_RE.test(normHeaderKey(h)) &&
        /^(?:uts(?:[\s_.-]*(?:quiz|teori))?|pts|midterm|ujian\s*1)\b/i.test(normHeaderKey(h)),
    );
  const uasQuizCol =
    findCol(["uas_quiz", "uas quiz", "uas teori", "uas", "pas", "final", "ujian 2"]) ||
    headers.find(
      (h) =>
        h !== uasPraktikCol &&
        !SUMMARY_SKIP_RE.test(normHeaderKey(h)) &&
        /^(?:uas(?:[\s_.-]*(?:quiz|teori))?|pas|final|ujian\s*2)\b/i.test(normHeaderKey(h)),
    );

  const ujianMap: Array<{ header: string; key: string; label?: string }> = [];
  const usedExamHeaders = new Set<string>();
  const usedExamKeys = new Set<string>(["uts_quiz", "uts_praktik", "uas_quiz", "uas_praktik"]);

  const pushStandardExam = (header: string | undefined, key: string) => {
    if (!header || usedExamHeaders.has(header)) return;
    usedExamHeaders.add(header);
    ujianMap.push({ header, key, label: cleanExamDisplayLabel(header) });
  };
  pushStandardExam(utsQuizCol, "uts_quiz");
  pushStandardExam(utsPraktikCol, "uts_praktik");
  pushStandardExam(uasQuizCol, "uas_quiz");
  pushStandardExam(uasPraktikCol, "uas_praktik");

  const identityReserved = new Set(
    [noCol, noIndukCol, namaCol, usernameCol, komentarCol].filter(Boolean),
  );

  for (const h of headers) {
    if (identityReserved.has(h) || usedExamHeaders.has(h)) continue;
    const lc = normHeaderKey(h);
    if (SUMMARY_SKIP_RE.test(lc)) continue;
    if (EXAM_HEADER_RE.test(lc)) {
      usedExamHeaders.add(h);
      ujianMap.push({
        header: h,
        key: slugifyExamKey(h, usedExamKeys),
        label: cleanExamDisplayLabel(h),
      });
    }
  }

  const pertemuanMap: Array<{ header: string; pKey: string }> = [];
  for (const h of headers) {
    if (identityReserved.has(h) || usedExamHeaders.has(h)) continue;
    const lc = normHeaderKey(h);
    if (SUMMARY_SKIP_RE.test(lc)) continue;
    const pMatch =
      lc.match(/^(?:p|pertemuan|tugas|kuis|quiz|praktik|praktikum|latihan|nilai)[\s_.-]*(\d+)$/i) ||
      lc.match(/^(\d+)$/);
    if (pMatch) {
      pertemuanMap.push({ header: h, pKey: pMatch[1] });
    }
  }

  // Fallback for custom sheet column names (e.g. "Quiz SQL", "Project Web", "ERD")
  if (pertemuanMap.length === 0 && rows.length > 0) {
    const reservedSet = new Set([
      ...identityReserved,
      ...usedExamHeaders,
    ]);
    const skipHeaderRe = /^(rata-rata|rata2|average|huruf|grade|rank|peringkat|jumlah|total|min|max|status|kelas|jurusan)/i;
    let nextP = 1;
    for (const h of headers) {
      if (reservedSet.has(h) || skipHeaderRe.test(normHeaderKey(h)) || SUMMARY_SKIP_RE.test(normHeaderKey(h))) continue;
      const sampleVals = rows
        .slice(0, 15)
        .map((r) => (r[h] || "").replace(",", ".").trim())
        .filter((v) => v !== "" && v !== "-");
      if (!sampleVals.length) continue;
      const numericHits = sampleVals.filter((v) => {
        const n = Number(v);
        return !isNaN(n) && n >= 0 && n <= 100;
      }).length;
      if (numericHits / sampleVals.length >= 0.6) {
        pertemuanMap.push({ header: h, pKey: String(nextP++) });
      }
    }
  }

  // Auto-detect percentage weights (e.g. "Tugas & Kuis (40%)", "Ujian 1 (30%)", "Ujian 2 (30%)")
  let suggestedBobot: BobotNilaiMatkul | undefined;
  let tugasPct = options?.tugasWeightHint;
  if (tugasPct === undefined) {
    for (const h of headers) {
      const lc = normHeaderKey(h);
      if (/(tugas|kuis|quiz|pertemuan)/i.test(lc) && !EXAM_HEADER_RE.test(lc)) {
        const pct = extractPercentFromText(h);
        if (pct) {
          tugasPct = pct;
          break;
        }
      }
    }
  }

  const examWeights: Record<string, number> = {};
  let examWeightSum = 0;
  for (const uItem of ujianMap) {
    const pct = extractPercentFromText(uItem.header);
    if (pct) {
      examWeights[uItem.key] = pct;
      examWeightSum += pct;
    }
  }

  if (tugasPct !== undefined && Object.keys(examWeights).length > 0) {
    const total = tugasPct + examWeightSum;
    if (total >= 50 && total <= 100.5) {
      suggestedBobot = {
        mode: "per_komponen",
        tugasPersen: tugasPct,
        komponenUjianPersen: examWeights,
        bulatkanTugas: true,
        desimal: 2,
      };
    }
  } else if (tugasPct !== undefined) {
    // Check summary header like "Rata-rata Ujian (45%)" or "Nilai Ujian (45%)"
    for (const h of headers) {
      const lc = normHeaderKey(h);
      if (/^(?:rata[\s_-]*(?:rata)?\s+)?(?:nilai\s+)?(?:ujian|uts\s*[\/&+]\s*uas)/i.test(lc)) {
        const pct = extractPercentFromText(h);
        if (pct && tugasPct + pct >= 50 && tugasPct + pct <= 100.5) {
          suggestedBobot = {
            mode: "tugas_dan_ujian_avg",
            tugasPersen: tugasPct,
            ujianAvgPersen: pct,
            bulatkanTugas: true,
            desimal: 2,
          };
          break;
        }
      }
    }
  }

  return {
    namaCol,
    ...(noCol ? { noCol } : {}),
    ...(noIndukCol ? { noIndukCol } : {}),
    ...(usernameCol ? { usernameCol } : {}),
    ...(komentarCol ? { komentarCol } : {}),
    ...(utsQuizCol ? { utsQuizCol } : {}),
    ...(utsPraktikCol ? { utsPraktikCol } : {}),
    ...(uasQuizCol ? { uasQuizCol } : {}),
    ...(uasPraktikCol ? { uasPraktikCol } : {}),
    ujianMap,
    pertemuanMap,
    ...(suggestedBobot ? { suggestedBobot } : {}),
  };
}

export function syncSnapshotForMatkulKelas(db: BotDatabase, matkulName: string, kelasKey: string) {
  const srcMatkul = db.nilai.find((x) => x.matkul.toLowerCase() === matkulName.toLowerCase());
  if (!srcMatkul) return;
  const srcArr = srcMatkul.kelas.find((ko) => Array.isArray(ko[kelasKey]))?.[kelasKey];
  if (!srcArr) return;
  const clonedArr: SantriNilai[] = JSON.parse(JSON.stringify(srcArr));

  let snapMatkul = db.snapshotNilai.find((x) => x.matkul.toLowerCase() === matkulName.toLowerCase());
  if (!snapMatkul) {
    snapMatkul = {
      matkul: srcMatkul.matkul,
      dosen: srcMatkul.dosen,
      jumlah_pertemuan: srcMatkul.jumlah_pertemuan,
      ...(srcMatkul.ujian_labels ? { ujian_labels: { ...srcMatkul.ujian_labels } } : {}),
      ...(srcMatkul.bobot_nilai ? { bobot_nilai: JSON.parse(JSON.stringify(srcMatkul.bobot_nilai)) } : {}),
      kelas: [{ [kelasKey]: clonedArr }],
    };
    db.snapshotNilai.push(snapMatkul);
    return;
  }
  if (srcMatkul.ujian_labels) {
    snapMatkul.ujian_labels = { ...(snapMatkul.ujian_labels || {}), ...srcMatkul.ujian_labels };
  }
  if (srcMatkul.bobot_nilai) {
    snapMatkul.bobot_nilai = JSON.parse(JSON.stringify(srcMatkul.bobot_nilai));
  } else {
    delete snapMatkul.bobot_nilai;
  }
  const snapKelasObj = snapMatkul.kelas.find((ko) => Array.isArray(ko[kelasKey]));
  if (snapKelasObj) {
    snapKelasObj[kelasKey] = clonedArr;
  } else {
    snapMatkul.kelas.push({ [kelasKey]: clonedArr });
  }
}

export async function importNilaiFromCsvText(params: {
  db: BotDatabase;
  matkul: string;
  kelasKey: string;
  dosen?: string;
  actorUsername: string;
  actorDisplayName?: string;
  csvText: string;
  kirimNotif?: boolean;
  headerRowHint?: number | null;
  mappingOverride?: Partial<NilaiSheetColumnMapping>;
  sourceTag?: "CSV" | "GOOGLE_SHEET";
}): Promise<
  | {
      ok: true;
      matkul: string;
      kelasKey: string;
      addedCount: number;
      updatedCount: number;
      notified: number;
      totalRows: number;
    }
  | { ok: false; status: number; message: string }
> {
  const { db, kelasKey, csvText, kirimNotif = false, headerRowHint, mappingOverride, sourceTag = "CSV" } = params;
  const targetMatkul = params.matkul.trim();
  const targetKelas = kelasKey.trim().toLowerCase();

  const parsed = parseSpreadsheetCsv(csvText, { headerRowHint });
  const { headers, rows, metadata, tugasWeightHint } = parsed;
  if (!headers.length || !rows.length) {
    return { ok: false, status: 400, message: "Tabel nilai kosong atau format header tidak valid." };
  }

  const autoMap = autoDetectNilaiMapping(headers, rows, { tugasWeightHint });
  const colNama = mappingOverride?.namaCol && headers.includes(mappingOverride.namaCol)
    ? mappingOverride.namaCol
    : autoMap.namaCol;

  if (!colNama) {
    return {
      ok: false,
      status: 400,
      message: "Kolom nama santri tidak ditemukan. Pastikan tabel memiliki kolom nama atau pilih kolom nama di pemetaan kolom.",
    };
  }

  const pickOptionalCol = (overrideVal: string | undefined, fallbackVal: string | undefined) => {
    if (overrideVal === "") return undefined;
    if (overrideVal && headers.includes(overrideVal)) return overrideVal;
    return fallbackVal;
  };

  const colNo = pickOptionalCol(mappingOverride?.noCol, autoMap.noCol);
  const colNoInduk = pickOptionalCol(mappingOverride?.noIndukCol, autoMap.noIndukCol);
  const colUser = pickOptionalCol(mappingOverride?.usernameCol, autoMap.usernameCol);
  const colKomentarUmum = pickOptionalCol(mappingOverride?.komentarCol, autoMap.komentarCol);
  const colUtsQuiz = pickOptionalCol(mappingOverride?.utsQuizCol, autoMap.utsQuizCol);
  const colUtsPraktik = pickOptionalCol(mappingOverride?.utsPraktikCol, autoMap.utsPraktikCol);
  const colUasQuiz = pickOptionalCol(mappingOverride?.uasQuizCol, autoMap.uasQuizCol);
  const colUasPraktik = pickOptionalCol(mappingOverride?.uasPraktikCol, autoMap.uasPraktikCol);

  const pertemuanCols =
    mappingOverride?.pertemuanMap && mappingOverride.pertemuanMap.length > 0
      ? mappingOverride.pertemuanMap.filter((p) => headers.includes(p.header) && p.pKey.trim())
      : autoMap.pertemuanMap;

  // Build resolved exam columns from ujianMap or legacy 4 slots + autoMap.ujianMap
  const resolvedUjianCols: Array<{ header: string; key: string; label: string }> = [];
  const usedUjianKeys = new Set<string>();
  const usedUjianHeaders = new Set<string>();

  if (Array.isArray(mappingOverride?.ujianMap) && mappingOverride.ujianMap.length > 0) {
    for (const item of mappingOverride.ujianMap) {
      if (!item?.header || !headers.includes(item.header) || usedUjianHeaders.has(item.header)) continue;
      const cleanKey = String(item.key || "")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const finalKey = cleanKey && !usedUjianKeys.has(cleanKey)
        ? (usedUjianKeys.add(cleanKey), cleanKey)
        : slugifyExamKey(item.label || item.header, usedUjianKeys);
      usedUjianHeaders.add(item.header);
      resolvedUjianCols.push({
        header: item.header,
        key: finalKey,
        label: String(item.label || "").trim() || cleanExamDisplayLabel(item.header),
      });
    }
  } else {
    const legacyPairs: Array<[string, string | undefined]> = [
      ["uts_quiz", colUtsQuiz],
      ["uts_praktik", colUtsPraktik],
      ["uas_quiz", colUasQuiz],
      ["uas_praktik", colUasPraktik],
    ];
    for (const [key, header] of legacyPairs) {
      if (!header || !headers.includes(header) || usedUjianHeaders.has(header)) continue;
      usedUjianKeys.add(key);
      usedUjianHeaders.add(header);
      resolvedUjianCols.push({ header, key, label: cleanExamDisplayLabel(header) });
    }
    for (const autoItem of autoMap.ujianMap || []) {
      if (!headers.includes(autoItem.header) || usedUjianHeaders.has(autoItem.header)) continue;
      if (usedUjianKeys.has(autoItem.key)) continue;
      usedUjianKeys.add(autoItem.key);
      usedUjianHeaders.add(autoItem.header);
      resolvedUjianCols.push({
        header: autoItem.header,
        key: autoItem.key,
        label: autoItem.label || cleanExamDisplayLabel(autoItem.header),
      });
    }
  }

  const komentarCols: Record<string, string> = {};
  for (const h of headers) {
    const kMatch = normHeaderKey(h).match(/^(?:k|komentar[\s_-]*p?|catatan[\s_-]*p?)(\d+)$/i);
    if (kMatch) komentarCols[kMatch[1]] = h;
  }

  const effectiveDosen = String(params.dosen || "").trim() || metadata?.dosen || "";
  let m = db.nilai.find((x) => x.matkul.toLowerCase() === targetMatkul.toLowerCase());
  if (!m) {
    const maxP = pertemuanCols.reduce((mx, c) => Math.max(mx, Number(c.pKey) || 0), 0);
    const targetJumlahP = metadata?.jumlahPertemuan || (maxP > 0 ? Math.max(maxP, 14) : undefined);
    const resolvedDosen = effectiveDosen || params.actorDisplayName || `@${params.actorUsername}`;
    m = {
      matkul: targetMatkul,
      dosen: resolvedDosen,
      ...(targetJumlahP ? { jumlah_pertemuan: targetJumlahP } : {}),
      kelas: [{ [targetKelas]: [] }],
    };
    db.nilai.push(m);
  } else if (effectiveDosen && !m.dosen) {
    m.dosen = effectiveDosen;
  }

  if (resolvedUjianCols.length > 0) {
    const nextLabels = { ...(m.ujian_labels || {}) };
    for (const uc of resolvedUjianCols) {
      nextLabels[uc.key] = uc.label;
    }
    m.ujian_labels = nextLabels;
  }
  if (!m.bobot_nilai && autoMap.suggestedBobot) {
    m.bobot_nilai = autoMap.suggestedBobot;
  }

  let arr: SantriNilai[] | undefined;
  for (const ko of m.kelas) {
    if (Array.isArray(ko[targetKelas])) {
      arr = ko[targetKelas];
      break;
    }
  }
  if (!arr) {
    arr = [];
    m.kelas.push({ [targetKelas]: arr });
  }

  let addedCount = 0;
  let updatedCount = 0;
  let notified = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const nama = (row[colNama] || "").trim();
    if (!nama) continue;

    const noIndukRaw = colNoInduk ? (row[colNoInduk] || "").trim() : "";
    const usernameRaw = colUser ? (row[colUser] || "").replace(/^@/, "").trim() || null : null;
    const noVal = colNo ? parseInt(row[colNo], 10) : NaN;

    const matchedUser = findBestBotUserForSantri(db, {
      no_induk: noIndukRaw,
      username: usernameRaw,
      nama,
    });
    const resolvedNoInduk = noIndukRaw || matchedUser?.no_induk || "";
    const resolvedUsername = matchedUser?.username || usernameRaw || null;

    let santri = arr.find(
      (s) =>
        (resolvedNoInduk && s.no_induk === resolvedNoInduk) ||
        (resolvedUsername && s.username && s.username.toLowerCase() === resolvedUsername.toLowerCase()) ||
        s.nama.toLowerCase() === nama.toLowerCase(),
    );

    if (!santri) {
      santri = {
        no: !isNaN(noVal) ? noVal : arr.length + 1,
        no_induk: resolvedNoInduk || `${Date.now().toString().slice(-6)}${i + 1}`,
        nama,
        username: resolvedUsername,
        backup_id: matchedUser ? ensureFallbackIdentity(matchedUser) : null,
        chat_id: matchedUser?.id || null,
        nilai_pertemuan: {},
        ujian: { uts_quiz: null, uts_praktik: null, uas_quiz: null, uas_praktik: null },
        uts_quiz: null,
        uts_praktik: null,
        uas_quiz: null,
        uas_praktik: null,
      };
      arr.push(santri);
      addedCount++;
    } else {
      if (matchedUser) {
        santri.chat_id = matchedUser.id;
        santri.backup_id = ensureFallbackIdentity(matchedUser);
        santri.username = matchedUser.username || usernameRaw || null;
      } else if (resolvedUsername) {
        santri.username = resolvedUsername;
      }
      if (!isNaN(noVal)) santri.no = noVal;
      updatedCount++;
    }

    if (!santri.nilai_pertemuan) santri.nilai_pertemuan = {};
    if (!santri.ujian) santri.ujian = {};
    const changedNotes: string[] = [];
    for (const pc of pertemuanCols) {
      const rawScore = (row[pc.header] || "").replace(",", ".").trim();
      const kCol = komentarCols[pc.pKey];
      const rawKomen = kCol
        ? (row[kCol] || "").trim()
        : colKomentarUmum
          ? (row[colKomentarUmum] || "").trim()
          : undefined;
      const oldScore = santri.nilai_pertemuan[pc.pKey]?.nilai ?? null;
      const parsedScore = rawScore === "" || rawScore === "-" ? null : Number(rawScore);

      if (parsedScore !== null && !isNaN(parsedScore)) {
        const bounded = Math.max(0, Math.min(100, parsedScore));
        santri.nilai_pertemuan[pc.pKey] = {
          nilai: bounded,
          komentar: rawKomen !== undefined ? rawKomen : santri.nilai_pertemuan[pc.pKey]?.komentar || "",
        };
        if (bounded !== oldScore) {
          changedNotes.push(`P${pc.pKey}: ${oldScore ?? "—"} → <b>${bounded}</b>`);
        }
      } else if (rawKomen !== undefined) {
        if (!santri.nilai_pertemuan[pc.pKey]) {
          santri.nilai_pertemuan[pc.pKey] = { nilai: oldScore, komentar: rawKomen };
        } else {
          santri.nilai_pertemuan[pc.pKey].komentar = rawKomen;
        }
      }
    }

    const parseOpt = (col?: string) => {
      if (!col) return undefined;
      const v = (row[col] || "").replace(",", ".").trim();
      if (v === "" || v === "-") return null;
      const n = Number(v);
      return isNaN(n) ? undefined : Math.max(0, Math.min(100, n));
    };

    for (const uc of resolvedUjianCols) {
      const parsedVal = parseOpt(uc.header);
      if (parsedVal === undefined) continue;
      const oldExamScore =
        santri.ujian[uc.key] ??
        (uc.key === "uts_quiz"
          ? santri.uts_quiz
          : uc.key === "uts_praktik"
            ? santri.uts_praktik
            : uc.key === "uas_quiz"
              ? santri.uas_quiz
              : uc.key === "uas_praktik"
                ? santri.uas_praktik
                : null) ??
        null;

      santri.ujian[uc.key] = parsedVal;
      if (uc.key === "uts_quiz") santri.uts_quiz = parsedVal;
      else if (uc.key === "uts_praktik") santri.uts_praktik = parsedVal;
      else if (uc.key === "uas_quiz") santri.uas_quiz = parsedVal;
      else if (uc.key === "uas_praktik") santri.uas_praktik = parsedVal;

      if (parsedVal !== null && parsedVal !== oldExamScore) {
        changedNotes.push(`${uc.label}: ${oldExamScore ?? "—"} → <b>${parsedVal}</b>`);
      }
    }

    if (kirimNotif && changedNotes.length > 0) {
      const u = db.users.find((usr) => {
        if (santri!.chat_id && usr.id === santri!.chat_id) return true;
        if (santri!.username && usr.username && usr.username.toLowerCase() === santri!.username.toLowerCase()) return true;
        if (santri!.backup_id && (usr.backup_id || `ptk_${usr.id}`).toLowerCase() === santri!.backup_id.toLowerCase()) return true;
        if (santri!.no_induk && usr.no_induk === santri!.no_induk) return true;
        return false;
      });
      if (u) {
        await dispatchTelegramMessage({
          chatId: u.id,
          targetLabel: u.username ? `@${u.username}` : `${santri.nama} (${ensureFallbackIdentity(u)})`,
          type: "notif",
          text: `📥 <b>Update Nilai ${sourceTag === "GOOGLE_SHEET" ? "Spreadsheet" : "CSV"} — ${m.matkul}</b>\n${changedNotes.join("\n")}`,
          userId: u.id,
        });
        notified++;
      }
    }
  }

  recalcAllNilai(db.nilai);
  if (!kirimNotif) {
    syncSnapshotForMatkulKelas(db, m.matkul, targetKelas);
  }
  saveDb();
  writeLog(
    sourceTag === "GOOGLE_SHEET" ? "NILAI_SYNC_SHEET" : "NILAI_IMPORT_CSV",
    `@${params.actorUsername} menyinkronkan ${sourceTag === "GOOGLE_SHEET" ? "Google Sheets" : "CSV"} ke ${m.matkul} (${targetKelas.toUpperCase()}): ${addedCount} baru, ${updatedCount} diperbarui`,
  );

  return {
    ok: true,
    matkul: m.matkul,
    kelasKey: targetKelas,
    addedCount,
    updatedCount,
    notified,
    totalRows: rows.length,
  };
}
