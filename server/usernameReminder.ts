import { getDb, saveDb, todayWibKey, writeLog } from "./store";
import { dispatchTelegramMessage, isLiveTelegramConfigured } from "./telegram";
import type { BotDatabase, BotUser, SantriNilai, TelegramOutboxButton } from "./types";

function compactAlphaNum(val: string | null | undefined): string {
  return String(val || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function tokenizeNameParts(val: string | null | undefined): string[] {
  return String(val || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(
      (t) =>
        t.length >= 2 &&
        !/^\d+$/.test(t) &&
        t !== "m" &&
        t !== "muhammad" &&
        t !== "mohamad" &&
        t !== "mochamad" &&
        t !== "al",
    );
}

function normalizePhoneticToken(token: string): string {
  return token
    .replace(/ph/g, "f")
    .replace(/p/g, "f")
    .replace(/(.)\1+/g, "$1");
}

export function findBestBotUserForSantri(
  db: Pick<BotDatabase, "users" | "admins">,
  santri: {
    chat_id?: number | null;
    no_induk?: string | null;
    backup_id?: string | null;
    username?: string | null;
    nama?: string | null;
  },
): BotUser | undefined {
  // 1. Exact chat_id
  if (santri.chat_id) {
    const byId = db.users.find((u) => u.id === santri.chat_id);
    if (byId) return byId;
  }

  // 2. Exact no_induk
  const cleanNoInduk = String(santri.no_induk || "").trim();
  if (cleanNoInduk) {
    const byNoInduk = db.users.find((u) => u.no_induk && u.no_induk === cleanNoInduk);
    if (byNoInduk) return byNoInduk;
  }

  // 3. Exact backup_id
  const cleanBackup = String(santri.backup_id || "").trim().toLowerCase();
  if (cleanBackup) {
    const byBackup = db.users.find(
      (u) => (u.backup_id || `ptk_${u.id}`).toLowerCase() === cleanBackup,
    );
    if (byBackup) return byBackup;
  }

  // 4. Exact username
  const cleanUname = String(santri.username || "").replace(/^@/, "").trim().toLowerCase();
  if (cleanUname) {
    const byUname = db.users.find(
      (u) => u.username && u.username.toLowerCase() === cleanUname,
    );
    if (byUname) return byUname;
  }

  // 5. Name & Telegram-handle matching (skip users bound to a DIFFERENT no_induk)
  const rawNama = String(santri.nama || "").trim();
  if (!rawNama) return undefined;
  const compactNama = compactAlphaNum(rawNama);
  const adminSet = new Set((db.admins || []).map((a) => a.username.toLowerCase()));
  const eligibleUsers = db.users.filter((u) => {
    if (u.username && adminSet.has(u.username.toLowerCase())) return false;
    if (cleanNoInduk && u.no_induk && u.no_induk !== cleanNoInduk) return false;
    return true;
  });

  // 5a. Exact compact full-name or handle match
  const compactMatches = eligibleUsers.filter((u) => {
    const uCompactName = compactAlphaNum(getUserDisplayName(u));
    const uCompactHandle = compactAlphaNum(u.username);
    if (uCompactName && uCompactName === compactNama) return true;
    if (
      uCompactHandle &&
      compactNama.length >= 6 &&
      (uCompactHandle === compactNama || uCompactHandle.includes(compactNama))
    ) {
      return true;
    }
    return false;
  });
  if (compactMatches.length === 1) return compactMatches[0];

  // 5b. Scored token & handle fallback match
  const sTokens = tokenizeNameParts(rawNama);
  if (sTokens.length > 0) {
    const scored: Array<{ user: BotUser; score: number }> = [];

    for (const u of eligibleUsers) {
      const uName = getUserDisplayName(u);
      const uTokens = tokenizeNameParts(uName);
      let score = 0;

      if (uTokens.length > 0) {
        let matchedCount = 0;
        let tokScore = 0;
        for (const ut of uTokens) {
          let bestTok = 0;
          for (const st of sTokens) {
            if (st === ut) {
              bestTok = Math.max(bestTok, 10);
            } else if (ut.length >= 3 && st.startsWith(ut)) {
              bestTok = Math.max(bestTok, 6);
            } else if (st.length >= 4 && ut.startsWith(st)) {
              bestTok = Math.max(bestTok, 5);
            }
          }
          if (bestTok > 0) {
            matchedCount++;
            tokScore += bestTok;
          }
        }
        if (matchedCount === uTokens.length) {
          score = tokScore;
        }
      }

      // Single-word nickname / handle phonetic fallback (e.g. "patih" / "@fatehh_00" -> "Alfatih")
      if (score === 0 && uTokens.length <= 1) {
        const handleBase = String(u.username || "")
          .replace(/[_.\d]+/g, " ")
          .trim();
        const candidates = [...new Set([...uTokens, ...tokenizeNameParts(handleBase)])];
        for (const ct of candidates) {
          if (ct.length < 4) continue;
          const ctNorm = normalizePhoneticToken(ct);
          const ctLoose = ctNorm.replace(/[ei]/g, "a");
          if (
            sTokens.some((st) => {
              const stNorm = normalizePhoneticToken(st);
              const stLoose = stNorm.replace(/[ei]/g, "a");
              return stNorm.includes(ctNorm) || stLoose.includes(ctLoose);
            })
          ) {
            score = Math.max(score, 8);
          }
        }
      }

      if (score >= 8) {
        scored.push({ user: u, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score)) {
      return scored[0].user;
    }
  }

  return undefined;
}

export function syncNilaiUsernamesFromUsers(opts?: { save?: boolean }): {
  syncedRows: number;
  updatedUsernames: number;
} {
  const db = getDb();
  let syncedRows = 0;
  let updatedUsernames = 0;

  const syncList = (list: typeof db.nilai, trackStats: boolean) => {
    for (const m of list) {
      for (const ko of m.kelas || []) {
        for (const arr of Object.values(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr as SantriNilai[]) {
            const matched = findBestBotUserForSantri(db, s);
            if (!matched) continue;
            const backupId = ensureFallbackIdentity(matched);
            const targetUsername = matched.username || null;
            const prevUsername = s.username || null;
            const changed =
              s.chat_id !== matched.id ||
              (s.backup_id || null) !== backupId ||
              prevUsername !== targetUsername;
            if (changed) {
              s.chat_id = matched.id;
              s.backup_id = backupId;
              s.username = targetUsername;
              if (trackStats) {
                syncedRows++;
                if (prevUsername !== targetUsername) updatedUsernames++;
              }
            }
          }
        }
      }
    }
  };

  syncList(db.nilai, true);
  syncList(db.snapshotNilai, false);

  if (opts?.save && syncedRows > 0) {
    saveDb();
  }
  return { syncedRows, updatedUsernames };
}

export function getUserDisplayName(user: Pick<BotUser, "first_name" | "last_name" | "backup_id" | "username" | "id">): string {
  const full = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return full || (user.username ? `@${user.username}` : user.backup_id || `User ${user.id}`);
}

export function ensureFallbackIdentity(user: BotUser): string {
  if (!user.backup_id) {
    user.backup_id = `ptk_${user.id}`;
  }
  if (!user.username && !user.usernameReminder) {
    user.usernameReminder = {
      enabled: true,
      dismissedAt: null,
      lastSentAt: null,
      lastSentDateKey: null,
      totalSent: 0,
    };
  }
  return user.backup_id;
}

export function getCanonicalHandle(user: Pick<BotUser, "id" | "username" | "backup_id">): string {
  if (user.username && user.username.trim()) return user.username.replace(/^@/, "").trim();
  return user.backup_id || `ptk_${user.id}`;
}

export function findBotUserByIdentifier(identifier: string | number | null | undefined): BotUser | undefined {
  if (identifier === null || identifier === undefined) return undefined;
  const raw = String(identifier).replace(/^@/, "").trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  const db = getDb();

  const numeric = Number(raw);
  return db.users.find((u) => {
    if (!Number.isNaN(numeric) && u.id === numeric) return true;
    if (u.username && u.username.toLowerCase() === lower) return true;
    if (u.backup_id && u.backup_id.toLowerCase() === lower) return true;
    if (`ptk_${u.id}`.toLowerCase() === lower) return true;
    if (`user_${u.id}`.toLowerCase() === lower) return true;
    return false;
  });
}

export function formatTelegramMention(user: BotUser | undefined, fallbackLabel: string): string {
  if (user?.username) return `@${user.username}`;
  if (user) {
    const safeName = getUserDisplayName(user).replace(/[<>&]/g, "");
    const backup = ensureFallbackIdentity(user);
    return `<a href="tg://user?id=${user.id}">${safeName}</a> (<code>${backup}</code>)`;
  }
  return fallbackLabel;
}

export function buildUsernameReminderPayload(user: BotUser): {
  text: string;
  replyMarkup: { inline_keyboard: TelegramOutboxButton[][] };
} {
  const backupId = ensureFallbackIdentity(user);
  const nama = getUserDisplayName(user);
  const db = getDb();
  const contohHadiah = db.hadiah
    .filter((h) => h.aktif)
    .slice(0, 2)
    .map((h) => `${h.nama} (${h.poin} poin)`)
    .join(", ");

  const text =
    `👋 <b>Halo ${nama}, lengkapi @username Telegram kamu!</b>\n\n` +
    `Saat ini akun Telegram kamu belum memiliki <b>username publik</b>. ` +
    `Agar data akademikmu tetap aman dan tercatat, sistem sudah membuatkan <b>Identitas Cadangan</b>:\n` +
    `🆔 Identitas Cadangan: <code>${backupId}</code>\n\n` +
    `✨ <b>Keuntungan menambahkan @username Telegram:</b>\n` +
    `• <b>Kumpulkan Poin Keaktifan</b> — Terima poin dari dosen saat aktif di kelas atau mengajar teman, dan masuk ke papan peringkat.\n` +
    `• <b>Tukar Poin Jadi Hadiah</b> — Poin bisa ditukarkan langsung di bot${contohHadiah ? ` (misal: ${contohHadiah})` : ""}.\n` +
    `• <b>Notifikasi &amp; Klaim Lebih Cepat</b> — Sinkronisasi nilai, presensi harian, dan giliran assesmen berjalan otomatis.\n\n` +
    `📱 <b>Cara membuat / mempublikasikan username:</b>\n` +
    `Buka <b>Telegram → Pengaturan (Settings) → Edit Profil → Username</b>, buat username unik lalu simpan.\n\n` +
    `<i>Pesan pengingat ini akan dikirim setiap hari sampai kamu menambahkan username atau menekan tombol "Hilangkan Notif" di bawah.</i>`;

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [{ text: "✅ Saya Sudah Buat Username", callback_data: `uname_check:${user.id}` }],
        [{ text: "🔕 Hilangkan Notif", callback_data: `uname_dismiss:${user.id}` }],
      ],
    },
  };
}

export async function sendUsernameReminderToUser(
  user: BotUser,
  opts: { force?: boolean; triggeredBy?: string } = {},
): Promise<{ sent: boolean; reason?: string }> {
  if (user.username && user.username.trim()) {
    return { sent: false, reason: "already_has_username" };
  }

  const backupId = ensureFallbackIdentity(user);
  const state = user.usernameReminder!;
  if (!opts.force && state.enabled === false) {
    return { sent: false, reason: "dismissed" };
  }

  const today = todayWibKey();
  if (!opts.force && state.lastSentDateKey === today) {
    return { sent: false, reason: "already_sent_today" };
  }

  const payload = buildUsernameReminderPayload(user);
  const dispatch = await dispatchTelegramMessage({
    chatId: user.id,
    targetLabel: `${getUserDisplayName(user)} (${backupId})`,
    type: "username_reminder",
    text: payload.text,
    replyMarkup: payload.replyMarkup,
    userId: user.id,
  });

  if (dispatch.ok) {
    state.lastSentAt = Date.now();
    state.lastSentDateKey = today;
    state.totalSent = (state.totalSent || 0) + 1;
    saveDb();
    writeLog(
      "USERNAME_REMINDER",
      `${opts.triggeredBy ? `@${opts.triggeredBy}` : "sistem"} → ${getUserDisplayName(user)} (${backupId}): pengingat username #${state.totalSent}`,
    );
    return { sent: true };
  }

  return { sent: false, reason: dispatch.error || "dispatch_failed" };
}

export async function runDailyUsernameReminders(
  opts: { force?: boolean; triggeredBy?: string } = {},
): Promise<{
  checked: number;
  sent: number;
  skippedDismissed: number;
  skippedSentToday: number;
}> {
  const db = getDb();
  const today = todayWibKey();
  let checked = 0;
  let sent = 0;
  let skippedDismissed = 0;
  let skippedSentToday = 0;

  const liveBot = isLiveTelegramConfigured();
  for (const user of db.users) {
    if (user.username && user.username.trim()) continue;
    checked++;
    ensureFallbackIdentity(user);
    if (!opts.force && liveBot && user.id < 1000000) {
      continue;
    }
    if (!opts.force && user.usernameReminder?.enabled === false) {
      skippedDismissed++;
      continue;
    }
    if (!opts.force && user.usernameReminder?.lastSentDateKey === today) {
      skippedSentToday++;
      continue;
    }
    const r = await sendUsernameReminderToUser(user, opts);
    if (r.sent) sent++;
  }

  saveDb();
  return { checked, sent, skippedDismissed, skippedSentToday };
}

export async function dismissUsernameReminder(userId: number, by = "user"): Promise<{ ok: boolean; user?: BotUser }> {
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false };

  const backupId = ensureFallbackIdentity(user);
  user.usernameReminder = {
    ...(user.usernameReminder || { totalSent: 0 }),
    enabled: false,
    dismissedAt: Date.now(),
  };
  saveDb();

  writeLog(
    "USERNAME_REMINDER_DISMISS",
    `${getUserDisplayName(user)} (${backupId}) menonaktifkan pengingat username harian (${by})`,
  );

  await dispatchTelegramMessage({
    chatId: user.id,
    targetLabel: `${getUserDisplayName(user)} (${backupId})`,
    type: "system",
    text:
      `🔕 <b>Pengingat Username Dihentikan</b>\n\n` +
      `Kamu tidak akan lagi menerima notifikasi harian untuk menambahkan username.\n` +
      `Identitas cadanganmu tetap aktif sebagai <code>${backupId}</code>. ` +
      `Kapan saja kamu menambahkan @username di Telegram, cukup kirim /start ke bot untuk sinkronisasi otomatis dan mulai kumpulkan poin hadiah.`,
    userId: user.id,
  });

  return { ok: true, user };
}

export function restoreUsernameReminder(userId: number, by = "admin"): { ok: boolean; user?: BotUser } {
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false };

  const backupId = ensureFallbackIdentity(user);
  user.usernameReminder = {
    ...(user.usernameReminder || { totalSent: 0 }),
    enabled: true,
    dismissedAt: null,
    lastSentDateKey: null,
  };
  saveDb();

  writeLog(
    "USERNAME_REMINDER_RESTORE",
    `@${by} mengaktifkan kembali pengingat username harian untuk ${getUserDisplayName(user)} (${backupId})`,
  );
  return { ok: true, user };
}

