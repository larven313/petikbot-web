import crypto from "crypto";
import { escapeTelegramHtml } from "../shared/top3Templates";
import { sendSkenarioPromptToSantri } from "./klaimSkenario";
import { notifyAdminsNewKlaim, resolveTelegramSuperAdmin } from "./klaimService";
import { getDb, isFallbackHandle, saveDb, writeLog } from "./store";
import { dispatchTelegramMessage } from "./telegram";
import type { BotDatabase, BotUser, HadiahItem, KlaimItem, PoinSantri, TelegramOutboxButton } from "./types";
import { ensureFallbackIdentity, findBotUserByIdentifier, getUserDisplayName } from "./usernameReminder";

export interface GiftEligibilityStatus {
  hadiah: HadiahItem;
  klaimSayaCount: number;
  approvedGlobalCount: number;
  pendingGlobalCount: number;
  sisaKuota: number | null;
  cukupPoin: boolean;
  eligible: boolean;
}

export interface SantriGiftSnapshot {
  poinEntry: PoinSantri;
  botUser?: BotUser;
  totalPoin: number;
  poinPending: number;
  poinTersedia: number;
  eligibleGifts: GiftEligibilityStatus[];
  allActiveStatuses: GiftEligibilityStatus[];
}

export function doesKlaimMatchSantriEntry(
  k: KlaimItem,
  poinEntry: Pick<PoinSantri, "username" | "backup_id" | "chat_id">,
  botUser?: Pick<BotUser, "id" | "username" | "backup_id">,
): boolean {
  if (poinEntry.chat_id && k.chat_id === poinEntry.chat_id) return true;
  if (botUser?.id && k.chat_id === botUser.id) return true;
  if (poinEntry.backup_id && k.backup_id && k.backup_id.toLowerCase() === poinEntry.backup_id.toLowerCase()) {
    return true;
  }
  if (botUser?.backup_id && k.backup_id && k.backup_id.toLowerCase() === botUser.backup_id.toLowerCase()) {
    return true;
  }
  if (poinEntry.username && k.username && k.username.toLowerCase() === poinEntry.username.toLowerCase()) {
    return true;
  }
  if (botUser?.username && k.username && k.username.toLowerCase() === botUser.username.toLowerCase()) {
    return true;
  }
  return false;
}

export function findBotUserForPoinEntry(db: BotDatabase, poinEntry: PoinSantri): BotUser | undefined {
  if (poinEntry.chat_id) {
    const byId = db.users.find((u) => u.id === poinEntry.chat_id);
    if (byId) return byId;
  }
  if (poinEntry.no_induk) {
    const byNoInduk = db.users.find((u) => u.no_induk && u.no_induk === poinEntry.no_induk);
    if (byNoInduk) return byNoInduk;
  }
  if (poinEntry.backup_id) {
    const lowerB = poinEntry.backup_id.toLowerCase();
    const byB = db.users.find((u) => ensureFallbackIdentity(u).toLowerCase() === lowerB);
    if (byB) return byB;
  }
  if (poinEntry.username) {
    const lowerU = poinEntry.username.replace(/^@/, "").toLowerCase();
    const byU = db.users.find(
      (u) =>
        (u.username && u.username.toLowerCase() === lowerU) ||
        ensureFallbackIdentity(u).toLowerCase() === lowerU,
    );
    if (byU) return byU;
  }
  return findBotUserByIdentifier(poinEntry.chat_id || poinEntry.backup_id || poinEntry.username);
}

export function getSantriNotifTrackingKey(poinEntry: PoinSantri, botUser?: BotUser): string {
  if (poinEntry.no_induk) return `ni_${poinEntry.no_induk.trim().toLowerCase()}`;
  const uid = botUser?.id || poinEntry.chat_id;
  if (uid) return `uid_${uid}`;
  const handle = (botUser?.username || poinEntry.username || poinEntry.backup_id || poinEntry.nama)
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
  return `un_${handle}`;
}

