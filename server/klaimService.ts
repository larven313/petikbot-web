import crypto from "crypto";
import fs from "fs";
import path from "path";
import { sanitizeKlaimSkenarioInput, formatSkenarioText } from "./klaimSkenario";
import { getDb, isFallbackHandle, saveDb, writeLog } from "./store";
import { dispatchTelegramMessage, isLiveTelegramConfigured, type TelegramAttachmentOption } from "./telegram";
import type { KlaimBukti, KlaimBuktiMedia, KlaimItem, TelegramOutboxButton } from "./types";
import { ensureFallbackIdentity, findBotUserByIdentifier, getUserDisplayName } from "./usernameReminder";
import { escapeTelegramHtml } from "../shared/top3Templates";

export const KLAIM_UPLOAD_DIR = path.resolve(process.cwd(), "data", "uploads", "klaim");
export const MAX_KLAIM_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ALLOWED_KLAIM_EXTENSIONS: Record<string, { mime: string; kind: "image" | "video" | "file" }> = {
  ".jpg": { mime: "image/jpeg", kind: "image" },
  ".jpeg": { mime: "image/jpeg", kind: "image" },
  ".png": { mime: "image/png", kind: "image" },
  ".webp": { mime: "image/webp", kind: "image" },
  ".gif": { mime: "image/gif", kind: "image" },
  ".mp4": { mime: "video/mp4", kind: "video" },
  ".mov": { mime: "video/quicktime", kind: "video" },
  ".webm": { mime: "video/webm", kind: "video" },
  ".m4v": { mime: "video/x-m4v", kind: "video" },
  ".pdf": { mime: "application/pdf", kind: "file" },
  ".txt": { mime: "text/plain; charset=utf-8", kind: "file" },
  ".csv": { mime: "text/csv; charset=utf-8", kind: "file" },
  ".doc": { mime: "application/msword", kind: "file" },
  ".docx": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", kind: "file" },
  ".xls": { mime: "application/vnd.ms-excel", kind: "file" },
  ".xlsx": { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "file" },
  ".ppt": { mime: "application/vnd.ms-powerpoint", kind: "file" },
  ".pptx": { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", kind: "file" },
  ".zip": { mime: "application/zip", kind: "file" },
  ".rar": { mime: "application/vnd.rar", kind: "file" },
};

interface PendingAdminProofState {
  klaimId: string;
  adminUsername: string;
  at: number;
}

const pendingAdminProofs = new Map<number, PendingAdminProofState>();

export function getSafeBuktiFilePath(fileName: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) return null;
  const ext = path.extname(fileName).toLowerCase();
  if (!ALLOWED_KLAIM_EXTENSIONS[ext]) return null;
  const resolved = path.resolve(KLAIM_UPLOAD_DIR, fileName);
  if (!resolved.startsWith(KLAIM_UPLOAD_DIR + path.sep)) return null;
  return resolved;
}

export function saveBuktiBuffer(rawOriginalName: string, buffer: Buffer): { ok: true; media: KlaimBuktiMedia } | { ok: false; message: string } {
  const safeOriginal = String(rawOriginalName || "bukti.jpg")
    .trim()
    .replace(/[\r\n"/\\]/g, "_")
    .slice(0, 120);
  const ext = path.extname(safeOriginal).toLowerCase() || ".jpg";
  const spec = ALLOWED_KLAIM_EXTENSIONS[ext];
  if (!spec) {
    return {
      ok: false,
      message: `Format file "${ext}" tidak didukung. Gunakan gambar, video, PDF, dokumen Office, teks/CSV, atau ZIP/RAR.`,
    };
  }
  if (!buffer.length) {
    return { ok: false, message: "File kosong." };
  }
  if (buffer.length > MAX_KLAIM_UPLOAD_BYTES) {
    return { ok: false, message: "Ukuran file melebihi batas 20 MB." };
  }
  if (!fs.existsSync(KLAIM_UPLOAD_DIR)) {
    fs.mkdirSync(KLAIM_UPLOAD_DIR, { recursive: true });
  }
  const storedName = `bukti_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
  const fullPath = path.resolve(KLAIM_UPLOAD_DIR, storedName);
  fs.writeFileSync(fullPath, buffer);
  return {
    ok: true,
    media: {
      id: `bkt_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      kind: spec.kind,
      fileName: storedName,
      originalName: safeOriginal,
      mimeType: spec.mime,
      size: buffer.length,
      url: `/api/klaim/bukti-file/${encodeURIComponent(storedName)}`,
      uploadedAt: Date.now(),
    },
  };
}