export async function assignUsernameAndSync(
  userId: number,
  rawUsername: string,
  source = "admin",
): Promise<{ ok: boolean; message?: string; user?: BotUser }> {
  const clean = String(rawUsername || "").replace(/^@/, "").trim();
  if (!clean || !/^[a-zA-Z0-9_]{3,32}$/.test(clean)) {
    return {
      ok: false,
      message: "Username harus 3–32 karakter (huruf, angka, atau underscore).",
    };
  }

  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, message: "User tidak ditemukan." };

  const conflict = db.users.find(
    (u) => u.id !== userId && u.username && u.username.toLowerCase() === clean.toLowerCase(),
  );
  if (conflict) {
    return { ok: false, message: `@${clean} sudah dipakai user lain.` };
  }

  const backupId = ensureFallbackIdentity(user);
  const oldUsername = user.username ? user.username.toLowerCase() : null;
  user.username = clean;
  if (user.usernameReminder) {
    user.usernameReminder.enabled = false;
  }

  // Sync username across poin, nilai, snapshotNilai, presensi, klaim, assesmen
  for (const p of db.poin) {
    if (
      p.chat_id === user.id ||
      (p.backup_id && p.backup_id.toLowerCase() === backupId.toLowerCase()) ||
      p.username.toLowerCase() === backupId.toLowerCase() ||
      (oldUsername && p.username.toLowerCase() === oldUsername)
    ) {
      p.username = clean;
      p.chat_id = user.id;
      p.backup_id = backupId;
    }
  }

  for (const list of [db.nilai, db.snapshotNilai]) {
    for (const m of list) {
      for (const ko of m.kelas || []) {
        for (const arr of Object.values(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) {
            if (
              s.chat_id === user.id ||
              (s.backup_id && s.backup_id.toLowerCase() === backupId.toLowerCase()) ||
              (s.username && s.username.toLowerCase() === backupId.toLowerCase()) ||
              (oldUsername && s.username && s.username.toLowerCase() === oldUsername) ||
              (user.no_induk && s.no_induk === user.no_induk)
            ) {
              s.username = clean;
              s.chat_id = user.id;
              s.backup_id = backupId;
            }
          }
        }
      }
    }
  }

  for (const sesi of db.presensi) {
    for (const entri of sesi.peserta) {
      if (
        entri.chat_id === user.id ||
        (entri.backup_id && entri.backup_id.toLowerCase() === backupId.toLowerCase()) ||
        entri.username.toLowerCase() === backupId.toLowerCase() ||
        (oldUsername && entri.username.toLowerCase() === oldUsername)
      ) {
        entri.username = clean;
        entri.chat_id = user.id;
        entri.backup_id = backupId;
      }
    }
  }

  for (const klm of db.klaim) {
    if (
      klm.chat_id === user.id ||
      (klm.backup_id && klm.backup_id.toLowerCase() === backupId.toLowerCase()) ||
      klm.username.toLowerCase() === backupId.toLowerCase() ||
      (oldUsername && klm.username.toLowerCase() === oldUsername)
    ) {
      klm.username = clean;
      klm.chat_id = user.id;
      klm.backup_id = backupId;
    }
  }

  for (const asm of db.assesmen) {
    for (const ps of asm.peserta) {
      if (
        ps.chat_id === user.id ||
        (ps.backup_id && ps.backup_id.toLowerCase() === backupId.toLowerCase()) ||
        (ps.username && ps.username.toLowerCase() === backupId.toLowerCase()) ||
        (oldUsername && ps.username && ps.username.toLowerCase() === oldUsername)
      ) {
        ps.username = clean;
        ps.chat_id = user.id;
        ps.backup_id = backupId;
      }
    }
  }

  syncNilaiUsernamesFromUsers({ save: false });

  saveDb();
  writeLog(
    "USERNAME_LINK",
    `${getUserDisplayName(user)} (${backupId}) berhasil menghubungkan username @${clean} (${source})`,
  );

  await dispatchTelegramMessage({
    chatId: user.id,
    targetLabel: `@${clean}`,
    type: "notif",
    text:
      `🎉 <b>Username @${clean} Berhasil Terhubung!</b>\n\n` +
      `Identitas cadangan <code>${backupId}</code> kini sudah terhubung ke akun publik @${clean}. ` +
      `Sekarang kamu bisa mendapatkan poin keaktifan, menukar hadiah, dan menerima notifikasi akademik otomatis.`,
    userId: user.id,
  });

  return { ok: true, user };
}