export function getSantriGiftSnapshot(db: BotDatabase, poinEntry: PoinSantri, botUserOpt?: BotUser): SantriGiftSnapshot {
  const botUser = botUserOpt || findBotUserForPoinEntry(db, poinEntry);
  const myPendingClaims = db.klaim.filter(
    (k) => k.status === "pending" && doesKlaimMatchSantriEntry(k, poinEntry, botUser),
  );
  const poinPending = myPendingClaims.reduce((acc, k) => acc + (Number(k.poin) || 0), 0);
  const poinTersedia = Math.max(0, poinEntry.total_poin - poinPending);

  const allActiveStatuses: GiftEligibilityStatus[] = db.hadiah
    .filter((h) => h.aktif)
    .map((h) => {
      const relevantClaims = db.klaim.filter(
        (k) => k.hadiah_id === h.id && (k.status === "pending" || k.status === "disetujui"),
      );
      const approvedGlobalCount = relevantClaims.filter((k) => k.status === "disetujui").length;
      const pendingGlobalCount = relevantClaims.filter((k) => k.status === "pending").length;
      const klaimSayaCount = relevantClaims.filter((k) => doesKlaimMatchSantriEntry(k, poinEntry, botUser)).length;

      const maxForMe = h.batas_tipe === "per_santri" ? h.batas : Number.MAX_SAFE_INTEGER;
      const maxGlobal = h.batas_tipe === "global" ? h.batas : (h.batas_global ?? Number.MAX_SAFE_INTEGER);
      const sisaPerSantri = Math.max(0, maxForMe - klaimSayaCount);
      const sisaGlobal = Math.max(0, maxGlobal - approvedGlobalCount);
      const sisaKuotaRaw = Math.min(sisaPerSantri, sisaGlobal);
      const sisaKuota = Number.isFinite(sisaKuotaRaw) ? sisaKuotaRaw : null;

      const cukupPoin = poinTersedia >= h.poin;
      const eligible = cukupPoin && sisaPerSantri > 0 && sisaGlobal > 0;
      return {
        hadiah: h,
        klaimSayaCount,
        approvedGlobalCount,
        pendingGlobalCount,
        sisaKuota,
        cukupPoin,
        eligible,
      };
    })
    .sort((a, b) => a.hadiah.poin - b.hadiah.poin || a.hadiah.nama.localeCompare(b.hadiah.nama, "id"));

  const eligibleGifts = allActiveStatuses.filter((g) => g.eligible);

  return {
    poinEntry,
    botUser,
    totalPoin: poinEntry.total_poin,
    poinPending,
    poinTersedia,
    eligibleGifts,
    allActiveStatuses,
  };
}