export async function downloadTelegramFileToBukti(
  fileId: string,
  suggestedName?: string,
  fallbackExt = ".jpg",
): Promise<KlaimBuktiMedia | null> {
  if (!isLiveTelegramConfigured() || !fileId) return null;
  const token = (process.env.BOT_TOKEN || "").trim();
  try {
    const infoRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`);
    const infoJson = (await infoRes.json()) as { ok: boolean; result?: { file_path?: string } };
    const filePath = infoJson?.result?.file_path;
    if (!infoJson.ok || !filePath) return null;

    const dlRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!dlRes.ok) return null;
    const arrBuf = await dlRes.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    const extFromPath = path.extname(filePath).toLowerCase();
    const chosenName =
      suggestedName ||
      (extFromPath && ALLOWED_KLAIM_EXTENSIONS[extFromPath]
        ? `telegram_${Date.now()}${extFromPath}`
        : `telegram_${Date.now()}${fallbackExt}`);
    const saved = saveBuktiBuffer(chosenName, buf);
    return saved.ok ? saved.media : null;
  } catch {
    return null;
  }
}

export function sanitizeKlaimBuktiInput(rawBukti: unknown, updatedBy: string): KlaimBukti | null {
  if (!rawBukti || typeof rawBukti !== "object") return null;
  const obj = rawBukti as { teks?: unknown; media?: unknown };
  const teks = typeof obj.teks === "string" ? obj.teks.trim().slice(0, 2000) : "";
  const mediaList: KlaimBuktiMedia[] = [];
  if (Array.isArray(obj.media)) {
    for (const item of obj.media.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      const m = item as Record<string, unknown>;
      const fileName = String(m.fileName || "").trim();
      const safePath = getSafeBuktiFilePath(fileName);
      if (!safePath || !fs.existsSync(safePath)) continue;
      const ext = path.extname(fileName).toLowerCase();
      const spec = ALLOWED_KLAIM_EXTENSIONS[ext];
      if (!spec) continue;
      const stat = fs.statSync(safePath);
      mediaList.push({
        id: String(m.id || `bkt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
        kind: spec.kind,
        fileName,
        originalName: String(m.originalName || fileName).replace(/[\r\n"/\\]/g, "_").slice(0, 120),
        mimeType: spec.mime,
        size: stat.size,
        url: `/api/klaim/bukti-file/${encodeURIComponent(fileName)}`,
        uploadedAt: Number(m.uploadedAt) || Date.now(),
      });
    }
  }
  if (!teks && mediaList.length === 0) return null;
  return {
    teks: teks || null,
    media: mediaList,
    updatedAt: Date.now(),
    updatedBy,
  };
}

export function getPrimaryAttachmentForBukti(bukti?: KlaimBukti | null): TelegramAttachmentOption | null {
  if (!bukti?.media?.length) return null;
  const imageFirst = bukti.media.find((m) => m.kind === "image") || bukti.media[0];
  const safePath = getSafeBuktiFilePath(imageFirst.fileName);
  if (!safePath || !fs.existsSync(safePath)) return null;
  return {
    kind: imageFirst.kind,
    filePath: safePath,
    originalName: imageFirst.originalName,
    mimeType: imageFirst.mimeType,
  };
}

