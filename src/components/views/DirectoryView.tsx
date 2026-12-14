import { useEffect, useState } from "react";
import { Crosshair, Plus, Trash2, Search, Upload, Bell, BellOff, UserPlus, Link2, AtSign, RefreshCw } from "lucide-react";
import { apiFetch, formatDateWib } from "../../lib/api";
import { isCurrentUserRecord, isSelfUsername, scrollToMarkedElement } from "../../lib/identity";
import { SELF_ROW_CLASS, SelfMark } from "../SelfMark";
import { CsvImportModal } from "../CsvImportModal";
import { Modal } from "../Modal";
import type {
  AdminEntry,
  BotGroup,
  BotSettings,
  BotUser,
  JadwalJurusan,
  SantriNilaiOption,
  SessionUser,
} from "../../types";

interface DirectoryViewProps {
  currentUser: SessionUser;
  isSuperAdmin: boolean;
  currentUsername: string;
  onToast: (msg: string, type?: "ok" | "err") => void;
  refreshTick: number;
}

export function DirectoryView({
  currentUser,
  isSuperAdmin,
  currentUsername,
  onToast,
  refreshTick,
}: DirectoryViewProps) {
  const [users, setUsers] = useState<BotUser[]>([]);
  const [groups, setGroups] = useState<BotGroup[]>([]);
  const [jurusanMap, setJurusanMap] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<BotSettings>({ dailyUsernameReminderEnabled: true });
  const [santriNilaiOptions, setSantriNilaiOptions] = useState<SantriNilaiOption[]>([]);
  const [admins, setAdmins] = useState<AdminEntry[]>([]);
  const [jadwal, setJadwal] = useState<JadwalJurusan[]>([]);
  const [search, setSearch] = useState("");
  const [userFilter, setUserFilter] = useState<"all" | "no_username" | "has_username">("all");
  const [newAdminUser, setNewAdminUser] = useState("");
  const [newAdminLevel, setNewAdminLevel] = useState<"dosen" | "superadmin">("dosen");
  const [loading, setLoading] = useState(true);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [sendingBulk, setSendingBulk] = useState(false);
  const [syncingNilai, setSyncingNilai] = useState(false);

  const [simModalOpen, setSimModalOpen] = useState(false);
  const [simForm, setSimForm] = useState({
    first_name: "",
    last_name: "",
    username: "",
    city: "",
  });

  const [usernameModal, setUsernameModal] = useState<{ user: BotUser; username: string } | null>(null);
  const [linkModal, setLinkModal] = useState<{ user: BotUser; no_induk: string } | null>(null);

  async function loadData() {
    setLoading(true);
    try {
      const [uRes, jRes, aRes] = await Promise.all([
        apiFetch<{
          ok: boolean;
          users: BotUser[];
          groups: BotGroup[];
          jurusanMap: Record<string, string>;
          settings: BotSettings;
          santriNilaiOptions: SantriNilaiOption[];
        }>("/api/users"),
        apiFetch<{ ok: boolean; data: JadwalJurusan[] }>("/api/jadwal"),
        isSuperAdmin
          ? apiFetch<{ ok: boolean; admins: AdminEntry[] }>("/api/admins")
          : Promise.resolve({ ok: true, admins: [] as AdminEntry[] }),
      ]);
      setUsers(uRes.users);
      setGroups(uRes.groups);
      setJurusanMap(uRes.jurusanMap);
      setSettings(uRes.settings || { dailyUsernameReminderEnabled: true });
      setSantriNilaiOptions(uRes.santriNilaiOptions || []);
      setJadwal(jRes.data);
      setAdmins(aRes.admins);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memuat direktori", "err");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [refreshTick, isSuperAdmin]);

  async function handleSaveAdmin() {
    try {
      await apiFetch("/api/admins", {
        method: "POST",
        body: JSON.stringify({ username: newAdminUser, level: newAdminLevel }),
      });
      onToast("Daftar admin diperbarui.");
      setNewAdminUser("");
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan admin", "err");
    }
  }

  async function handleDeleteAdmin(username: string) {
    try {
      await apiFetch(`/api/admins/${encodeURIComponent(username)}`, { method: "DELETE" });
      onToast(`Admin @${username} dihapus.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menghapus admin", "err");
    }
  }

  async function handleSetJurusan(user: BotUser, kode: string) {
    if (!kode) return;
    try {
      const res = await apiFetch<{ ok: boolean; jurusan: string }>("/api/users/set-jurusan", {
        method: "POST",
        body: JSON.stringify({ userId: user.id, username: user.username, kode }),
      });
      const label = user.username ? `@${user.username}` : user.backup_id || user.first_name;
      onToast(`Jurusan ${label} diset ke ${res.jurusan}.`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah jurusan", "err");
    }
  }

  async function handleToggleAutoReminder() {
    const nextVal = !settings.dailyUsernameReminderEnabled;
    try {
      const res = await apiFetch<{ ok: boolean; settings: BotSettings }>("/api/users/reminder-settings", {
        method: "POST",
        body: JSON.stringify({ dailyUsernameReminderEnabled: nextVal }),
      });
      setSettings(res.settings);
      onToast(
        nextVal
          ? "Pengingat username harian otomatis diaktifkan."
          : "Pengingat username harian otomatis dinonaktifkan.",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengubah pengaturan pengingat", "err");
    }
  }

  async function handleSendAllReminders() {
    setSendingBulk(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        checked: number;
        sent: number;
        skippedDismissed: number;
      }>("/api/users/send-username-reminders", {
        method: "POST",
        body: JSON.stringify({ force: true }),
      });
      onToast(
        res.sent > 0
          ? `Pengingat dikirim ke ${res.sent} user tanpa username (${res.skippedDismissed} sudah hilangkan notif).`
          : `Tidak ada user aktif yang perlu dikirimi pengingat (${res.skippedDismissed} sudah hilangkan notif).`,
      );
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim pengingat", "err");
    } finally {
      setSendingBulk(false);
    }
  }

  async function handleSyncNilaiUsernames() {
    setSyncingNilai(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        syncedRows: number;
        updatedUsernames: number;
        message: string;
      }>("/api/users/sync-nilai", { method: "POST" });
      onToast(res.message);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyinkronkan username nilai", "err");
    } finally {
      setSyncingNilai(false);
    }
  }

  async function handleSendSingleReminder(user: BotUser) {
    try {
      await apiFetch(`/api/users/${user.id}/send-username-reminder`, { method: "POST" });
      onToast(`Notifikasi pengingat username dikirim ke ${user.first_name} (${user.backup_id}).`);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mengirim pengingat", "err");
    }
  }

  async function handleToggleUserDismiss(user: BotUser) {
    const isDismissed = user.usernameReminder?.enabled === false;
    try {
      await apiFetch(
        `/api/users/${user.id}/${isDismissed ? "restore-username-notif" : "dismiss-username-notif"}`,
        {
          method: "POST",
          body: JSON.stringify({ by: "admin_panel" }),
        },
      );
      onToast(
        isDismissed
          ? `Pengingat harian untuk ${user.first_name} diaktifkan kembali.`
          : `Pengingat harian untuk ${user.first_name} dihentikan.`,
      );
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal memperbarui status pengingat", "err");
    }
  }

  async function handleSimulateStart() {
    try {
      const res = await apiFetch<{ ok: boolean; user: BotUser; backupId: string }>("/api/users/simulate-start", {
        method: "POST",
        body: JSON.stringify(simForm),
      });
      onToast(
        res.user.username
          ? `User @${res.user.username} terdaftar via /start.`
          : `User ${res.user.first_name} terdaftar dengan identitas cadangan ${res.backupId} & notif pengingat terkirim.`,
      );
      setSimModalOpen(false);
      setSimForm({ first_name: "", last_name: "", username: "", city: "" });
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal mendaftarkan user", "err");
    }
  }

  async function handleSaveUsername() {
    if (!usernameModal) return;
    try {
      await apiFetch(`/api/users/${usernameModal.user.id}/set-username`, {
        method: "POST",
        body: JSON.stringify({ username: usernameModal.username }),
      });
      onToast(`Username @${usernameModal.username.replace(/^@/, "")} berhasil ditautkan dan disinkronkan.`);
      setUsernameModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menyimpan username", "err");
    }
  }

  async function handleSaveLinkSantri() {
    if (!linkModal) return;
    try {
      const res = await apiFetch<{ ok: boolean; santriNama: string }>(
        `/api/users/${linkModal.user.id}/link-santri`,
        {
          method: "POST",
          body: JSON.stringify({ no_induk: linkModal.no_induk }),
        },
      );
      onToast(`Akun berhasil ditautkan ke data nilai ${res.santriNama}.`);
      setLinkModal(null);
      loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menautkan santri", "err");
    }
  }

  const withoutUsernameUsers = users.filter((u) => !u.username);
  const activeReminderCount = withoutUsernameUsers.filter((u) => u.usernameReminder?.enabled !== false).length;
  const dismissedCount = withoutUsernameUsers.filter((u) => u.usernameReminder?.enabled === false).length;

  const filteredUsers = users.filter((u) => {
    if (userFilter === "no_username" && u.username) return false;
    if (userFilter === "has_username" && !u.username) return false;
    const q = search.toLowerCase().trim();
    if (!q) return true;
    const fullName = `${u.first_name} ${u.last_name || ""}`.toLowerCase();
    return (
      fullName.includes(q) ||
      (u.username || "").toLowerCase().includes(q) ||
      (u.backup_id || "").toLowerCase().includes(q) ||
      String(u.id).includes(q) ||
      (u.city || "").toLowerCase().includes(q) ||
      (u.jurusan || "").toLowerCase().includes(q)
    );
  });

  if (loading && !users.length) {
    return (
      <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" />
    );
  }

  return (
    <div className="space-y-6">
      {isSuperAdmin && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Manajemen Admin &amp; Dosen ({admins.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Atur hak akses panel admin dan perintah bot berdasarkan username Telegram
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={newAdminUser}
                onChange={(e) => setNewAdminUser(e.target.value)}
                placeholder="@username"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={newAdminLevel}
                onChange={(e) => setNewAdminLevel(e.target.value as "dosen" | "superadmin")}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="dosen">Dosen</option>
                <option value="superadmin">Super Admin</option>
              </select>
              <button
                type="button"
                onClick={handleSaveAdmin}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Simpan</span>
              </button>
            </div>
          </div>

          <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {admins.map((a) => {
              const isSelfAdmin = isSelfUsername(currentUser, a.username);
              return (
                <div
                  key={a.username}
                  className={`flex items-center justify-between px-2 py-2.5 text-xs ${
                    isSelfAdmin ? `rounded ${SELF_ROW_CLASS}` : ""
                  }`}
                >
                  <div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      @{a.username}
                    </span>
                    {isSelfAdmin && <SelfMark />}
                    <span className="mx-2 text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-400">{a.levelLabel}</span>
                  </div>
                  {!a.fromConfig && a.username.toLowerCase() !== currentUsername.toLowerCase() && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAdmin(a.username)}
                      className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 dark:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Hapus</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Identitas Cadangan &amp; Pengingat Username Harian
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {withoutUsernameUsers.length} user tanpa username · {activeReminderCount} pengingat harian aktif · {dismissedCount} dihentikan user
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={handleToggleAutoReminder}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  settings.dailyUsernameReminderEnabled
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                }`}
              >
                {settings.dailyUsernameReminderEnabled ? (
                  <Bell className="h-3.5 w-3.5" />
                ) : (
                  <BellOff className="h-3.5 w-3.5" />
                )}
                <span>
                  Jadwal Harian: {settings.dailyUsernameReminderEnabled ? "Aktif" : "Nonaktif"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSendAllReminders}
              disabled={sendingBulk || activeReminderCount === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>{sendingBulk ? "Mengirim..." : `Kirim Pengingat (${activeReminderCount})`}</span>
            </button>
            <button
              type="button"
              onClick={handleSyncNilaiUsernames}
              disabled={syncingNilai}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingNilai ? "animate-spin" : ""}`} />
              <span>{syncingNilai ? "Menyinkronkan..." : "Sinkronkan Nilai"}</span>
            </button>
            <button
              type="button"
              onClick={() => setSimModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Simulasi /start</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Direktori Santri &amp; Pengguna Bot ({users.length})
            </h3>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {groups.length} grup aktif
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setUserFilter("all")}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  userFilter === "all"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                Semua ({users.length})
              </button>
              <button
                type="button"
                onClick={() => setUserFilter("no_username")}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  userFilter === "no_username"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                Tanpa Username ({withoutUsernameUsers.length})
              </button>
              <button
                type="button"
                onClick={() => setUserFilter("has_username")}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  userFilter === "has_username"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                Ber-username ({users.length - withoutUsernameUsers.length})
              </button>
            </div>

            {filteredUsers.some((u) => isCurrentUserRecord(currentUser, u)) && (
              <button
                type="button"
                onClick={() => scrollToMarkedElement("directory-self-row")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-950 whitespace-nowrap shrink-0"
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>Ke Data Saya</span>
              </button>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, username, ID..."
                className="rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
        </div>

        <div className="max-h-[460px] overflow-y-auto overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-5 py-2.5 font-medium">Nama Lengkap</th>
                <th className="px-4 py-2.5 font-medium">Identitas Telegram</th>
                <th className="px-4 py-2.5 font-medium">Status Pengingat</th>
                <th className="px-4 py-2.5 font-medium">Jurusan</th>
                {isSuperAdmin && <th className="px-4 py-2.5 font-medium">Ubah Jurusan</th>}
                <th className="px-5 py-2.5 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredUsers.map((u) => {
                const fullName = [u.first_name, u.last_name].filter(Boolean).join(" ");
                const reminder = u.usernameReminder;
                const isDismissed = reminder?.enabled === false;
                const isSelfUser = isCurrentUserRecord(currentUser, u);
                return (
                  <tr
                    key={u.id}
                    id={isSelfUser ? "directory-self-row" : undefined}
                    className={
                      isSelfUser ? SELF_ROW_CLASS : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    }
                  >
                    <td className="px-5 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {fullName}
                        {isSelfUser && <SelfMark />}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {u.city || "-"}
                        {u.no_induk ? ` · NIM ${u.no_induk}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {u.username ? (
                        <div className="text-slate-900 dark:text-slate-100">@{u.username}</div>
                      ) : (
                        <div>
                          <div className="font-semibold text-amber-700 dark:text-amber-400">
                            {u.backup_id || `ptk_${u.id}`}
                          </div>
                          <div className="text-slate-400 tabular-nums">Cadangan · ID {u.id}</div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {u.username ? (
                        <span className="font-medium text-emerald-700 dark:text-emerald-400">
                          Terverifikasi
                        </span>
                      ) : isDismissed ? (
                        <div>
                          <div className="font-medium text-slate-500 dark:text-slate-400">
                            Dihentikan User
                          </div>
                          {reminder?.dismissedAt && (
                            <div className="font-mono text-slate-400 tabular-nums">
                              {formatDateWib(reminder.dismissedAt)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div>
                          <div className="font-medium text-amber-700 dark:text-amber-400">
                            Aktif Harian ({reminder?.totalSent || 0}x)
                          </div>
                          <div className="font-mono text-slate-400 tabular-nums">
                            {reminder?.lastSentAt ? formatDateWib(reminder.lastSentAt) : "Belum terkirim hari ini"}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {u.jurusan || "-"}
                    </td>
                    {isSuperAdmin && (
                      <td className="px-4 py-2.5">
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            handleSetJurusan(u, e.target.value);
                            e.target.value = "";
                          }}
                          aria-label={`Ubah jurusan ${fullName}`}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                        >
                          <option value="">Set jurusan...</option>
                          {Object.entries(jurusanMap).map(([kode, label]) => (
                            <option key={kode} value={kode}>
                              {kode.toUpperCase()} — {label}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    <td className="px-5 py-2.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {!u.username && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSendSingleReminder(u)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300 whitespace-nowrap"
                            >
                              <Bell className="h-3 w-3" />
                              <span>Kirim Notif</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleUserDismiss(u)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 whitespace-nowrap"
                            >
                              <BellOff className="h-3 w-3" />
                              <span>{isDismissed ? "Aktifkan Notif" : "Hilangkan Notif"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setUsernameModal({ user: u, username: "" })}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 whitespace-nowrap"
                            >
                              <AtSign className="h-3 w-3" />
                              <span>Set Username</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setLinkModal({
                              user: u,
                              no_induk: u.no_induk || santriNilaiOptions[0]?.no_induk || "",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 whitespace-nowrap"
                        >
                          <Link2 className="h-3 w-3" />
                          <span>Tautkan Nilai</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={isSuperAdmin ? 6 : 5} className="px-5 py-8 text-center text-slate-500">
                    Tidak ada pengguna yang cocok dengan filter ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Jadwal Perkuliahan
          </h2>
          <button
            type="button"
            onClick={() => setCsvModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import Jadwal CSV</span>
          </button>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {jadwal.map((j, idx) => (
            <details key={idx} className="px-5 py-3.5" open={idx === 0}>
              <summary className="cursor-pointer text-sm font-medium text-slate-900 dark:text-slate-100">
                {j.jurusan}
                {j.peminatan ? ` — ${j.peminatan}` : ""}
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {j.jadwal_mingguan.map((w) => (
                  <div key={w.week} className="border-t border-slate-200 pt-2 text-xs dark:border-slate-800">
                    <div className="mb-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                      Pekan {w.week}
                    </div>
                    <div className="space-y-1 text-slate-600 dark:text-slate-300">
                      {w.jadwal_harian.map((h) => (
                        <div key={h.tanggal} className="flex justify-between gap-2">
                          <span>
                            {h.hari} (<span className="font-mono">{h.tanggal}</span>)
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {h.mapel}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>

      <Modal
        open={simModalOpen}
        title="Simulasi User /start Bot Telegram"
        onClose={() => setSimModalOpen(false)}
      >
        <div className="space-y-4 text-sm">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Kosongkan kolom username untuk menguji pembuatan Identitas Cadangan (ptk_ID) dan pengiriman notifikasi pengingat otomatis beserta keuntungan menambahkan username.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nama Depan
              </label>
              <input
                type="text"
                value={simForm.first_name}
                onChange={(e) => setSimForm({ ...simForm, first_name: e.target.value })}
                placeholder="Contoh: Bagas"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nama Belakang
              </label>
              <input
                type="text"
                value={simForm.last_name}
                onChange={(e) => setSimForm({ ...simForm, last_name: e.target.value })}
                placeholder="Opsional"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Username Telegram (Opsional)
              </label>
              <input
                type="text"
                value={simForm.username}
                onChange={(e) => setSimForm({ ...simForm, username: e.target.value })}
                placeholder="Kosongkan jika tidak punya"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Kota Asal
              </label>
              <input
                type="text"
                value={simForm.city}
                onChange={(e) => setSimForm({ ...simForm, city: e.target.value })}
                placeholder="Contoh: Bogor"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSimModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSimulateStart}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Daftarkan /start
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(usernameModal)}
        title={usernameModal ? `Hubungkan Username — ${usernameModal.user.first_name}` : ""}
        onClose={() => setUsernameModal(null)}
      >
        {usernameModal && (
          <div className="space-y-4 text-sm">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Identitas cadangan <span className="font-mono font-semibold">{usernameModal.user.backup_id}</span> beserta seluruh poin, presensi, dan nilai akan disinkronkan ke username ini.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Username Telegram Baru
              </label>
              <input
                type="text"
                value={usernameModal.username}
                onChange={(e) => setUsernameModal({ ...usernameModal, username: e.target.value })}
                placeholder="contoh: reza_maulana"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUsernameModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveUsername}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Simpan &amp; Sinkronkan
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(linkModal)}
        title={linkModal ? `Tautkan ke Data Nilai — ${linkModal.user.first_name}` : ""}
        onClose={() => setLinkModal(null)}
      >
        {linkModal && (
          <div className="space-y-4 text-sm">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pilih data santri akademik untuk menerima notifikasi nilai otomatis via Telegram ID{" "}
              <span className="font-mono">{linkModal.user.id}</span> ({linkModal.user.username ? `@${linkModal.user.username}` : linkModal.user.backup_id}).
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Data Santri Akademik
              </label>
              <select
                value={linkModal.no_induk}
                onChange={(e) => setLinkModal({ ...linkModal, no_induk: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {santriNilaiOptions.map((s) => (
                  <option key={`${s.no_induk}-${s.kelas}-${s.nama}`} value={s.no_induk}>
                    {s.nama} — {s.kelas.toUpperCase()} (NIM {s.no_induk})
                    {isCurrentUserRecord(currentUser, s) ? " (Anda)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLinkModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveLinkSantri}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Tautkan Akun
              </button>
            </div>
          </div>
        )}
      </Modal>

      <CsvImportModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        defaultMode="jadwal"
        existingMatkulList={[]}
        existingKelasList={["ppw", "ppm"]}
        onToast={onToast}
        onSuccess={loadData}
      />
    </div>
  );
}