function makeShortButtonLabel(name: string, max = 30): string {
  const clean = name.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function buildClaimCallbackData(hadiahId: string): string | null {
  const cb = `klm:${hadiahId}`;
  return Buffer.byteLength(cb, "utf8") <= 64 ? cb : null;
}

export function pruneEligibilityHistoryForEntry(db: BotDatabase, poinEntry: PoinSantri): boolean {
  if (!db.settings?.eligibleGiftNotifMap) return false;
  const snapshot = getSantriGiftSnapshot(db, poinEntry);
  const trackingKey = getSantriNotifTrackingKey(poinEntry, snapshot.botUser);
  const prev = db.settings.eligibleGiftNotifMap[trackingKey];
  if (!Array.isArray(prev) || prev.length === 0) return false;

  const eligibleSet = new Set(snapshot.eligibleGifts.map((g) => g.hadiah.id));
  const next = prev.filter((id) => eligibleSet.has(id));
  if (next.length === prev.length) return false;

  if (next.length === 0) {
    delete db.settings.eligibleGiftNotifMap[trackingKey];
  } else {
    db.settings.eligibleGiftNotifMap[trackingKey] = next;
  }
  return true;
}

export async function checkAndNotifyEligibleGiftsForSantri(
  poinEntry: PoinSantri,
  opts?: { force?: boolean; reason?: string },
): Promise<{ notified: boolean; giftIds: string[]; viaBotApi?: boolean }> {
  const db = getDb();
  if (!db.settings) db.settings = { dailyUsernameReminderEnabled: true };
  if (!db.settings.eligibleGiftNotifMap || typeof db.settings.eligibleGiftNotifMap !== "object") {
    db.settings.eligibleGiftNotifMap = {};
  }

  const snapshot = getSantriGiftSnapshot(db, poinEntry);
  const trackingKey = getSantriNotifTrackingKey(poinEntry, snapshot.botUser);
  const prevIds = Array.isArray(db.settings.eligibleGiftNotifMap[trackingKey])
    ? db.settings.eligibleGiftNotifMap[trackingKey]
    : [];

  const eligibleIds = snapshot.eligibleGifts.map((g) => g.hadiah.id);
  const eligibleSet = new Set(eligibleIds);
  const keptPrevIds = prevIds.filter((id) => eligibleSet.has(id));

  const newGifts = opts?.force
    ? snapshot.eligibleGifts
    : snapshot.eligibleGifts.filter((g) => !keptPrevIds.includes(g.hadiah.id));

  const targetChatId = snapshot.botUser?.id || poinEntry.chat_id || null;
  if (!targetChatId) {
    if (keptPrevIds.length !== prevIds.length) {
      if (keptPrevIds.length === 0) delete db.settings.eligibleGiftNotifMap[trackingKey];
      else db.settings.eligibleGiftNotifMap[trackingKey] = keptPrevIds;
      saveDb();
    }
    return { notified: false, giftIds: [] };
  }

  if (newGifts.length === 0) {
    if (keptPrevIds.length !== prevIds.length) {
      if (keptPrevIds.length === 0) delete db.settings.eligibleGiftNotifMap[trackingKey];
      else db.settings.eligibleGiftNotifMap[trackingKey] = keptPrevIds;
      saveDb();
    }
    return { notified: false, giftIds: [] };
  }

  const targetLabel = snapshot.botUser?.username
    ? `@${snapshot.botUser.username}`
    : poinEntry.username && !isFallbackHandle(poinEntry.username)
      ? `@${poinEntry.username}`
      : `${poinEntry.nama} (${poinEntry.backup_id || `ptk_${targetChatId}`})`;

  const displayedGifts = newGifts.slice(0, 5);
  const extraCount = newGifts.length - displayedGifts.length;

  const giftLines = displayedGifts
    .map((g) => {
      const kuotaNote =
        g.sisaKuota !== null ? ` · sisa kuota ${g.sisaKuota}` : "";
      const queueNote =
        g.pendingGlobalCount > 0 ? ` · <i>${g.pendingGlobalCount} antrean pending</i>` : "";
      return (
        `• <b>${escapeTelegramHtml(g.hadiah.nama)}</b> (${g.hadiah.poin} poin${kuotaNote}${queueNote})\n` +
        `  👉 Command: <code>/klaim ${escapeTelegramHtml(g.hadiah.id)}</code>`
      );
    })
    .join("\n");

  const extraLine = extraCount > 0 ? `\n<i>...dan ${extraCount} hadiah lainnya (ketik /hadiah untuk melihat semua).</i>` : "";
  const pendingNote =
    snapshot.poinPending > 0
      ? ` (Total ${snapshot.totalPoin} poin, ${snapshot.poinPending} poin sedang pending)`
      : "";

  const firstGift = displayedGifts[0];
  const text =
    `🎉 <b>Selamat! Poin Kamu Sudah Cukup untuk Klaim Hadiah!</b>\n\n` +
    `👤 <b>Santri:</b> ${escapeTelegramHtml(poinEntry.nama)}\n` +
    `💰 <b>Poin Tersedia:</b> ${snapshot.poinTersedia} poin${pendingNote}\n\n` +
    `🎁 <b>Hadiah yang bisa langsung kamu klaim:</b>\n` +
    `${giftLines}${extraLine}\n\n` +
    `📌 <b>Cara Klaim:</b>\n` +
    `1. Kirim command <code>/klaim ${escapeTelegramHtml(firstGift.hadiah.id)}</code> di bot ini atau ketik <code>/hadiah</code> untuk memilih hadiah\n` +
    `2. Atau klik langsung tombol klaim di bawah ini\n` +
    `3. Bisa juga lewat Portal Web → menu <b>Klaim &amp; Hadiah</b>`;

  const inlineRows: TelegramOutboxButton[][] = [];
  for (const g of displayedGifts.slice(0, 4)) {
    const cb = buildClaimCallbackData(g.hadiah.id);
    if (cb) {
      inlineRows.push([
        {
          text: `🎁 Klaim: ${makeShortButtonLabel(g.hadiah.nama)} (${g.hadiah.poin} pt)`,
          callback_data: cb,
        },
      ]);
    }
  }
  inlineRows.push([{ text: "📋 Lihat Semua Hadiah (/hadiah)", callback_data: "hl:list" }]);

  const dispatchRes = await dispatchTelegramMessage({
    chatId: targetChatId,
    targetLabel,
    type: "klaim",
    text,
    replyMarkup: { inline_keyboard: inlineRows },
    userId: targetChatId,
    skipErrorLog: true,
  });

  db.settings.eligibleGiftNotifMap[trackingKey] = eligibleIds;
  saveDb();

  writeLog(
    "HADIAH_ELIGIBLE",
    `Notif klaim hadiah dikirim ke ${poinEntry.nama} (${targetLabel}, ${snapshot.poinTersedia} poin) → ${newGifts
      .map((g) => g.hadiah.id)
      .join(", ")}`,
  );

  return {
    notified: true,
    giftIds: newGifts.map((g) => g.hadiah.id),
    viaBotApi: dispatchRes.viaBotApi,
  };
}

export async function checkAndNotifyEligibleGiftsForIdentifier(
  identifier: string | number,
  opts?: { force?: boolean; reason?: string },
): Promise<{ notified: boolean; giftIds: string[]; viaBotApi?: boolean }> {
  const db = getDb();
  const strId = String(identifier).replace(/^@/, "").trim();
  const lower = strId.toLowerCase();
  const numId = typeof identifier === "number" ? identifier : /^\d+$/.test(strId) ? Number(strId) : null;
  const botUser = findBotUserByIdentifier(numId || strId);

  const entry = db.poin.find(
    (p) =>
      (numId !== null && p.chat_id === numId) ||
      (botUser && p.chat_id === botUser.id) ||
      (botUser?.no_induk && p.no_induk === botUser.no_induk) ||
      (p.username && p.username.toLowerCase() === lower) ||
      (p.backup_id && p.backup_id.toLowerCase() === lower) ||
      (botUser?.username && p.username.toLowerCase() === botUser.username.toLowerCase()),
  );
  if (!entry) return { notified: false, giftIds: [] };
  return checkAndNotifyEligibleGiftsForSantri(entry, opts);
}

export async function runGiftEligibilitySweepForAllSantri(opts?: {
  onlyInitialOnce?: boolean;
  force?: boolean;
  triggeredBy?: string;
}): Promise<{
  skipped: boolean;
  checked: number;
  notifiedSantriCount: number;
  details: Array<{ nama: string; username: string; giftIds: string[] }>;
}> {
  const db = getDb();
  if (!db.settings) db.settings = { dailyUsernameReminderEnabled: true };

  if (opts?.onlyInitialOnce && db.settings.initialGiftEligibilitySweepDoneAt) {
    return { skipped: true, checked: 0, notifiedSantriCount: 0, details: [] };
  }

  const sortedEntries = [...db.poin].sort((a, b) => b.total_poin - a.total_poin);
  const details: Array<{ nama: string; username: string; giftIds: string[] }> = [];

  for (const entry of sortedEntries) {
    const res = await checkAndNotifyEligibleGiftsForSantri(entry, {
      force: opts?.force,
      reason: opts?.triggeredBy || "sweep",
    });
    if (res.notified) {
      details.push({
        nama: entry.nama,
        username: entry.username,
        giftIds: res.giftIds,
      });
    }
  }

  if (opts?.onlyInitialOnce) {
    db.settings.initialGiftEligibilitySweepDoneAt = Date.now();
    saveDb();
  }

  writeLog(
    "HADIAH_ELIGIBLE_SWEEP",
    `Sweep kelayakan hadiah (${opts?.triggeredBy || "otomatis"}): ${sortedEntries.length} santri diperiksa, ${details.length} santri dikirimi notifikasi klaim`,
  );

  return {
    skipped: false,
    checked: sortedEntries.length,
    notifiedSantriCount: details.length,
    details,
  };
}

function findSantriContextForTelegramActor(
  db: BotDatabase,
  fromId: number,
  fromUsername?: string | null,
): { botUser?: BotUser; poinEntry?: PoinSantri } {
  const cleanUname = String(fromUsername || "").replace(/^@/, "").trim().toLowerCase();
  const botUser =
    db.users.find((u) => u.id === fromId) ||
    (cleanUname ? db.users.find((u) => u.username && u.username.toLowerCase() === cleanUname) : undefined);

  const poinEntry = db.poin.find(
    (p) =>
      p.chat_id === fromId ||
      (botUser?.no_induk && p.no_induk === botUser.no_induk) ||
      (botUser?.backup_id && p.backup_id && p.backup_id.toLowerCase() === botUser.backup_id.toLowerCase()) ||
      (cleanUname && p.username && p.username.toLowerCase() === cleanUname) ||
      (botUser?.username && p.username && p.username.toLowerCase() === botUser.username.toLowerCase()),
  );

  return { botUser, poinEntry };
}

export async function sendTelegramHadiahCatalogToUser(
  fromId: number,
  fromUsername?: string | null,
): Promise<void> {
  const db = getDb();
  const { botUser, poinEntry } = findSantriContextForTelegramActor(db, fromId, fromUsername);
  const label = fromUsername
    ? `@${fromUsername}`
    : botUser?.username
      ? `@${botUser.username}`
      : botUser
        ? `${getUserDisplayName(botUser)} (${ensureFallbackIdentity(botUser)})`
        : `ID: ${fromId}`;

  const activeGifts = db.hadiah.filter((h) => h.aktif).sort((a, b) => a.poin - b.poin);
  if (activeGifts.length === 0) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: label,
      type: "klaim",
      text: "🎁 Saat ini belum ada hadiah yang sedang aktif. Pantau terus info terbaru dari admin!",
      userId: fromId,
      skipErrorLog: true,
    });
    return;
  }

  const snapshot = poinEntry ? getSantriGiftSnapshot(db, poinEntry, botUser) : null;
  const poinTersedia = snapshot?.poinTersedia ?? 0;

  const lines: string[] = [];
  const buttons: TelegramOutboxButton[][] = [];

  for (const h of activeGifts) {
    const statusObj = snapshot?.allActiveStatuses.find((s) => s.hadiah.id === h.id);
    const maxForMe = h.batas_tipe === "per_santri" ? h.batas : Number.MAX_SAFE_INTEGER;
    const maxGlobal = h.batas_tipe === "global" ? h.batas : (h.batas_global ?? Number.MAX_SAFE_INTEGER);
    const approvedGlobal = db.klaim.filter((k) => k.hadiah_id === h.id && k.status === "disetujui").length;
    const sisaGlobal = Math.max(0, maxGlobal - approvedGlobal);

    let statusText = "";
    if (!poinEntry) {
      statusText = `🔒 Poin belum cukup (0/${h.poin})`;
    } else if (statusObj?.eligible) {
      statusText = `✅ Bisa diklaim → <code>/klaim ${escapeTelegramHtml(h.id)}</code>`;
      const cb = buildClaimCallbackData(h.id);
      if (cb && buttons.length < 6) {
        buttons.push([{ text: `🎁 Klaim: ${makeShortButtonLabel(h.nama)} (${h.poin} pt)`, callback_data: cb }]);
      }
    } else if (statusObj && statusObj.klaimSayaCount >= maxForMe) {
      statusText = `☑️ Kamu sudah mencapai batas klaim`;
    } else if (sisaGlobal <= 0) {
      statusText = `📦 Kuota habis`;
    } else {
      const kurang = Math.max(0, h.poin - poinTersedia);
      statusText = `⏳ Kurang ${kurang} poin lagi`;
    }

    lines.push(
      `• <b>${escapeTelegramHtml(h.nama)}</b> — <b>${h.poin} poin</b>\n` +
        (h.deskripsi && h.deskripsi !== h.nama ? `  ${escapeTelegramHtml(h.deskripsi)}\n` : "") +
        `  ${statusText}`,
    );
  }

  const headerPoin = snapshot
    ? `💰 Poin kamu: <b>${snapshot.poinTersedia} poin</b>` +
      (snapshot.poinPending > 0 ? ` (${snapshot.poinPending} poin sedang pending)` : "")
    : `💰 Poin kamu: <b>0 poin</b>`;

  await dispatchTelegramMessage({
    chatId: fromId,
    targetLabel: label,
    type: "klaim",
    text:
      `🎁 <b>Daftar Hadiah Penukaran Poin</b>\n` +
      `${headerPoin}\n\n` +
      `${lines.join("\n\n")}\n\n` +
      `ℹ️ Ketik <code>/klaim &lt;kode_hadiah&gt;</code> atau klik tombol di bawah untuk langsung mengajukan klaim.`,
    replyMarkup: buttons.length ? { inline_keyboard: buttons } : undefined,
    userId: fromId,
    skipErrorLog: true,
  });
}