export async function notifyUsersApprovedKlaim(
  db: ReturnType<typeof getDb>,
  klaim: KlaimItem,
  opts: {
    sisaPoinClaimant?: number;
    notifSemuaUser?: boolean;
    kirimKeGrup?: boolean;
    grupId?: number | null;
    isProofUpdate?: boolean;
  },
): Promise<number> {
  const claimant = findBotUserByIdentifier(klaim.chat_id || klaim.backup_id || klaim.username);
  const attachment = getPrimaryAttachmentForBukti(klaim.bukti);
  const buktiLines: string[] = [];
  if (klaim.bukti?.teks) {
    buktiLines.push(`📝 <b>Catatan/Bukti:</b> ${escapeTelegramHtml(klaim.bukti.teks)}`);
  }
  if (klaim.bukti?.media?.length) {
    buktiLines.push(
      `📎 <b>Lampiran (${klaim.bukti.media.length}):</b> ${klaim.bukti.media
        .map((m) => escapeTelegramHtml(m.originalName))
        .join(", ")}`,
    );
  }
  const buktiSection = buktiLines.length ? `\n\n${buktiLines.join("\n")}` : "";

  const skenarioLine = klaim.skenario
    ? `\n🎯 <b>Metode/Skenario:</b> ${escapeTelegramHtml(formatSkenarioText(klaim.skenario))}`
    : "";

  let totalNotified = 0;

  if (claimant) {
    const claimantText = opts.isProofUpdate
      ? `📎 <b>Bukti Klaim Hadiah Diperbarui</b>\n🎁 <b>Hadiah:</b> ${escapeTelegramHtml(klaim.hadiah_nama)}${skenarioLine}\n👤 <b>Admin:</b> @${escapeTelegramHtml(klaim.diproseOleh || "-")}${buktiSection}`
      : `✅ <b>Klaim Hadiah Disetujui!</b>\n🎁 ${escapeTelegramHtml(klaim.hadiah_nama)}${skenarioLine}` +
        (opts.sisaPoinClaimant !== undefined ? `\n💰 Sisa poin: <b>${opts.sisaPoinClaimant}</b>` : "") +
        `${buktiSection}\n\nHubungi admin untuk informasi pengambilan hadiah.`;

    await dispatchTelegramMessage({
      chatId: claimant.id,
      targetLabel: claimant.username ? `@${claimant.username}` : `${klaim.nama} (${ensureFallbackIdentity(claimant)})`,
      type: "klaim",
      text: claimantText,
      attachment,
      userId: claimant.id,
    });
    totalNotified++;
  }

  if (opts.notifSemuaUser !== false) {
    const claimantHandle = claimant?.username
      ? `@${claimant.username}`
      : klaim.username && !isFallbackHandle(klaim.username)
        ? `@${klaim.username}`
        : "";
    const recipientDisplay = `${escapeTelegramHtml(klaim.nama)}${claimantHandle ? ` (${escapeTelegramHtml(claimantHandle)})` : ""}`;
    const broadcastUserText = opts.isProofUpdate
      ? `📎 <b>Update Bukti Klaim Hadiah</b>\n👤 <b>Penerima:</b> ${recipientDisplay}\n🎁 <b>Hadiah:</b> ${escapeTelegramHtml(klaim.hadiah_nama)}${skenarioLine}${buktiSection}`
      : `🎉 <b>Info Klaim Hadiah</b>\n\nHadiah <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b> telah diklaim dan disetujui untuk <b>${recipientDisplay}</b>! 🏆${skenarioLine}` +
        `\n📅 Diproses oleh: @${escapeTelegramHtml(klaim.diproseOleh || "-")}${buktiSection}\n\n` +
        `<i>Terus kumpulkan poin untuk menukarkan hadiah menarik lainnya!</i>`;

    for (const u of db.users) {
      if (claimant && u.id === claimant.id) continue;
      if (!u.id || u.id < 1000000) continue;
      await dispatchTelegramMessage({
        chatId: u.id,
        targetLabel: u.username ? `@${u.username}` : `${getUserDisplayName(u)} (${ensureFallbackIdentity(u)})`,
        type: "klaim",
        text: broadcastUserText,
        attachment,
        userId: u.id,
        skipErrorLog: true,
      });
      totalNotified++;
    }
  }

  if (opts.kirimKeGrup && opts.grupId) {
    const grp = db.groups.find((g) => g.id === Number(opts.grupId));
    if (grp) {
      const groupText =
        `🎉 <b>PENGUMUMAN KLAIM HADIAH</b> 🎉\n\n` +
        `Hadiah <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b> resmi diklaim oleh <b>${escapeTelegramHtml(klaim.nama)}</b>!${skenarioLine}` +
        `${buktiSection}`;
      await dispatchTelegramMessage({
        chatId: grp.id,
        targetLabel: grp.title,
        type: "klaim",
        text: groupText,
        attachment,
      });
    }
  }

  return totalNotified;
}

export function buildAdminKlaimApprovalKeyboard(klaimId: string): TelegramOutboxButton[][] {
  return [
    [
      { text: "✅ Setujui (Teks)", callback_data: `ka:ok:${klaimId}` },
      { text: "📷 Setujui + Bukti", callback_data: `ka:bukti:${klaimId}` },
    ],
    [{ text: "❌ Tolak", callback_data: `ka:no:${klaimId}` }],
  ];
}

