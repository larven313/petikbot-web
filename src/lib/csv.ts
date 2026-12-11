export interface ParsedCsvMetadata {
  matkul?: string;
  dosen?: string;
  jumlahPertemuan?: number;
}

export interface ParsedCsvPreview {
  headers: string[];
  rows: Record<string, string>[];
  delimiter: "," | ";";
  detectedKind: "nilai" | "jadwal";
  metadata?: ParsedCsvMetadata;
}

function normalizeHeaderCell(val: string): string {
  return String(val || "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectCsvDelimiter(clean: string): "," | ";" {
  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;
  let linesChecked = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === ",") commaCount++;
      else if (ch === ";") semiCount++;
      else if (ch === "\n") {
        linesChecked++;
        if (linesChecked >= 10) break;
      }
    }
  }
  return semiCount > commaCount ? ";" : ",";
}

function tokenizeCsvMatrix(rawText: string): { matrix: string[][]; delimiter: "," | ";" } {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return { matrix: [], delimiter: "," };

  const delimiter = detectCsvDelimiter(clean);
  const matrix: string[][] = [];
  let row: string[] = [];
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
    } else if (ch === delimiter && !inQuotes) {
      row.push(cur.trim());
      cur = "";
    } else if ((ch === "\r" || ch === "\n") && !inQuotes) {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cur.trim());
      matrix.push(row);
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur.trim());
    matrix.push(row);
  }

  return { matrix, delimiter };
}

const NAMA_HEADER_RE =
  /^(nama|nama[\s_.]*(santri|mahasantri|mahasiswa|siswa|peserta|lengkap)|mahasantri|name)$/i;

const SUMMARY_CELL_RE = /^(rata-rata|rata2|average|jumlah|total|nilai terendah|nilai tertinggi|min|max)$/i;

function isScheduleHeaderRow(cells: string[]): boolean {
  const norm = cells.map((c) => normalizeHeaderCell(c).toLowerCase());
  return (
    norm.includes("hari") &&
    (norm.includes("tanggal") || norm.includes("tgl")) &&
    (norm.includes("mapel") || norm.includes("matkul") || norm.includes("mata kuliah"))
  );
}

export function parseCsvForPreview(rawText: string): ParsedCsvPreview {
  const { matrix, delimiter } = tokenizeCsvMatrix(rawText);
  if (!matrix.length) {
    return { headers: [], rows: [], delimiter, detectedKind: "nilai" };
  }

  let headerRowIdx = 0;
  let namaColIdx = -1;
  let foundStructuredHeader = false;

  const scanLimit = Math.min(matrix.length, 25);
  for (let r = 0; r < scanLimit; r++) {
    const cells = matrix[r].map(normalizeHeaderCell);
    const nIdx = cells.findIndex((c) => NAMA_HEADER_RE.test(c));
    if (nIdx !== -1) {
      headerRowIdx = r;
      namaColIdx = nIdx;
      foundStructuredHeader = true;
      break;
    }
    if (isScheduleHeaderRow(cells)) {
      headerRowIdx = r;
      foundStructuredHeader = true;
      break;
    }
  }

  // Extract metadata banner rows above headerRowIdx (e.g. Materi, Dosen, Jumlah Pertemuan)
  const metadata: ParsedCsvMetadata = {};
  for (let r = 0; r < headerRowIdx; r++) {
    const cells = matrix[r].map(normalizeHeaderCell);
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

  const primaryRow = matrix[headerRowIdx].map(normalizeHeaderCell);
  const nextRow = matrix[headerRowIdx + 1]?.map(normalizeHeaderCell);

  // Detect 2-row merged spreadsheet sub-header (e.g. Tugas & Kuis merged above 1,2,3...Rata-rata)
  let hasSubHeader = false;
  if (foundStructuredHeader && nextRow && namaColIdx !== -1) {
    const namaNextEmpty = !nextRow[namaColIdx];
    const hasNumericSubCols = nextRow.some((c) => /^\d{1,2}$/.test(c));
    if (namaNextEmpty && hasNumericSubCols) {
      hasSubHeader = true;
    }
  }

  const colCount = Math.max(primaryRow.length, hasSubHeader && nextRow ? nextRow.length : 0);
  const headers: string[] = [];
  const usedHeaderNames = new Map<string, number>();

  for (let c = 0; c < colCount; c++) {
    const p = primaryRow[c] || "";
    const s = hasSubHeader && nextRow ? nextRow[c] || "" : "";
    let hName = "";
    if (hasSubHeader) {
      if (/^\d{1,2}$/.test(s)) {
        hName = `P${s}`;
      } else if (p && s && p.toLowerCase() !== s.toLowerCase()) {
        hName = `${p} (${s})`;
      } else {
        hName = p || s;
      }
    } else {
      hName = p;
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
      const namaVal = normalizeHeaderCell(vals[namaColIdx] || "");
      const hasSummary = vals.some((v) => SUMMARY_CELL_RE.test(normalizeHeaderCell(v)));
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

  const lcHeaders = headers.map((h) => h.toLowerCase());
  const isJadwal =
    lcHeaders.includes("hari") &&
    (lcHeaders.includes("tanggal") || lcHeaders.includes("tgl")) &&
    (lcHeaders.includes("mapel") || lcHeaders.includes("matkul") || lcHeaders.includes("mata kuliah"));

  return {
    headers,
    rows,
    delimiter,
    detectedKind: isJadwal ? "jadwal" : "nilai",
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

export const SAMPLE_NILAI_CSV = `no,no_induk,nama,username,P1,P2,P3,komentar,uts_quiz,uts_praktik
1,20260101,Ahmad Fauzan,ahmadfauzan,90,89,93,Konsisten dan rapi,88,92
2,20260102,Bima Pratama,bimapratama,84,86,88,Sudah membaik,82,86
3,20260107,Zaki Alamsyah,zakialamsyah,87,90,91,Santri baru aktif,85,89`;

export const SAMPLE_JADWAL_CSV = `week,hari,tanggal,mapel
1,Senin,2026-12-14,Pemrograman Web
1,Selasa,2026-12-15,Basis Data & API
1,Rabu,2026-12-16,Desain UI/UX
1,Kamis,2026-12-17,Pemrograman Web
1,Jumat,2026-12-18,Uji Kompetensi`;

export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
