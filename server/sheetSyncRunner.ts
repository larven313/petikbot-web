import { recordError } from "./errorLogger";
import { fetchGoogleSheetCsv } from "./googleSheets";
import { importNilaiFromCsvText } from "./nilaiCsvImporter";
import { getDb, saveDb } from "./store";
import type { NilaiSheetSource } from "./types";

const activeSyncIds = new Set<string>();

export async function syncSingleNilaiSheet(
  source: NilaiSheetSource,
  actorUsername: string,
  actorDisplayName?: string,
): Promise<
  | {
      ok: true;
      addedCount: number;
      updatedCount: number;
      notified: number;
      totalRows: number;
      matkul: string;
      kelasKey: string;
      summary: string;
    }
  | { ok: false; status: number; message: string }
> {
  if (activeSyncIds.has(source.id)) {
    return {
      ok: false,
      status: 409,
      message: "Sinkronisasi spreadsheet ini sedang berlangsung. Tunggu beberapa detik.",
    };
  }

  activeSyncIds.add(source.id);
  const db = getDb();
  try {
    const fetched = await fetchGoogleSheetCsv(source.sheetUrl);
    if (!fetched.ok) {
      source.lastSyncedAt = Date.now();
      source.lastSyncStatus = "error";
      source.lastError = fetched.message;
      saveDb();
      return { ok: false, status: fetched.status, message: fetched.message };
    }

    const imported = await importNilaiFromCsvText({
      db,
      matkul: source.matkul,
      kelasKey: source.kelasKey,
      dosen: source.dosen,
      actorUsername,
      actorDisplayName,
      csvText: fetched.csvText,
      kirimNotif: source.kirimNotif,
      headerRowHint: source.headerRowHint,
      mappingOverride: source.mapping,
      sourceTag: "GOOGLE_SHEET",
    });

    if (!imported.ok) {
      source.lastSyncedAt = Date.now();
      source.lastSyncStatus = "error";
      source.lastError = imported.message;
      saveDb();
      return { ok: false, status: imported.status, message: imported.message };
    }

    const summary = `${imported.addedCount} baru, ${imported.updatedCount} diperbarui (${imported.totalRows} baris)`;
    source.exportCsvUrl = fetched.exportCsvUrl;
    source.lastSyncedAt = Date.now();
    source.lastSyncStatus = "ok";
    source.lastSyncSummary = summary;
    source.lastError = null;
    saveDb();

    return {
      ok: true,
      addedCount: imported.addedCount,
      updatedCount: imported.updatedCount,
      notified: imported.notified,
      totalRows: imported.totalRows,
      matkul: imported.matkul,
      kelasKey: imported.kelasKey,
      summary,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal menyinkronkan spreadsheet.";
    source.lastSyncedAt = Date.now();
    source.lastSyncStatus = "error";
    source.lastError = msg;
    saveDb();
    recordError({
      source: "server",
      severity: "error",
      code: "GOOGLE_SHEET_SYNC_ERROR",
      message: `Gagal sinkronisasi sheet ${source.matkul} (${source.kelasKey}): ${msg}`,
      stack: err instanceof Error ? err.stack : undefined,
      context: { sheetId: source.id, matkul: source.matkul, kelasKey: source.kelasKey },
    });
    return { ok: false, status: 500, message: "Terjadi gangguan saat menyinkronkan spreadsheet." };
  } finally {
    activeSyncIds.delete(source.id);
  }
}

export async function runScheduledSheetSyncs(): Promise<void> {
  const db = getDb();
  const sources = db.nilaiSheetSources || [];
  const now = Date.now();

  for (const src of sources) {
    if (!src.enabled || !src.autoSyncMinutes || src.autoSyncMinutes <= 0) continue;
    const dueMs = src.autoSyncMinutes * 60 * 1000;
    const last = src.lastSyncedAt || 0;
    if (now - last < dueMs) continue;
    await syncSingleNilaiSheet(src, src.createdBy || "auto_sync");
  }
}