export async function notifyAdminsNewKlaim(
  db: ReturnType<typeof getDb>,
  klaim: KlaimItem,
  hadiahNama: string,
  hadiahPoin: number,
) {
  const superAdmins = db.admins.filter((a) => a.level === "superadmin");
  const skText = klaim.skenario ? formatSkenarioText(klaim.skenario) : "";
  const keyboard = buildAdminKlaimApprovalKeyboard(klaim.id);
  const text =
    `🎁 <b>Pengajuan Klaim Hadiah Baru</b>\n\n` +
    `👤 <b>Santri:</b> ${escapeTelegramHtml(klaim.nama)} (${escapeTelegramHtml(
      klaim.username && !isFallbackHandle(klaim.username) ? `@${klaim.username}` : klaim.backup_id || klaim.username,
    )})\n` +
    `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(hadiahNama)} (${hadiahPoin} poin)\n` +
    (skText ? `🎯 <b>Metode/Skenario:</b> ${escapeTelegramHtml(skText)}\n` : "") +
    `🆔 <b>ID:</b> <code>${escapeTelegramHtml(klaim.id)}</code>\n\n` +
    `Klik tombol di bawah untuk langsung memproses dari bot, atau buka Portal Web → Klaim &amp; Hadiah.`;

  const sentIds = new Set<number>();
  for (const adm of superAdmins) {
    const admUser = findBotUserByIdentifier(adm.username);
    if (!admUser || admUser.id < 1000000 || sentIds.has(admUser.id)) continue;
    sentIds.add(admUser.id);
    await dispatchTelegramMessage({
      chatId: admUser.id,
      targetLabel: `@${adm.username}`,
      type: "klaim",
      text,
      replyMarkup: { inline_keyboard: keyboard },
      userId: admUser.id,
      skipErrorLog: true,
    });
  }

  const adminChatId = Number((process.env.ADMIN_CHAT_ID || "").trim());
  if (Number.isFinite(adminChatId) && adminChatId >= 1000000 && !sentIds.has(adminChatId)) {
    await dispatchTelegramMessage({
      chatId: adminChatId,
      targetLabel: `Admin (${adminChatId})`,
      type: "klaim",
      text,
      replyMarkup: { inline_keyboard: keyboard },
      userId: adminChatId,
      skipErrorLog: true,
    });
  }
}

export async function approveKlaimById(
  klaimId: string,
  opts: {
    approvedBy: string;
    skenario?: unknown;
    buktiRaw?: unknown;
    buktiDirect?: KlaimBukti | null;
    notifSemuaUser?: boolean;
    kirimKeGrup?: boolean;
    grupId?: number | null;
  },
): Promise<
  | { ok: true; sisaPoin: number; notifiedUsersCount: number; klaim: KlaimItem }
  | { ok: false; status: number; message: string }
