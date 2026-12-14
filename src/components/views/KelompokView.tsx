import { useEffect, useState } from "react";
import { Plus, Trash2, Star } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { Modal } from "../Modal";
import type { KelompokSesi, SessionUser } from "../../types";

interface KelompokViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function KelompokView({ currentUser, onToast, refreshTick }: KelompokViewProps) {
  const [sesiList, setSesiList] = useState<KelompokSesi[]>([]);
  const [kelasList, setKelasList] = useState<string[]>([]);
  const [matkulList, setMatkulList] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [namaTugas, setNamaTugas] = useState("");
  const [mode, setMode] = useState<"acak" | "santri" | "manual">("acak");
  const [jumlahKelompok, setJumlahKelompok] = useState("4");
  const [kelas, setKelas] = useState("ppw");
  const [matkul, setMatkul] = useState("");
  const [bobot, setBobot] = useState("0.7,0.3");
  const [kirimNotifPeer, setKirimNotifPeer] = useState(false);

  const [peerModal, setPeerModal] = useState<KelompokSesi | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        sesiList: KelompokSesi[];
        kelasList: string[];
        matkulList: string[];
      }>("/api/kelompok");
      setSesiList(res.sesiList);
      setKelasList(res.kelasList);
      setMatkulList(res.matkulList);
      if (res.kelasList.length && !res.kelasList.includes(kelas)) {
        setKelas(res.kelasList[0]);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data kelompok", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  async function handleBuatKelompok() {
    const [bobotNilai, bobotPoin] = bobot.split(",").map(Number);
    try {
      await apiFetch("/api/kelompok", {
        method: "POST",
        body: JSON.stringify({
          nama_tugas: namaTugas,
          mode,
          jumlah_kelompok: jumlahKelompok,
          kelas,
          matkul: matkul || null,
          bobotNilai,
          bobotPoin,
          kirimNotifPeer,
        }),
      });
      onToast("Sesi pembagian kelompok dibuat.");
      setNamaTugas("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membuat kelompok", "err");
    }
  }

  async function handleHapus(id: string) {
    try {
      await apiFetch(`/api/kelompok/${encodeURIComponent(id)}`, { method: "DELETE" });
      onToast("Sesi kelompok dihapus.");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menghapus sesi", "err");
    }
  }

  if (loading && !sesiList.length && !kelasList.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Buat Sesi Pembagian Kelompok
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Mode acak memakai algoritma snake-draft berdasarkan komposisi nilai akademik dan poin santri
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            value={namaTugas}
            onChange={(e) => setNamaTugas(e.target.value)}
            placeholder="Nama Tugas / Proyek"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "acak" | "santri" | "manual")}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="acak">Acak Seimbang (Nilai + Poin)</option>
            <option value="santri">Santri Daftar Sendiri</option>
            <option value="manual">Manual Kosong</option>
          </select>
          <input
            type="number"
            min={2}
            max={20}
            value={jumlahKelompok}
            onChange={(e) => setJumlahKelompok(e.target.value)}
            placeholder="Jumlah Kelompok"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={kelas}
            onChange={(e) => setKelas(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {kelasList.map((k) => (
              <option key={k} value={k}>
                Kelas {k.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {mode === "acak" && (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <select
              value={matkul}
              onChange={(e) => setMatkul(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="">Rata-rata Semua Mata Kuliah</option>
              {matkulList.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={bobot}
              onChange={(e) => setBobot(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="0.7,0.3">70% Nilai + 30% Poin</option>
              <option value="1,0">100% Nilai Akademik</option>
              <option value="0.5,0.5">50% Nilai + 50% Poin</option>
              <option value="0.3,0.7">30% Nilai + 70% Poin</option>
              <option value="0,1">100% Poin</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={kirimNotifPeer}
                onChange={(e) => setKirimNotifPeer(e.target.checked)}
              />
              <span>Kirim notifikasi Peer Review ke grup Telegram</span>
            </label>
          </div>
        )}

        <div className="mt-4">
          <button
            type="button"
            onClick={handleBuatKelompok}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Buat Kelompok</span>
          </button>
        </div>
      </section>

      <div className="space-y-4">
        {sesiList.length ? (
          sesiList.map((s) => (
            <section
              key={s.id}
              className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {s.nama_tugas}
                  </h3>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Mode {s.mode} · {s.kelas ? s.kelas.toUpperCase() : "Umum"} ·{" "}
                    <span className="font-mono">{s.id}</span> · Oleh @{s.dibuat_oleh}
                    {isSelfUsername(currentUser, s.dibuat_oleh) && <SelfMark />}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPeerModal(s)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Star className="h-3.5 w-3.5" />
                    <span>Rekap Peer Review</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleHapus(s.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Hapus</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-3 dark:divide-slate-800">
                {s.kelompok.map((k) => {
                  const hasSelfMember = k.anggota.some((a) => isCurrentUserRecord(currentUser, a));
                  return (
                    <div key={k.no} className="p-4">
                      <div className="mb-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {k.nama} ({k.anggota.length} anggota)
                        {hasSelfMember && <SelfMark label="Kelompok Anda" />}
                      </div>
                      {k.anggota.length ? (
                        <ol className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                          {k.anggota.map((a, idx) => {
                            const isSelf = isCurrentUserRecord(currentUser, a);
                            return (
                              <li
                                key={idx}
                                className={`flex items-center justify-between gap-2 ${
                                  isSelf ? `rounded px-1.5 py-0.5 font-medium text-slate-900 dark:text-slate-100 ${SELF_ROW_CLASS}` : ""
                                }`}
                              >
                                <span>
                                  <span className="font-mono text-slate-400">{idx + 1}.</span> {a.nama}
                                  {isSelf && <SelfMark />}
                                </span>
                                {a.nilai_rata !== undefined && (
                                  <span className="font-mono tabular-nums text-slate-400">
                                    {a.nilai_rata}
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <p className="text-xs text-slate-400">Belum ada anggota.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Belum ada sesi kelompok aktif.
          </div>
        )}
      </div>

      <Modal
        open={Boolean(peerModal)}
        title={peerModal ? `Rekap Peer Review — ${peerModal.nama_tugas}` : ""}
        onClose={() => setPeerModal(null)}
      >
        {peerModal && (
          <div className="space-y-5">
            {peerModal.peer_rekap.map((k) => (
              <div key={k.nama}>
                <h4 className="mb-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {k.nama}
                </h4>
                <div className="divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {k.anggota.map((a) => {
                    const isSelf = isCurrentUserRecord(currentUser, a);
                    return (
                      <div
                        key={a.nama}
                        className={`flex items-center justify-between px-2 py-2 text-xs ${
                          isSelf ? SELF_ROW_CLASS : ""
                        }`}
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {a.nama}
                          {isSelf && <SelfMark />}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          Skor rata: {a.rata_peer ?? "-"} · Menilai {a.sudah_nilai}/{a.wajib_nilai}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