export async function submitSantriGiftClaimFromTelegram(
  fromId: number,
  fromUsername: string | undefined,
  rawHadiahId: string,
): Promise<{ ok: true; klaim: KlaimItem } | { ok: false; message: string }> {
  const db = getDb();
  const cleanGiftInput = rawHadiahId.trim();
  const hadiah =
    db.hadiah.find((h) => h.id.toLowerCase() === cleanGiftInput.toLowerCase()) ||
    db.hadiah.find((h) => h.nama.toLowerCase() === cleanGiftInput.toLowerCase());

  if (!hadiah || !hadiah.aktif) {
    return {
      ok: false,
      message: `Hadiah "${cleanGiftInput}" tidak ditemukan atau sedang nonaktif. Ketik /hadiah untuk melihat daftar hadiah aktif.`,
    };
  }

  const { botUser, poinEntry } = findSantriContextForTelegramActor(db, fromId, fromUsername);
  if (!poinEntry) {
    return {
      ok: false,
      message: "Catatan poin kamu belum terdaftar. Hubungi admin atau ikuti kegiatan untuk mengumpulkan poin.",
    };
  }

  const snapshot = getSantriGiftSnapshot(db, poinEntry, botUser);
  if (snapshot.poinTersedia < hadiah.poin) {
    const pendingHint =
      snapshot.poinPending > 0 ? ` (${snapshot.poinPending} poin sedang menunggu persetujuan klaim lain)` : "";
    return {
      ok: false,
      message: `Poin tersedia kamu (${snapshot.poinTersedia} poin) belum cukup untuk "${hadiah.nama}" (${hadiah.poin} poin)${pendingHint}.`,
    };
  }

  const statusObj = snapshot.allActiveStatuses.find((s) => s.hadiah.id === hadiah.id);
  const maxForMe = hadiah.batas_tipe === "per_santri" ? hadiah.batas : Number.MAX_SAFE_INTEGER;
  const maxGlobal = hadiah.batas_tipe === "global" ? hadiah.batas : (hadiah.batas_global ?? Number.MAX_SAFE_INTEGER);

  if (statusObj && statusObj.klaimSayaCount >= maxForMe) {
    return {
      ok: false,
      message: `Kamu sudah mencapai batas maksimal klaim untuk "${hadiah.nama}" (${hadiah.batas}x).`,
    };
  }
  if (statusObj && statusObj.approvedGlobalCount >= maxGlobal) {
    return {
      ok: false,
      message: `Kuota hadiah "${hadiah.nama}" sudah terpenuhi.`,
    };
  }

  const newKlaim: KlaimItem = {
    id: `kl_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
    username: poinEntry.username || botUser?.username || fromUsername || ensureFallbackIdentity(botUser || { id: fromId, first_name: poinEntry.nama, joinedAt: Date.now() }),
    backup_id: poinEntry.backup_id || (botUser ? ensureFallbackIdentity(botUser) : `ptk_${fromId}`),
    chat_id: botUser?.id || poinEntry.chat_id || fromId,
    nama: poinEntry.nama || (botUser ? getUserDisplayName(botUser) : fromUsername || `User ${fromId}`),
    hadiah_id: hadiah.id,
    hadiah_nama: hadiah.nama,
    poin: hadiah.poin,
    status: "pending",
    at: Date.now(),
  };

  db.klaim.push(newKlaim);
  pruneEligibilityHistoryForEntry(db, poinEntry);
  saveDb();
  writeLog("KLAIM_AJUKAN", `${newKlaim.nama} mengajukan klaim ${hadiah.nama} (${hadiah.poin} poin) via bot Telegram`);

  const targetLabel = newKlaim.username && !isFallbackHandle(newKlaim.username)
    ? `@${newKlaim.username}`
    : `${newKlaim.nama} (${newKlaim.backup_id || `ptk_${fromId}`})`;

  if (hadiah.skenario && hadiah.skenario.length > 0) {
    await sendSkenarioPromptToSantri(newKlaim, hadiah);
  } else {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel,
      type: "klaim",
      text:
        `📝 <b>Pengajuan Klaim Hadiah Dikirim!</b>\n\n` +
        `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(hadiah.nama)} (${hadiah.poin} poin)\n` +
        `🆔 <b>ID Klaim:</b> <code>${escapeTelegramHtml(newKlaim.id)}</code>\n\n` +
        `Menunggu persetujuan admin. Kamu akan otomatis diberi kabar setelah diproses.`,
      userId: fromId,
      skipErrorLog: true,
    });
  }

  await notifyAdminsNewKlaim(db, newKlaim, hadiah.nama, hadiah.poin);

  return { ok: true, klaim: newKlaim };
}

export async function handleTelegramSantriGiftCommand(
  fromId: number,
  fromUsername: string | undefined,
  rawText: string,
): Promise<boolean> {
  const text = rawText.trim();
  const cmd = text.split(/\s+/)[0]?.toLowerCase().split("@")[0] || "";

  if (["/hadiah", "/tukar", "/poin_hadiah"].includes(cmd)) {
    await sendTelegramHadiahCatalogToUser(fromId, fromUsername);
    return true;
  }

  if (cmd !== "/klaim") {
    return false;
  }

  const arg = text.slice(cmd.length).trim();
  const adminCheck = resolveTelegramSuperAdmin(fromId, fromUsername);

  // Preserve admin `/klaim` pending-queue shortcut when no gift ID is specified
  if (adminCheck.authorized && (!arg || arg.toLowerCase() === "pending" || arg.startsWith("kl_"))) {
    return false;
  }

  if (!arg) {
    await sendTelegramHadiahCatalogToUser(fromId, fromUsername);
    return true;
  }

  const res = await submitSantriGiftClaimFromTelegram(fromId, fromUsername, arg);
  if (!res.ok) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: fromUsername ? `@${fromUsername}` : `ID: ${fromId}`,
      type: "klaim",
      text: `⚠️ ${escapeTelegramHtml(res.message)}`,
      userId: fromId,
      skipErrorLog: true,
    });
  }
  return true;
}

export async function handleTelegramSantriGiftCallback(
  data: string,
  fromId: number,
  fromUsername?: string | null,
): Promise<{ handled: boolean; answerText?: string }> {
  if (data === "hl:list") {
    await sendTelegramHadiahCatalogToUser(fromId, fromUsername);
    return { handled: true, answerText: "Daftar hadiah dikirim." };
  }

  if (!data.startsWith("klm:")) return { handled: false };
  const hadiahId = data.slice(4).trim();
  if (!hadiahId) return { handled: true, answerText: "Kode hadiah tidak valid." };

  const res = await submitSantriGiftClaimFromTelegram(fromId, fromUsername || undefined, hadiahId);
  if (!res.ok) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: fromUsername ? `@${fromUsername}` : `ID: ${fromId}`,
      type: "klaim",
      text: `⚠️ ${escapeTelegramHtml(res.message)}`,
      userId: fromId,
      skipErrorLog: true,
    });
    return { handled: true, answerText: res.message.slice(0, 120) };
  }

  return { handled: true, answerText: `Klaim ${res.klaim.hadiah_nama} diajukan!` };
}