> {
  const db = getDb();
  const klaim = db.klaim.find((k) => k.id === klaimId);
  if (!klaim) return { ok: false, status: 404, message: "Klaim tidak ditemukan." };
  if (klaim.status !== "pending") return { ok: false, status: 400, message: "Klaim sudah diproses." };

  const poinEntry = db.poin.find(
    (p) =>
      p.username.toLowerCase() === klaim.username.toLowerCase() ||
      (klaim.backup_id && p.backup_id?.toLowerCase() === klaim.backup_id.toLowerCase()) ||
      (klaim.chat_id && p.chat_id === klaim.chat_id),
  );
  if (!poinEntry || poinEntry.total_poin < klaim.poin) {
    return { ok: false, status: 400, message: "Poin santri tidak mencukupi." };
  }

  const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
  if (hadiah) {
    const maxGlobal =
      hadiah.batas_tipe === "global"
        ? hadiah.batas
        : (hadiah.batas_global ?? Number.MAX_SAFE_INTEGER);
    if (Number.isFinite(maxGlobal)) {
      const approvedGlobalCount = db.klaim.filter(
        (k) => k.hadiah_id === hadiah.id && k.status === "disetujui",
      ).length;
      if (approvedGlobalCount >= maxGlobal) {
        return {
          ok: false,
          status: 400,
          message: `Kuota global hadiah "${hadiah.nama}" sudah terpenuhi (${approvedGlobalCount}/${maxGlobal}).`,
        };
      }
    }
  }

  if (opts.skenario !== undefined) {
    const skResult = sanitizeKlaimSkenarioInput(opts.skenario, hadiah, opts.approvedBy, false);
    if (!skResult.ok) {
      return { ok: false, status: 400, message: skResult.message };
    }
    if (skResult.value) {
      klaim.skenario = skResult.value;
    } else if (opts.skenario === null) {
      klaim.skenario = null;
    }
  }

  const sanitizedBukti =
    opts.buktiDirect !== undefined
      ? opts.buktiDirect
      : sanitizeKlaimBuktiInput(opts.buktiRaw, opts.approvedBy);

  poinEntry.total_poin -= klaim.poin;
  poinEntry.riwayat.push({
    id: `pt_${Date.now()}`,
    poin: -klaim.poin,
    alasan: `Klaim hadiah: ${klaim.hadiah_nama}${klaim.skenario ? ` (${formatSkenarioText(klaim.skenario)})` : ""}`,
    dari: opts.approvedBy,
    at: Date.now(),
  });
  klaim.status = "disetujui";
  klaim.diproseOleh = opts.approvedBy;
  klaim.diproseAt = Date.now();
  if (sanitizedBukti) {
    klaim.bukti = sanitizedBukti;
  }

  if (db.settings?.eligibleGiftNotifMap) {
    const hadiahMap = new Map(db.hadiah.map((h) => [h.id, h]));
    const keysToCheck = [
      poinEntry.no_induk ? `ni_${poinEntry.no_induk.trim().toLowerCase()}` : null,
      poinEntry.chat_id ? `uid_${poinEntry.chat_id}` : null,
      poinEntry.username ? `un_${poinEntry.username.replace(/^@/, "").trim().toLowerCase()}` : null,
    ].filter((x): x is string => Boolean(x));

    for (const key of keysToCheck) {
      const existingList = db.settings.eligibleGiftNotifMap[key];
      if (!Array.isArray(existingList)) continue;
      const filtered = existingList.filter((hid) => {
        if (hid === klaim.hadiah_id) return false;
        const hObj = hadiahMap.get(hid);
        return Boolean(hObj && hObj.aktif && poinEntry.total_poin >= hObj.poin);
      });
      if (filtered.length === 0) delete db.settings.eligibleGiftNotifMap[key];
      else db.settings.eligibleGiftNotifMap[key] = filtered;
    }
  }

  const notifSemuaUser = opts.notifSemuaUser !== false;
  const kirimKeGrup = Boolean(opts.kirimKeGrup);
  const grupId = opts.grupId ? Number(opts.grupId) : null;

  const notifiedUsersCount = await notifyUsersApprovedKlaim(db, klaim, {
    sisaPoinClaimant: poinEntry.total_poin,
    notifSemuaUser,
    kirimKeGrup,
    grupId,
  });
  klaim.notifiedUsersCount = notifiedUsersCount;
  saveDb();

  writeLog(
    "KLAIM_SETUJU",
    `@${opts.approvedBy} menyetujui ${klaim.hadiah_nama} untuk ${klaim.nama} (${notifiedUsersCount} notif user${sanitizedBukti ? ", dengan bukti" : ""})`,
  );
  return { ok: true, sisaPoin: poinEntry.total_poin, notifiedUsersCount, klaim };
}

export async function rejectKlaimById(
  klaimId: string,
  opts: { rejectedBy: string; alasan?: string },
): Promise<{ ok: true; klaim: KlaimItem } | { ok: false; status: number; message: string }> {
  const db = getDb();
  const klaim = db.klaim.find((k) => k.id === klaimId);
  if (!klaim) return { ok: false, status: 404, message: "Klaim tidak ditemukan." };
  if (klaim.status !== "pending") return { ok: false, status: 400, message: "Klaim sudah diproses." };

  klaim.status = "ditolak";
  klaim.diproseOleh = opts.rejectedBy;
  klaim.diproseAt = Date.now();
  const cleanAlasan = String(opts.alasan || "Ditolak oleh admin").trim() || "Ditolak oleh admin";
  klaim.catatan = cleanAlasan;
  saveDb();

  const user = findBotUserByIdentifier(klaim.chat_id || klaim.backup_id || klaim.username);
  if (user) {
    await dispatchTelegramMessage({
      chatId: user.id,
      targetLabel: user.username ? `@${user.username}` : `${klaim.nama} (${ensureFallbackIdentity(user)})`,
      type: "klaim",
      text: `❌ <b>Klaim Hadiah Ditolak</b>\n🎁 ${escapeTelegramHtml(klaim.hadiah_nama)}\n📝 Alasan: ${escapeTelegramHtml(cleanAlasan)}\nPoin Anda tidak dikurangi.`,
      userId: user.id,
    });
  }

  writeLog("KLAIM_TOLAK", `@${opts.rejectedBy} menolak ${klaim.hadiah_nama} untuk ${klaim.nama} (${cleanAlasan})`);
  return { ok: true, klaim };
}

