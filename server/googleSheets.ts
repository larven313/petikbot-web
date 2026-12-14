const TRUSTED_GOOGLE_HOST_RE = /^(docs\.google\.com|[a-z0-9-]+\.googleusercontent\.com)$/i;
const SHEET_ID_RE = /^[a-zA-Z0-9_-]{10,160}$/;

export function normalizeGoogleSheetCsvUrl(
  rawInput: string,
): { ok: true; exportCsvUrl: string; gid?: string } | { ok: false; message: string } {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    return { ok: false, message: "Masukkan tautan Google Sheets terlebih dahulu." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      message: "Format tautan tidak valid. Pastikan menempel URL lengkap dari Google Sheets (https://docs.google.com/spreadsheets/...).",
    };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, message: "Tautan Google Sheets wajib menggunakan protokol https://." };
  }

  if (parsed.hostname.toLowerCase() !== "docs.google.com") {
    return {
      ok: false,
      message: "Tautan harus berasal dari domain docs.google.com/spreadsheets/...",
    };
  }

  // Case 1: Published to web (/spreadsheets/d/e/<PUB_ID>/pub...)
  const pubMatch = parsed.pathname.match(/^\/spreadsheets\/d\/e\/([^/]+)(?:\/(pub|pubhtml|export))?\/?$/i);
  if (pubMatch) {
    const pubId = pubMatch[1];
    if (!SHEET_ID_RE.test(pubId)) {
      return { ok: false, message: "ID publikasi Google Sheets tidak valid." };
    }
    const gidParam = parsed.searchParams.get("gid") || (parsed.hash.match(/gid=(\d+)/)?.[1] ?? "");
    const out = new URL(`https://docs.google.com/spreadsheets/d/e/${pubId}/pub`);
    out.searchParams.set("output", "csv");
    if (gidParam && /^\d+$/.test(gidParam)) {
      out.searchParams.set("gid", gidParam);
      out.searchParams.set("single", "true");
    }
    return { ok: true, exportCsvUrl: out.toString(), gid: gidParam || undefined };
  }

  // Case 2: Standard spreadsheet link (/spreadsheets/d/<ID>/...)
  const stdMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([^/]+)(?:\/.*)?$/i);
  if (stdMatch) {
    const sheetId = stdMatch[1];
    if (!SHEET_ID_RE.test(sheetId)) {
      return { ok: false, message: "ID Google Sheets pada tautan tidak dikenali." };
    }
    const gidParam = parsed.searchParams.get("gid") || (parsed.hash.match(/gid=(\d+)/)?.[1] ?? "0");
    const safeGid = /^\d+$/.test(gidParam) ? gidParam : "0";
    const out = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/export`);
    out.searchParams.set("format", "csv");
    out.searchParams.set("gid", safeGid);
    return { ok: true, exportCsvUrl: out.toString(), gid: safeGid };
  }

  return {
    ok: false,
    message:
      "URL tidak mengarah ke dokumen Google Sheets. Contoh yang benar: https://docs.google.com/spreadsheets/d/.../edit",
  };
}

export async function fetchGoogleSheetCsv(
  rawUrl: string,
): Promise<{ ok: true; csvText: string; exportCsvUrl: string } | { ok: false; status: number; message: string }> {
  const normalized = normalizeGoogleSheetCsvUrl(rawUrl);
  if (!normalized.ok) {
    return { ok: false, status: 400, message: normalized.message };
  }

  let currentUrl = normalized.exportCsvUrl;
  const maxRedirects = 4;

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const target = new URL(currentUrl);
      if (target.protocol !== "https:" || !TRUSTED_GOOGLE_HOST_RE.test(target.hostname)) {
        if (target.hostname.toLowerCase().includes("accounts.google.com")) {
          return {
            ok: false,
            status: 403,
            message:
              "Spreadsheet masih bersifat privat. Ubah akses Bagikan (Share) menjadi 'Siapa saja yang memiliki link dapat melihat' (Anyone with the link: Viewer).",
          };
        }
        return {
          ok: false,
          status: 400,
          message: "Redirect tautan mengarah ke domain di luar Google Sheets yang diizinkan.",
        };
      }

      const res = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: "text/csv,text/plain,*/*",
          "User-Agent": "PeTIK-Portal-SheetSync/1.0",
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          return { ok: false, status: 502, message: "Respon redirect Google Sheets tidak valid." };
        }
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.hostname.toLowerCase().includes("accounts.google.com")) {
          return {
            ok: false,
            status: 403,
            message:
              "Spreadsheet masih bersifat privat. Ubah akses Bagikan (Share) menjadi 'Siapa saja yang memiliki link dapat melihat' (Anyone with the link: Viewer).",
          };
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          status: 403,
          message:
            "Spreadsheet tidak dapat diakses (Privat). Ubah setelan Bagikan menjadi 'Siapa saja yang memiliki link dapat melihat' atau gunakan 'Publish to web (CSV)'.",
        };
      }

      if (res.status === 404) {
        return {
          ok: false,
          status: 404,
          message: "Spreadsheet atau tab sheet (gid) tidak ditemukan. Periksa kembali tautan Anda.",
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          status: 502,
          message: `Google Sheets mengembalikan status ${res.status}. Coba lagi beberapa saat lagi.`,
        };
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const body = await res.text();
      const trimmedHead = body.trim().slice(0, 200).toLowerCase();

      if (
        contentType.includes("text/html") ||
        trimmedHead.startsWith("<!doctype html") ||
        trimmedHead.startsWith("<html")
      ) {
        return {
          ok: false,
          status: 403,
          message:
            "Tautan mengembalikan halaman HTML, bukan CSV. Pastikan akses Bagikan disetel ke 'Anyone with the link can view' atau pakai link Publish to web (CSV).",
        };
      }

      if (!body.trim()) {
        return {
          ok: false,
          status: 400,
          message: "Tab spreadsheet yang dipilih kosong.",
        };
      }

      return { ok: true, csvText: body, exportCsvUrl: normalized.exportCsvUrl };
    }

    return { ok: false, status: 502, message: "Terlalu banyak pengalihan saat mengambil spreadsheet." };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      status: 504,
      message: isTimeout
        ? "Koneksi ke Google Sheets melewati batas waktu. Silakan coba lagi."
        : "Gagal mengambil data dari Google Sheets. Pastikan server terhubung ke internet dan tautan benar.",
    };
  }
}
