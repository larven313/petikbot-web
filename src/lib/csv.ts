export interface ParsedCsvPreview {
  headers: string[];
  rows: Record<string, string>[];
  delimiter: "," | ";";
  detectedKind: "nilai" | "jadwal";
}

export function parseCsvForPreview(rawText: string): ParsedCsvPreview {
  const clean = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!clean) {
    return { headers: [], rows: [], delimiter: ",", detectedKind: "nilai" };
  }
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) {
    return { headers: [], rows: [], delimiter: ",", detectedKind: "nilai" };
  }

  const first = lines[0];
  const commaCount = (first.match(/,/g) || []).length;
  const semiCount = (first.match(/;/g) || []).length;
  const delimiter: "," | ";" = semiCount > commaCount ? ";" : ",";

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = parseLine(lines[0]).map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const vals = parseLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? "";
    });
    return obj;
  });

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