export function resolveTelegramSuperAdmin(
  fromId: number,
  fromUsername?: string | null,
): { authorized: boolean; adminUsername: string } {
  const db = getDb();
  const cleanUname = String(fromUsername || "").replace(/^@/, "").trim().toLowerCase();

  if (cleanUname) {
    const adm = db.admins.find((a) => a.level === "superadmin" && a.username.toLowerCase() === cleanUname);
    if (adm) return { authorized: true, adminUsername: adm.username };
  }

  const matchedUser = db.users.find((u) => u.id === fromId);
  if (matchedUser?.username) {
    const adm = db.admins.find(
      (a) => a.level === "superadmin" && a.username.toLowerCase() === matchedUser.username!.toLowerCase(),
    );
    if (adm) return { authorized: true, adminUsername: adm.username };
  }

  const envAdminChatId = Number((process.env.ADMIN_CHAT_ID || "").trim());
  if (Number.isFinite(envAdminChatId) && envAdminChatId !== 0 && envAdminChatId === fromId) {
    return {
      authorized: true,
      adminUsername: cleanUname || matchedUser?.username || `admin_${fromId}`,
    };
  }

  const envAdmins = (process.env.ADMIN_USERNAMES || "")
    .split(",")
    .map((s) => s.replace(/^@/, "").trim().toLowerCase())
    .filter(Boolean);
  if (cleanUname && envAdmins.includes(cleanUname)) {
    return { authorized: true, adminUsername: cleanUname };
  }

  return { authorized: false, adminUsername: cleanUname || `user_${fromId}` };
}

export async function handleTelegramAdminKlaimCallback(
  data: string,
  fromId: number,
  fromUsername?: string | null,
): Promise<{ handled: boolean; answerText?: string }> {
  if (!data.startsWith("ka:")) return { handled: false };

  const auth = resolveTelegramSuperAdmin(fromId, fromUsername);
  if (!auth.authorized) {
    return { handled: true, answerText: "Akses ditolak: khusus Super Admin." };
  }

  const parts = data.split(":");
  const action = parts[1];
  const klaimId = parts.slice(2).join(":");
  if (!klaimId) return { handled: true, answerText: "ID klaim tidak valid." };

  if (action === "ok") {
    const result = await approveKlaimById(klaimId, {
      approvedBy: auth.adminUsername,
      notifSemuaUser: true,
    });
    if (!result.ok) {
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: `@${auth.adminUsername}`,
        type: "klaim",
        text: `⚠️ Gagal menyetujui klaim: ${escapeTelegramHtml(result.message)}`,
        userId: fromId,
        skipErrorLog: true,
      });
      return { handled: true, answerText: result.message.slice(0, 120) };
    }

    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text:
        `✅ <b>Klaim Disetujui (Teks Saja)</b>\n` +
        `👤 ${escapeTelegramHtml(result.klaim.nama)} · 🎁 ${escapeTelegramHtml(result.klaim.hadiah_nama)}\n` +
        `📢 Notifikasi dikirim ke <b>${result.notifiedUsersCount}</b> pengguna (sisa poin penerima: ${result.sisaPoin}).`,
      userId: fromId,
      skipErrorLog: true,
    });
    return {
      handled: true,
      answerText: `Disetujui! Notif dikirim ke ${result.notifiedUsersCount} santri.`,
    };
  }

  if (action === "bukti") {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === klaimId);
    if (!klaim) return { handled: true, answerText: "Klaim tidak ditemukan." };
    if (klaim.status !== "pending") return { handled: true, answerText: "Klaim sudah diproses." };

    pendingAdminProofs.set(fromId, {
      klaimId,
      adminUsername: auth.adminUsername,
      at: Date.now(),
    });
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text:
        `📷 <b>Kirim Bukti Klaim untuk Persetujuan</b>\n` +
        `👤 <b>Santri:</b> ${escapeTelegramHtml(klaim.nama)}\n` +
        `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(klaim.hadiah_nama)}\n\n` +
        `Silakan kirim <b>foto / video / file</b> bukti penyerahan (boleh disertai caption) atau kirim <b>catatan teks</b> saja.\n` +
        `Ketik <code>/batal</code> untuk membatalkan.`,
      userId: fromId,
      skipErrorLog: true,
    });
    return { handled: true, answerText: "Silakan kirim foto/catatan bukti di chat." };
  }

  if (action === "no") {
    const result = await rejectKlaimById(klaimId, { rejectedBy: auth.adminUsername });
    if (!result.ok) {
      return { handled: true, answerText: result.message.slice(0, 120) };
    }
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: `❌ Klaim <b>${escapeTelegramHtml(result.klaim.hadiah_nama)}</b> (${escapeTelegramHtml(result.klaim.nama)}) ditolak.`,
      userId: fromId,
      skipErrorLog: true,
    });
    return { handled: true, answerText: "Klaim ditolak." };
  }

  return { handled: false };
}

