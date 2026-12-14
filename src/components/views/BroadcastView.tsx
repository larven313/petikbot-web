import { useEffect, useState, type ChangeEvent } from "react";
import { Send, Clock, Trash2, ImagePlus } from "lucide-react";
import { apiFetch, formatDateWib, stripHtmlTags } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername } from "../../lib/identity";
import { SelfMark } from "../SelfMark";
import type { BotGroup, BotUser, BroadcastQueueItem, SessionUser } from "../../types";

interface BroadcastViewProps {
  currentUser: SessionUser;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function BroadcastView({ currentUser, onToast, refreshTick }: BroadcastViewProps) {
  const [users, setUsers] = useState<BotUser[]>([]);
  const [groups, setGroups] = useState<BotGroup[]>([]);
  const [queue, setQueue] = useState<BroadcastQueueItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [target, setTarget] = useState<"all" | "users" | "groups" | "group_id" | "user_id">("all");
  const [targetId, setTargetId] = useState("");
  const [text, setText] = useState("");
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState("");
  const [waktuIso, setWaktuIso] = useState("");
  const [sending, setSending] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        users: BotUser[];
        groups: BotGroup[];
        queue: BroadcastQueueItem[];
      }>("/api/broadcast");
      setUsers(res.users);
      setGroups(res.groups);
      setQueue(res.queue);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat data broadcast", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setPhotoBase64(null);
      setPhotoName("");
      return;
    }
    setPhotoName(file.name);
    const reader = new FileReader();
    reader.onload = () => setPhotoBase64(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(file);
  }

  function resolveTargetLabel(): string {
    if (target === "group_id") {
      return groups.find((g) => String(g.id) === targetId)?.title || targetId;
    }
    if (target === "user_id") {
      const u = users.find((x) => String(x.id) === targetId);
      return u ? `${u.first_name}${u.username ? ` (@${u.username})` : ""}` : targetId;
    }
    return target;
  }

  async function handleSendNow() {
    setSending(true);
    try {
      const res = await apiFetch<{ ok: boolean; successCount: number; failCount: number }>(
        "/api/broadcast/send",
        {
          method: "POST",
          body: JSON.stringify({
            target,
            targetId: target === "group_id" || target === "user_id" ? targetId : null,
            text,
            photoBase64,
          }),
        },
      );
      onToast(`Broadcast selesai: ${res.successCount} terkirim, ${res.failCount} gagal.`);
      setText("");
      setPhotoBase64(null);
      setPhotoName("");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim broadcast", "err");
    } finally {
      setSending(false);
    }
  }

  async function handleSchedule() {
    try {
      await apiFetch("/api/broadcast/schedule", {
        method: "POST",
        body: JSON.stringify({
          target,
          targetId: target === "group_id" || target === "user_id" ? targetId : null,
          label: resolveTargetLabel(),
          text,
          waktuIso,
        }),
      });
      onToast("Broadcast berhasil dijadwalkan.");
      setText("");
      setWaktuIso("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menjadwalkan broadcast", "err");
    }
  }

  async function handleCancelSchedule(id: string) {
    try {
      await apiFetch(`/api/broadcast/schedule/${encodeURIComponent(id)}`, { method: "DELETE" });
      onToast("Jadwal broadcast dibatalkan.");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membatalkan jadwal", "err");
    }
  }

  if (loading && !users.length && !groups.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Kirim Pesan Broadcast
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Mendukung tag HTML Telegram (&lt;b&gt;, &lt;i&gt;, &lt;code&gt;) serta pengiriman terjadwal
        </p>

        <div className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Target Penerima
            </label>
            <select
              value={target}
              onChange={(e) => {
                const v = e.target.value as typeof target;
                setTarget(v);
                if (v === "group_id" && groups[0]) setTargetId(String(groups[0].id));
                if (v === "user_id" && users[0]) setTargetId(String(users[0].id));
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="all">Semua User &amp; Grup ({users.length + groups.length})</option>
              <option value="users">Semua User Saja ({users.length})</option>
              <option value="groups">Semua Grup Saja ({groups.length})</option>
              <option value="group_id">Grup Tertentu</option>
              <option value="user_id">User Tertentu</option>
            </select>
          </div>

          {target === "group_id" && (
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </select>
          )}

          {target === "user_id" && (
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.first_name} {u.last_name || ""} {u.username ? `(@${u.username})` : ""}
                  {isCurrentUserRecord(currentUser, u) ? " (Anda)" : ""}
                </option>
              ))}
            </select>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Isi Pesan Broadcast
            </label>
            <textarea
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Contoh: <b>Pengumuman Akademik</b>&#10;Kelas besok dimulai pukul 08:00 WIB."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{photoName || "Lampirkan Foto (Opsional)"}</span>
              <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
            </label>
            {photoBase64 && (
              <button
                type="button"
                onClick={() => {
                  setPhotoBase64(null);
                  setPhotoName("");
                }}
                className="text-xs text-rose-600 hover:underline dark:text-rose-400"
              >
                Hapus foto
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-slate-800">
            <button
              type="button"
              onClick={handleSendNow}
              disabled={sending}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{sending ? "Mengirim..." : "Kirim Sekarang"}</span>
            </button>

            <div className="flex items-center gap-1.5">
              <input
                type="datetime-local"
                value={waktuIso}
                onChange={(e) => setWaktuIso(e.target.value)}
                aria-label="Waktu jadwal broadcast"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={handleSchedule}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Jadwalkan</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Antrean Broadcast Terjadwal ({queue.length})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Scheduler server memeriksa antrean setiap 30 detik secara otomatis
          </p>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {queue.length ? (
            queue.map((q) => (
              <div key={q.id} className="flex items-start justify-between gap-4 px-5 py-4 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-mono font-semibold text-amber-700 tabular-nums dark:text-amber-400">
                    {formatDateWib(q.waktu)} WIB
                  </div>
                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                    Target: {q.label} · Oleh @{q.createdBy}
                    {isSelfUsername(currentUser, q.createdBy) && <SelfMark />}
                  </div>
                  <p className="mt-1.5 text-slate-800 dark:text-slate-200">
                    {stripHtmlTags(q.konten.text)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCancelSchedule(q.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950/40 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Batalkan</span>
                </button>
              </div>
            ))
          ) : (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              Tidak ada pesan broadcast yang sedang dijadwalkan.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