export function linkUserToSantriNilai(userId: number, noInduk: string, by = "admin"): { ok: boolean; message?: string; santriNama?: string } {
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return { ok: false, message: "User Telegram tidak ditemukan." };

  const backupId = ensureFallbackIdentity(user);
  let matchedName = "";
  let updatedCount = 0;

  for (const list of [db.nilai, db.snapshotNilai]) {
    for (const m of list) {
      for (const ko of m.kelas || []) {
        for (const arr of Object.values(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) {
            if (s.no_induk === noInduk) {
              s.chat_id = user.id;
              s.backup_id = backupId;
              s.username = user.username || null;
              if (!matchedName) matchedName = s.nama;
              if (list === db.nilai) updatedCount++;
            }
          }
        }
      }
    }
  }

  if (!updatedCount) {
    return { ok: false, message: `No. Induk ${noInduk} tidak ditemukan di data nilai.` };
  }

  user.no_induk = noInduk;
  saveDb();
  writeLog(
    "LINK_SANTRI",
    `@${by} menautkan ${getUserDisplayName(user)} (${user.username ? `@${user.username}` : backupId}) ke santri ${matchedName} (${noInduk})`,
  );

  return { ok: true, santriNama: matchedName };
}

export async function registerOrSyncTelegramUser(from: {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}): Promise<{ user: BotUser; isNew: boolean; backupId: string }> {
  const db = getDb();
  const cleanIncomingUname = from.username ? from.username.replace(/^@/, "").trim() : undefined;
  let user = db.users.find((u) => u.id === from.id);
  if (!user && cleanIncomingUname) {
    user = db.users.find(
      (u) => u.id < 1000000 && u.username && u.username.toLowerCase() === cleanIncomingUname.toLowerCase(),
    );
    if (user) {
      user.id = from.id;
      user.backup_id = `ptk_${from.id}`;
    }
  }
  const isNew = !user;

  if (!user) {
    user = {
      id: from.id,
      first_name: from.first_name || "Santri",
      last_name: from.last_name,
      username: cleanIncomingUname,
      joinedAt: Date.now(),
    };
    db.users.push(user);
  } else {
    user.first_name = from.first_name || user.first_name;
    if (from.last_name !== undefined) user.last_name = from.last_name;
  }

  const backupId = ensureFallbackIdentity(user);

  if (from.username && from.username.trim()) {
    const clean = from.username.replace(/^@/, "").trim();
    if (user.username !== clean) {
      await assignUsernameAndSync(user.id, clean, "telegram_start");
    } else {
      syncNilaiUsernamesFromUsers({ save: false });
      saveDb();
    }
  } else {
    user.username = undefined;
    syncNilaiUsernamesFromUsers({ save: false });
    saveDb();
    if (user.usernameReminder?.enabled !== false) {
      await sendUsernameReminderToUser(user, { force: isNew, triggeredBy: "telegram_start" });
    }
  }

  return { user, isNew, backupId };
}