export interface TelegramIncomingMessageLike {
  text?: string;
  caption?: string;
  photo?: Array<{ file_id: string }>;
  video?: { file_id: string; file_name?: string };
  document?: { file_id: string; file_name?: string };
}

export async function handleTelegramAdminProofReply(
  fromId: number,
  fromUsername: string | undefined,
  message: TelegramIncomingMessageLike,
): Promise<boolean> {
  const pending = pendingAdminProofs.get(fromId);
  if (!pending) return false;
  if (Date.now() - pending.at > 30 * 60 * 1000) {
    pendingAdminProofs.delete(fromId);
    return false;
  }

  const auth = resolveTelegramSuperAdmin(fromId, fromUsername);
  if (!auth.authorized) {
    pendingAdminProofs.delete(fromId);
    return false;
  }

  const textBody = (message.text || "").trim();
  if (textBody.toLowerCase() === "/batal" || textBody.toLowerCase() === "batal") {
    pendingAdminProofs.delete(fromId);
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: "❎ Pengiriman bukti & persetujuan klaim dibatalkan.",
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }
  if (textBody.startsWith("/")) {
    return false;
  }

  const mediaList: KlaimBuktiMedia[] = [];
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    const largest = message.photo[message.photo.length - 1];
    const saved = await downloadTelegramFileToBukti(largest.file_id, `bukti_tg_${Date.now()}.jpg`, ".jpg");
    if (saved) mediaList.push(saved);
  } else if (message.video?.file_id) {
    const saved = await downloadTelegramFileToBukti(
      message.video.file_id,
      message.video.file_name || `bukti_tg_${Date.now()}.mp4`,
      ".mp4",
    );
    if (saved) mediaList.push(saved);
  } else if (message.document?.file_id) {
    const saved = await downloadTelegramFileToBukti(
      message.document.file_id,
      message.document.file_name || `bukti_tg_${Date.now()}.pdf`,
      ".pdf",
    );
    if (saved) mediaList.push(saved);
  }

  const captionOrText = (message.caption || message.text || "").trim().slice(0, 2000);
  if (!captionOrText && mediaList.length === 0) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: "⚠️ Format tidak terbaca. Kirim foto/video/file atau pesan teks catatan bukti (atau ketik <code>/batal</code>).",
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  pendingAdminProofs.delete(fromId);

  const buktiDirect: KlaimBukti = {
    teks: captionOrText || null,
    media: mediaList,
    updatedAt: Date.now(),
    updatedBy: auth.adminUsername,
  };

  const result = await approveKlaimById(pending.klaimId, {
    approvedBy: auth.adminUsername,
    buktiDirect,
    notifSemuaUser: true,
  });

  if (!result.ok) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: `⚠️ Gagal menyetujui klaim: ${escapeTelegramHtml(result.message)}`,
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  await dispatchTelegramMessage({
    chatId: fromId,
    targetLabel: `@${auth.adminUsername}`,
    type: "klaim",
    text:
      `✅ <b>Klaim Disetujui Dengan Bukti!</b>\n` +
      `👤 ${escapeTelegramHtml(result.klaim.nama)} · 🎁 ${escapeTelegramHtml(result.klaim.hadiah_nama)}\n` +
      `📎 ${mediaList.length ? `${mediaList.length} lampiran media` : "Bukti teks"}\n` +
      `📢 Notifikasi telah dikirim ke <b>${result.notifiedUsersCount}</b> pengguna.`,
    userId: fromId,
    skipErrorLog: true,
  });
  return true;
}

