import { useEffect, useState, type DragEvent, type ChangeEvent } from "react";
import { Upload, FileSpreadsheet, Download, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import {
  parseCsvForPreview,
  SAMPLE_NILAI_CSV,
  SAMPLE_JADWAL_CSV,
  downloadTextFile,
  type ParsedCsvPreview,
} from "../lib/csv";
import { Modal } from "./Modal";

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  defaultMode?: "nilai" | "jadwal";
  existingMatkulList: string[];
  taughtMatkulList?: string[];
  allMatkulList?: string[];
  existingKelasList: string[];
  defaultMatkul?: string;
  defaultKelas?: string;
  onToast: (msg: string, type?: "ok" | "err") => void;
  onSuccess: (result?: { matkul?: string; kelasKey?: string }) => void;
}

export function CsvImportModal({
  open,
  onClose,
  defaultMode = "nilai",
  existingMatkulList,
  taughtMatkulList = [],
  allMatkulList = [],
  existingKelasList,
  defaultMatkul = "",
  defaultKelas = "ppw",
  onToast,
  onSuccess,
}: CsvImportModalProps) {
  const [importKind, setImportKind] = useState<"nilai" | "jadwal">(defaultMode);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState("");
  const [rawCsv, setRawCsv] = useState("");
  const [preview, setPreview] = useState<ParsedCsvPreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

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

  // Nilai options
  const [useNewMatkul, setUseNewMatkul] = useState(false);
  const [matkul, setMatkul] = useState(
    defaultMatkul || taughtOptions[0] || allSelectableCourses[0] || "",
  );
  const [newMatkulName, setNewMatkulName] = useState("");
  const [dosen, setDosen] = useState("");
  const [kelasKey, setKelasKey] = useState(defaultKelas || kelasOptions[0] || "ppw");
  const [kirimNotif, setKirimNotif] = useState(false);

  // Jadwal options
  const [jurusan, setJurusan] = useState("PPL");
  const [peminatan, setPeminatan] = useState("Pemrograman Web (PPW)");
  const [replaceExisting, setReplaceExisting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setImportKind(defaultMode);
    const preferredMatkul =
      defaultMatkul || taughtOptions[0] || allSelectableCourses[0] || "";
    if (preferredMatkul) {
      const inCatalog = allSelectableCourses.some(
        (m) => m.toLowerCase() === preferredMatkul.toLowerCase(),
      );
      if (inCatalog) {
        const canonical =
          allSelectableCourses.find(
            (m) => m.toLowerCase() === preferredMatkul.toLowerCase(),
          ) || preferredMatkul;
        setUseNewMatkul(false);
        setMatkul(canonical);
      } else {
        setUseNewMatkul(true);
        setNewMatkulName(preferredMatkul);
      }
    } else {
      setUseNewMatkul(true);
    }
    setKelasKey(defaultKelas || kelasOptions[0] || "ppw");
  }, [open, defaultMode, defaultMatkul, defaultKelas]);

  const activeMatkulName = useNewMatkul ? newMatkulName.trim() : matkul;
  const isSelectedMatkulUngraded =
    useNewMatkul || (Boolean(activeMatkulName) && !existingLowerSet.has(activeMatkulName.toLowerCase()));

  function handleCsvLoaded(name: string, text: string) {
    const parsed = parseCsvForPreview(text);
    if (!parsed.headers.length || !parsed.rows.length) {
      onToast("File CSV kosong atau tidak memiliki baris data.", "err");
      return;
    }
    setFileName(name);
    setRawCsv(text);
    setPreview(parsed);
    setImportKind(parsed.detectedKind);
    if (parsed.metadata?.dosen && !dosen) {
      setDosen(parsed.metadata.dosen);
    }
    if (parsed.metadata?.matkul && !defaultMatkul) {
      const matched = allSelectableCourses.find(
        (m) => m.toLowerCase() === parsed.metadata!.matkul!.toLowerCase(),
      );
      if (matched) {
        setUseNewMatkul(false);
        setMatkul(matched);
      }
    }
  }

  function readSelectedFile(file: File | undefined) {
    if (!file) return;
    if (
      !file.name.toLowerCase().endsWith(".csv") &&
      !file.type.includes("csv") &&
      !file.type.includes("text")
    ) {
      onToast("Harap pilih atau jatuhkan file berformat .csv.", "err");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        handleCsvLoaded(file.name, reader.result);
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    readSelectedFile(file);
  }

  function handleFileInput(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    readSelectedFile(file);
    e.target.value = "";
  }

  function clearFile() {
    setFileName("");
    setRawCsv("");
    setPreview(null);
  }

  async function handleDownloadTemplate() {
    if (importKind === "jadwal") {
      downloadTextFile("template_jadwal_kuliah.csv", SAMPLE_JADWAL_CSV);
      return;
    }
    setDownloadingTemplate(true);
    try {
      const params = new URLSearchParams({
        kelas: kelasKey || "ppw",
        ...(activeMatkulName ? { matkul: activeMatkulName } : {}),
      });
      const res = await apiFetch<{
        ok: boolean;
        filename: string;
        csv: string;
        santriCount: number;
      }>(`/api/nilai/template-csv?${params.toString()}`);
      downloadTextFile(res.filename, res.csv);
      if (res.santriCount > 0) {
        onToast(`Template CSV kelas ${kelasKey.toUpperCase()} (${res.santriCount} santri) diunduh.`);
      }
    } catch {
      downloadTextFile(`template_nilai_${kelasKey || "ppw"}.csv`, SAMPLE_NILAI_CSV);
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleSubmit() {
    if (!rawCsv) {
      onToast("Seret dan lepas file CSV terlebih dahulu.", "err");
      return;
    }

    setSubmitting(true);
    try {
      if (importKind === "nilai") {
        const finalMatkul = useNewMatkul ? newMatkulName.trim() : matkul;
        if (!finalMatkul) {
          onToast("Nama mata kuliah wajib diisi.", "err");
          setSubmitting(false);
          return;
        }
        const res = await apiFetch<{
          ok: boolean;
          addedCount: number;
          updatedCount: number;
          notified: number;
          matkul: string;
          kelasKey: string;
        }>("/api/nilai/import-csv", {
          method: "POST",
          body: JSON.stringify({
            matkul: finalMatkul,
            dosen,
            kelasKey,
            csvText: rawCsv,
            kirimNotif,
          }),
        });
        onToast(
          `Import Nilai ${res.matkul} (${res.kelasKey.toUpperCase()}) selesai: ${res.addedCount} santri baru, ${res.updatedCount} diperbarui${
            res.notified ? `, ${res.notified} notif terkirim` : ""
          }.`,
        );
        clearFile();
        onSuccess({ matkul: res.matkul, kelasKey: res.kelasKey });
        onClose();
      } else {
        const res = await apiFetch<{ ok: boolean; weekCount: number; rowCount: number }>(
          "/api/jadwal/import-csv",
          {
            method: "POST",
            body: JSON.stringify({
              jurusan,
              peminatan,
              csvText: rawCsv,
              replaceExisting,
            }),
          },
        );
        onToast(`Import Jadwal selesai: ${res.rowCount} entri (${res.weekCount} pekan) disimpan.`);
        clearFile();
        onSuccess();
        onClose();
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengimpor CSV", "err");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Import Data CSV (Drag & Drop)"
      onClose={onClose}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setImportKind("nilai")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                importKind === "nilai"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
            >
              Nilai Santri (spreadsheet-to-json)
            </button>
            <button
              type="button"
              onClick={() => setImportKind("jadwal")}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                importKind === "jadwal"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
              }`}
            >
              Jadwal Kuliah (csv-to-jadwal)
            </button>
          </div>

          <button
            type="button"
            disabled={downloadingTemplate}
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {downloadingTemplate
                ? "Menyiapkan..."
                : importKind === "nilai"
                  ? `Unduh Template (${kelasKey.toUpperCase()})`
                  : "Unduh Contoh CSV"}
            </span>
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragging(false);
          }}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
            dragging
              ? "border-emerald-500 bg-emerald-50/70 dark:border-emerald-400 dark:bg-emerald-950/30"
              : "border-slate-300 bg-slate-50/70 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950/50 dark:hover:border-slate-600"
          }`}
        >
          {fileName && preview ? (
            <div className="flex w-full items-center justify-between gap-3 text-left">
              <div className="flex min-w-0 items-center gap-3">
                <FileSpreadsheet className="h-8 w-8 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {fileName}
                  </div>
                  <div className="mt-0.5 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {preview.rows.length} baris · {preview.headers.length} kolom · Pemisah &quot;{preview.delimiter}&quot;
                  </div>
                  {(preview.metadata?.matkul || preview.metadata?.dosen) && (
                    <div className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400">
                      Terdeteksi dari CSV: {[
                        preview.metadata.matkul ? `Materi "${preview.metadata.matkul}"` : "",
                        preview.metadata.dosen ? `Dosen "${preview.metadata.dosen}"` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={clearFile}
                aria-label="Hapus file CSV"
                className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <>
              <Upload className="mb-2.5 h-7 w-7 text-slate-400" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Seret dan lepas file <span className="font-mono">.csv</span> ke area ini
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Atau unduh template kelas untuk mendapatkan daftar santri siap isi
              </p>
              <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
                <span>Pilih File CSV</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileInput}
                  className="hidden"
                />
              </label>
            </>
          )}
        </div>

        {importKind === "nilai" ? (
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    Mata Kuliah Tujuan
                  </label>
                  {allSelectableCourses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setUseNewMatkul((v) => !v)}
                      className="text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400 whitespace-nowrap"
                    >
                      {useNewMatkul ? "Pilih dari daftar" : "+ Input nama manual"}
                    </button>
                  )}
                </div>
                {useNewMatkul ? (
                  <input
                    type="text"
                    value={newMatkulName}
                    onChange={(e) => setNewMatkulName(e.target.value)}
                    placeholder="Nama mata kuliah baru"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                ) : (
                  <select
                    value={matkul}
                    onChange={(e) => setMatkul(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {taughtOptions.length > 0 && (
                      <optgroup label="Matkul yang Diampu">
                        {taughtOptions.map((m) => (
                          <option key={`ampu-${m}`} value={m}>
                            {m}
                            {existingLowerSet.has(m.toLowerCase()) ? "" : " (Belum ada nilai)"}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherExistingOptions.length > 0 && (
                      <optgroup label="Matkul Lain (Sudah Ada Nilai)">
                        {otherExistingOptions.map((m) => (
                          <option key={`exist-${m}`} value={m}>
                            {m}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherCatalogOptions.length > 0 && (
                      <optgroup label="Matkul Lain di Jadwal (Belum Ada Nilai)">
                        {otherCatalogOptions.map((m) => (
                          <option key={`cat-${m}`} value={m}>
                            {m} (Belum ada nilai)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                )}
                {isSelectedMatkulUngraded && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Mata kuliah ini belum memiliki data nilai. Import CSV akan membuat daftar nilai awal otomatis.
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Kelas Tujuan{isSelectedMatkulUngraded ? " & Dosen" : ""}
                </label>
                <div className="flex gap-2">
                  <select
                    value={kelasKey}
                    onChange={(e) => setKelasKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {kelasOptions.map((k) => (
                      <option key={k} value={k}>
                        {k.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  {isSelectedMatkulUngraded && (
                    <input
                      type="text"
                      value={dosen}
                      onChange={(e) => setDosen(e.target.value)}
                      placeholder="Nama dosen (opsional)"
                      className="w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                    />
                  )}
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={kirimNotif}
                onChange={(e) => setKirimNotif(e.target.checked)}
              />
              <span>Kirim notifikasi Telegram ke santri jika ada nilai baru atau berubah</span>
            </label>
          </div>
        ) : (
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Jurusan
                </label>
                <select
                  value={jurusan}
                  onChange={(e) => setJurusan(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="PPL">PPL</option>
                  <option value="PSJ">PSJ</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Peminatan
                </label>
                <input
                  type="text"
                  value={peminatan}
                  onChange={(e) => setPeminatan(e.target.value)}
                  placeholder="Contoh: Pemrograman Web (PPW)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
              />
              <span>Timpa seluruh jadwal pekan untuk peminatan ini (jika tidak dicentang, jadwal akan digabungkan)</span>
            </label>
          </div>
        )}

        {preview && preview.rows.length > 0 && (
          <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">
              Pratinjau Data CSV ({Math.min(5, preview.rows.length)} dari {preview.rows.length} baris)
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    {preview.headers.map((h) => (
                      <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {preview.rows.slice(0, 5).map((r, idx) => (
                    <tr key={idx}>
                      {preview.headers.map((h) => (
                        <td
                          key={h}
                          className="max-w-[160px] truncate px-3 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300"
                        >
                          {r[h] || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!preview || submitting}
            onClick={handleSubmit}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting
              ? "Mengimpor..."
              : importKind === "nilai"
                ? "Import & Simpan Nilai"
                : "Import & Simpan Jadwal"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
