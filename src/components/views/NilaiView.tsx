import { useEffect, useState } from "react";
import { MessageSquare, Plus, Trash2, Upload } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { Modal } from "../Modal";
import { CsvImportModal } from "../CsvImportModal";
import type { MatkulNilai, SantriNilai } from "../../types";

interface NilaiViewProps {
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
  readOnly?: boolean;
}

export function NilaiView({ onToast, refreshTick, readOnly = false }: NilaiViewProps) {
  const [nilaiList, setNilaiList] = useState<MatkulNilai[]>([]);
  const [selectedMatkulIdx, setSelectedMatkulIdx] = useState(0);
  const [selectedKelas, setSelectedKelas] = useState("");
  const [ampu, setAmpu] = useState<string[]>([]);
  const [semuaMapel, setSemuaMapel] = useState<string[]>([]);
  const [addMapel, setAddMapel] = useState("");
  const [loading, setLoading] = useState(true);
  const [checkedNoInduk, setCheckedNoInduk] = useState<string[]>([]);
  const [csvModalOpen, setCsvModalOpen] = useState(false);

  const [editModal, setEditModal] = useState<{
    matkul: string;
    kelasKey: string;
    santri: SantriNilai;
    pertemuan: string;
    nilai: string;
    komentar: string;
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

  async function loadData() {
    setLoading(true);
    try {
      const nRes = await apiFetch<{ ok: boolean; data: MatkulNilai[] }>("/api/nilai");
      setNilaiList(nRes.data);

      if (!readOnly) {
        const mRes = await apiFetch<{ ok: boolean; semuaMapel: string[]; ampu: string[] }>("/api/matkulku");
        setSemuaMapel(mRes.semuaMapel);
        setAmpu(mRes.ampu);
        const availableToAdd = mRes.semuaMapel.filter((x) => !mRes.ampu.includes(x));
        setAddMapel(availableToAdd[0] || "");
      }

      const curMatkul = nRes.data[selectedMatkulIdx] || nRes.data[0];
      if (curMatkul) {
        const kelasKeys = curMatkul.kelas.flatMap((ko) =>
          Object.keys(ko).filter((k) => Array.isArray(ko[k])),
        );
        if (!kelasKeys.includes(selectedKelas)) {
          setSelectedKelas(kelasKeys[0] || "");
        }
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

  const currentMatkul = nilaiList[selectedMatkulIdx];
  const kelasKeys = currentMatkul
    ? currentMatkul.kelas.flatMap((ko) => Object.keys(ko).filter((k) => Array.isArray(ko[k])))
    : [];
  const activeKelasKey = kelasKeys.includes(selectedKelas) ? selectedKelas : kelasKeys[0] || "";

  let santriRows: SantriNilai[] = [];
  if (currentMatkul && activeKelasKey) {
    for (const ko of currentMatkul.kelas) {
      if (Array.isArray(ko[activeKelasKey])) {
        santriRows = ko[activeKelasKey];
        break;
      }
    }
  }

  const pertemuanKeys = [
    ...new Set(santriRows.flatMap((s) => Object.keys(s.nilai_pertemuan || {}))),
  ].sort((a, b) => Number(a) - Number(b));

  const visibleIds = santriRows.map((s) => s.no_induk);
  const selectedInView = checkedNoInduk.filter((id) => visibleIds.includes(id));
  const allChecked = visibleIds.length > 0 && selectedInView.length === visibleIds.length;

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
      onToast("Daftar matkul ampu diperbarui.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memperbarui matkulku", "err");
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
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan nilai", "err");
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
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan komentar", "err");
    }
  }

  if (loading && !nilaiList.length) {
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
              Daftar mata kuliah aktif untuk akun Anda saat ini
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
            ampu.map((m) => (
              <div key={m} className="flex items-center justify-between py-2.5 text-sm">
                <span className="font-medium text-slate-800 dark:text-slate-200">{m}</span>
                <button
                  type="button"
                  onClick={() => handleMatkulAction("hapus", m)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 dark:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Hapus</span>
                </button>
              </div>
            ))
          ) : (
            <div className="py-4 text-xs text-slate-500">Belum ada mata kuliah yang dipilih.</div>
          )}
        </div>
      </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedMatkulIdx}
              onChange={(e) => {
                setSelectedMatkulIdx(Number(e.target.value));
                setCheckedNoInduk([]);
              }}
              aria-label="Pilih mata kuliah rekap"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {nilaiList.map((m, i) => (
                <option key={m.matkul} value={i}>
                  {m.matkul}
                </option>
              ))}
            </select>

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
              onClick={() => setCsvModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import CSV</span>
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
          </div>
          )}
        </div>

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
                <th className="px-3 py-2.5 font-medium">No</th>
                <th className="px-4 py-2.5 font-medium">Nama Santri</th>
                <th className="px-4 py-2.5 font-medium">Username</th>
                {pertemuanKeys.map((p) => (
                  <th key={p} className="px-3 py-2.5 text-center font-medium">
                    P{p}
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right font-medium">Rata-rata</th>
                <th className="px-4 py-2.5 text-center font-medium">Huruf</th>
                <th className="px-4 py-2.5 text-right font-medium">Rank</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {santriRows.map((s) => {
                const isChecked = checkedNoInduk.includes(s.no_induk);
                return (
                  <tr
                    key={s.no_induk}
                    className={
                      isChecked
                        ? "bg-emerald-50/70 dark:bg-emerald-950/25"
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
                    <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">{s.no}</td>
                    <td className="px-4 py-2.5 font-medium whitespace-nowrap text-slate-900 dark:text-slate-100">
                      {s.nama}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400">
                      {s.username
                        ? `@${s.username}`
                        : s.backup_id || (s.chat_id ? `ID ${s.chat_id}` : "-")}
                    </td>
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
                                matkul: currentMatkul.matkul,
                                kelasKey: activeKelasKey,
                                santri: s,
                                pertemuan: p,
                                nilai: hasVal ? String(cell.nilai) : "",
                                komentar: cell?.komentar || "",
                                kirimNotif: true,
                              });
                            }}
                            title={cell?.komentar || (readOnly ? "Nilai pertemuan" : "Klik untuk mengubah nilai")}
                            className={`inline-flex min-w-[44px] items-center justify-center gap-1 rounded px-2 py-1 font-mono tabular-nums text-slate-800 dark:text-slate-200 ${
                              readOnly
                                ? "cursor-default"
                                : "transition-colors hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/60 dark:hover:text-emerald-300"
                            }`}
                          >
                            <span>{hasVal ? cell.nilai : "—"}</span>
                            {cell?.komentar && (
                              <MessageSquare className="h-3 w-3 text-slate-400" aria-label="Memiliki komentar" />
                            )}
                          </button>
                        </td>
                      );
                    })}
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
        <div className="border-t border-slate-200 px-5 py-2.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          Centang santri untuk menambah atau memperbarui komentar secara checklist, atau klik angka P1..Pn untuk edit satuan.
        </div>
      </section>

      <Modal
        open={Boolean(editModal)}
        title={editModal ? `Ubah Nilai — ${editModal.santri.nama} (P${editModal.pertemuan})` : ""}
        onClose={() => setEditModal(null)}
      >
        {editModal && (
          <div className="space-y-4 text-sm">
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
                const curComment = s.nilai_pertemuan?.[bulkModal.pertemuan]?.komentar || "";
                const curScore = s.nilai_pertemuan?.[bulkModal.pertemuan]?.nilai;
                return (
                  <label
                    key={s.no_induk}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-white dark:hover:bg-slate-900"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleModalCheck(s.no_induk)}
                      />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {s.nama}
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
        existingKelasList={kelasKeys}
        defaultMatkul={currentMatkul?.matkul}
        defaultKelas={activeKelasKey}
        onToast={onToast}
        onSuccess={loadData}
      />
    </div>
  );
}