export async function handleTelegramAdminKlaimCommand(
  fromId: number,
  fromUsername: string | undefined,
  rawText: string,
): Promise<boolean> {
  const text = rawText.trim();
  const cmd = text.split(/\s+/)[0]?.toLowerCase().split("@")[0] || "";
  if (!["/klaim", "/klaim_pending", "/setuju_klaim", "/klaim_setuju", "/tolak_klaim"].includes(cmd)) {
    return false;
  }

  const auth = resolveTelegramSuperAdmin(fromId, fromUsername);
  if (!auth.authorized) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: "⛔ Perintah ini khusus Super Admin.",
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  const db = getDb();
  if (cmd === "/klaim" || cmd === "/klaim_pending") {
    const pendings = db.klaim.filter((k) => k.status === "pending").slice(0, 10);
    if (pendings.length === 0) {
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: `@${auth.adminUsername}`,
        type: "klaim",
        text: "✅ Tidak ada pengajuan klaim hadiah yang menunggu persetujuan saat ini.",
        userId: fromId,
        skipErrorLog: true,
      });
      return true;
    }

    for (const k of pendings) {
      const skLine = k.skenario ? `\n🎯 Metode: ${escapeTelegramHtml(formatSkenarioText(k.skenario))}` : "";
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: `@${auth.adminUsername}`,
        type: "klaim",
        text:
          `🎁 <b>Klaim Pending</b>\n` +
          `👤 <b>Santri:</b> ${escapeTelegramHtml(k.nama)} (${escapeTelegramHtml(
            k.username && !isFallbackHandle(k.username) ? `@${k.username}` : k.backup_id || k.username,
          )})\n` +
          `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(k.hadiah_nama)} (${k.poin} poin)${skLine}\n` +
          `🆔 <code>${escapeTelegramHtml(k.id)}</code>`,
        replyMarkup: { inline_keyboard: buildAdminKlaimApprovalKeyboard(k.id) },
        userId: fromId,
        skipErrorLog: true,
      });
    }
    return true;
  }

  const rest = text.slice(cmd.length).trim();
  const [targetId, ...reasonParts] = rest.split(/\s+/);
  if (!targetId) {
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: `ℹ️ Gunakan: <code>${cmd} &lt;ID_KLAIM&gt;</code> atau ketik <code>/klaim_pending</code> untuk memilih lewat tombol.`,
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  if (cmd === "/setuju_klaim" || cmd === "/klaim_setuju") {
    const result = await approveKlaimById(targetId, {
      approvedBy: auth.adminUsername,
      notifSemuaUser: true,
    });
    if (!result.ok) {
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: `@${auth.adminUsername}`,
        type: "klaim",
        text: `⚠️ Gagal: ${escapeTelegramHtml(result.message)}`,
        userId: fromId,
        skipErrorLog: true,
      });
      return true;
    }
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text:
        `✅ Klaim <b>${escapeTelegramHtml(result.klaim.hadiah_nama)}</b> (${escapeTelegramHtml(result.klaim.nama)}) disetujui.\n` +
        `📢 Notifikasi dikirim ke <b>${result.notifiedUsersCount}</b> pengguna.`,
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  if (cmd === "/tolak_klaim") {
    const result = await rejectKlaimById(targetId, {
      rejectedBy: auth.adminUsername,
      alasan: reasonParts.join(" "),
    });
    if (!result.ok) {
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: `@${auth.adminUsername}`,
        type: "klaim",
        text: `⚠️ Gagal: ${escapeTelegramHtml(result.message)}`,
        userId: fromId,
        skipErrorLog: true,
      });
      return true;
    }
    await dispatchTelegramMessage({
      chatId: fromId,
      targetLabel: `@${auth.adminUsername}`,
      type: "klaim",
      text: `❌ Klaim <b>${escapeTelegramHtml(result.klaim.hadiah_nama)}</b> (${escapeTelegramHtml(result.klaim.nama)}) ditolak.`,
      userId: fromId,
      skipErrorLog: true,
    });
    return true;
  }

  return false;
}
