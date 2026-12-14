function friendlyHttpError(status: number, serverMessage?: string): string {
  const clean = String(serverMessage || "").trim();
  const looksTechnical =
    !clean ||
    /^(request error|failed to fetch|networkerror|unexpected token|syntaxerror|econnrefused|bad request)/i.test(
      clean,
    );

  if (!looksTechnical) return clean;

  if (status === 400) return "Data yang dikirim belum sesuai. Periksa kembali isian Anda.";
  if (status === 401) return "Sesi login Anda telah berakhir. Silakan masuk kembali.";
  if (status === 403) return "Maaf, Anda tidak memiliki akses untuk melakukan tindakan ini.";
  if (status === 404) return "Data yang Anda cari tidak ditemukan.";
  if (status === 413) return "Ukuran file terlalu besar untuk diproses. Perkecil ukuran file lalu coba lagi.";
  if (status === 429) return "Permintaan terlalu sering. Silakan tunggu beberapa detik lalu coba lagi.";
  if (status >= 500) {
    return "Terjadi gangguan sementara pada server. Silakan coba beberapa saat lagi.";
  }
  return "Permintaan belum dapat diproses. Silakan coba lagi.";
}

export async function apiFetch<T = Record<string, unknown>>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch {
    throw new Error("Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(friendlyHttpError(res.status, (data as { message?: string }).message));
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return data as T;
}

export function formatDateWib(ms?: number | null): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, "");
}
