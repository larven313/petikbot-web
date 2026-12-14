import crypto from "crypto";
import type { Request, Response, NextFunction } from "express";
import { recordError } from "./errorLogger";
import { getDb, saveDb, writeLog } from "./store";
import { dispatchTelegramMessage, isLiveTelegramConfigured } from "./telegram";
import type { BotUser, SessionRole } from "./types";

export const COOKIE_NAME = "petik_admin_session";
export const PREVIEW_COOKIE_NAME = "petik_role_preview";
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

interface OtpEntry {
  code: string;
  exp: number;
  attempts: number;
  lastSent: number;
  role: SessionRole;
  displayName: string;
  userId?: number;
  noInduk?: string | null;
  backupId?: string | null;
}

export interface SessionUser {
  username: string;
  displayName: string;
  level: SessionRole;
  levelLabel: string;
  isSuperAdmin: boolean;
  isDosen: boolean;
  isSantri: boolean;
  userId?: number;
  noInduk?: string | null;
  backupId?: string | null;
  isPreviewMode?: boolean;
  realAdminUsername?: string;
  previewTargetKey?: string;
  previewTargetLabel?: string;
  canPreviewRoles?: boolean;
  isTesterSandbox?: boolean;
}

export interface PreviewRoleOption {
  key: string;
  label: string;
  role: "santri" | "dosen";
}

const otpStore = new Map<string, OtpEntry>();
const ephemeralFallbackSecret = crypto.randomBytes(32).toString("hex");

function getSecret(): string {
  return (
    process.env.WEB_SECRET ||
    (process.env.BOT_TOKEN
      ? crypto.createHash("sha256").update(process.env.BOT_TOKEN).digest("hex")
      : ephemeralFallbackSecret)
  );
}

function signToken(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken<T extends { exp?: number } = {
  username: string;
  level: SessionRole;
  userId?: number;
  noInduk?: string | null;
  exp: number;
}>(token: string | undefined): T | null {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", getSecret()).update(data).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf-8"));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function getTesterChatIds(): Set<number> {
  const raw = process.env.TESTER_CHAT_IDS || "";
  const ids = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n !== 0);
  return new Set(ids);
}

export function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie || "";
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    out[k] = v;
  }
  return out;
}

export function labelLevel(level: SessionRole): string {
  if (level === "superadmin") return "Super Admin";
  if (level === "dosen") return "Dosen";
  return "Santri / User";
}

export function findAdmin(username: string) {
  const clean = username.replace(/^@/, "").trim().toLowerCase();
  return getDb().admins.find((a) => a.username.toLowerCase() === clean);
}

function findSantriUser(identifier: string): BotUser | undefined {
  const clean = identifier.replace(/^@/, "").trim();
  const lower = clean.toLowerCase();
  if (!lower) return undefined;
  const db = getDb();
  return db.users.find(
    (u) =>
      (u.username || "").toLowerCase() === lower ||
      (u.backup_id || "").toLowerCase() === lower ||
      (u.no_induk || "").toLowerCase() === lower ||
      String(u.id) === lower,
  );
}

function resolveLoginIdentity(rawIdentifier: string): {
  role: SessionRole;
  canonicalUsername: string;
  displayName: string;
  user: BotUser;
} | null {
  const clean = String(rawIdentifier || "").replace(/^@/, "").trim();
  if (!clean) return null;

  const admin = findAdmin(clean);
  if (admin) {
    const db = getDb();
    const user = db.users.find((u) => (u.username || "").toLowerCase() === admin.username.toLowerCase());
    if (!user) return null;
    const displayName = [user.first_name, user.last_name].filter(Boolean).join(" ") || admin.username;
    return {
      role: admin.level,
      canonicalUsername: admin.username,
      displayName,
      user,
    };
  }

  const santriUser = findSantriUser(clean);
  if (santriUser) {
    const canonicalUsername = santriUser.username || santriUser.backup_id || `ptk_${santriUser.id}`;
    const displayName = [santriUser.first_name, santriUser.last_name].filter(Boolean).join(" ") || canonicalUsername;
    return {
      role: "santri",
      canonicalUsername,
      displayName,
      user: santriUser,
    };
  }

  return null;
}

function mapOtpDeliveryErrorMessage(rawError: string | undefined, isSyntheticPlaceholder: boolean): string {
  const err = String(rawError || "").trim();
  if (isSyntheticPlaceholder || /chat not found|peer_id_invalid/i.test(err)) {
    return "Kode OTP belum dapat dikirim karena akun Telegram Anda belum terhubung dengan bot. Silakan buka bot Telegram PeTIK, tekan Start (/start), lalu coba masuk lagi.";
  }
  if (/blocked by the user|user is deactivated/i.test(err)) {
    return "Kode OTP tidak dapat dikirim karena bot Telegram sedang diblokir di akun Anda. Buka blokir bot PeTIK di Telegram terlebih dahulu, lalu coba lagi.";
  }
  if (/too many requests|429/i.test(err)) {
    return "Layanan pengiriman kode OTP sedang sibuk. Silakan tunggu beberapa detik lalu coba lagi.";
  }
  return "Maaf, pengiriman kode OTP ke Telegram sedang mengalami gangguan. Silakan coba beberapa saat lagi atau hubungi admin.";
}

export async function requestOtp(rawUsername: string) {
  const uname = String(rawUsername || "").replace(/^@/, "").trim();
  if (!uname) {
    return { ok: false, status: 400, message: "Masukkan username Telegram atau NIM Anda terlebih dahulu." };
  }

  const identity = resolveLoginIdentity(uname);
  if (!identity) {
    return {
      ok: false,
      status: 404,
      message: `Akun "${uname}" belum terdaftar. Pastikan username Telegram atau NIM sudah benar, atau buka bot Telegram PeTIK lalu kirim /start terlebih dahulu.`,
    };
  }

  const { role, canonicalUsername, displayName, user } = identity;
  const key = canonicalUsername.toLowerCase();
  const prev = otpStore.get(key);
  if (prev && Date.now() - prev.lastSent < 10 * 1000) {
    const sisa = Math.ceil((10 * 1000 - (Date.now() - prev.lastSent)) / 1000);
    return { ok: false, status: 429, message: `Anda baru saja meminta kode OTP. Tunggu ${sisa} detik lalu coba lagi.` };
  }

  const code = String(crypto.randomInt(100000, 999999));
  otpStore.set(key, {
    code,
    exp: Date.now() + OTP_TTL_MS,
    attempts: 0,
    lastSent: Date.now(),
    role,
    displayName,
    userId: user.id,
    noInduk: user.no_induk || null,
    backupId: user.backup_id || null,
  });

  const envChatId = Number(process.env.ADMIN_CHAT_ID || 0);
  if (role !== "santri" && user.id < 1000000 && envChatId > 0) {
    user.id = envChatId;
    saveDb();
  }

  const dispatch = await dispatchTelegramMessage({
    chatId: user.id,
    targetLabel: user.username ? `@${user.username}` : `${displayName} (${canonicalUsername})`,
    type: "otp",
    text:
      `🔐 <b>Kode Login Web PeTIK (${labelLevel(role)})</b>\n\n` +
      `Kode OTP kamu: <code>${code}</code>\n` +
      `Berlaku selama <b>5 menit</b>.\n\n` +
      `⚠️ Jangan bagikan kode ini kepada siapapun.`,
    userId: user.id,
    skipErrorLog: true,
  });

  const liveBot = isLiveTelegramConfigured();
  const isSyntheticPlaceholder = user.id < 1000000;
  const allowDevPlaceholderFallback =
    liveBot && !dispatch.viaBotApi && isSyntheticPlaceholder && process.env.NODE_ENV !== "production";

  if (liveBot && !dispatch.viaBotApi && !allowDevPlaceholderFallback) {
    recordError({
      source: "telegram",
      severity: "error",
      code: "OTP_DELIVERY_FAILED",
      route: "/api/auth/request-otp",
      method: "POST",
      message: `Gagal kirim OTP ke ${canonicalUsername} (chat_id: ${user.id}): ${dispatch.error || "Unknown Telegram API error"}`,
      context: {
        inputIdentifier: uname,
        canonicalUsername,
        role,
        chatId: user.id,
        isSyntheticPlaceholder,
        telegramError: dispatch.error || "Unknown error",
      },
    });

    return {
      ok: false,
      status: isSyntheticPlaceholder ? 400 : 500,
      message: mapOtpDeliveryErrorMessage(dispatch.error, isSyntheticPlaceholder),
    };
  }

  return {
    ok: true,
    username: canonicalUsername,
    role,
    roleLabel: labelLevel(role),
    liveTelegramSent: dispatch.viaBotApi,
    previewOtp: !liveBot || allowDevPlaceholderFallback ? code : undefined,
    message: dispatch.viaBotApi
      ? `Kode OTP 6 digit telah dikirim ke pesan Telegram ${user.username ? `@${user.username}` : displayName}. Silakan periksa Telegram Anda.`
      : allowDevPlaceholderFallback
        ? `Akun Telegram Anda belum terhubung langsung ke bot. Gunakan kode OTP pratinjau di bawah untuk masuk.`
        : `Mode pratinjau lokal aktif. Gunakan kode OTP di bawah untuk masuk sebagai ${canonicalUsername}.`,
  };
}

export function verifyOtp(rawUsername: string, rawCode: string) {
  const uname = String(rawUsername || "").replace(/^@/, "").trim();
  const code = String(rawCode || "").trim();
  if (!uname) return { ok: false, status: 400, message: "Masukkan username Telegram atau NIM Anda." };
  if (!code) return { ok: false, status: 400, message: "Masukkan kode OTP 6 digit terlebih dahulu." };

  const identity = resolveLoginIdentity(uname);
  if (!identity) {
    return { ok: false, status: 403, message: "Akun tidak ditemukan. Periksa kembali username Telegram atau NIM Anda." };
  }

  const key = identity.canonicalUsername.toLowerCase();
  const entry = otpStore.get(key);
  if (!entry) {
    return {
      ok: false,
      status: 400,
      message: "Kode OTP belum dibuat atau sudah tidak berlaku. Silakan minta kode OTP terlebih dahulu.",
    };
  }
  if (Date.now() > entry.exp) {
    otpStore.delete(key);
    return { ok: false, status: 400, message: "Kode OTP sudah kedaluwarsa (lebih dari 5 menit). Silakan minta kode OTP baru." };
  }

  entry.attempts += 1;
  if (entry.attempts > MAX_ATTEMPTS) {
    otpStore.delete(key);
    return { ok: false, status: 429, message: "Terlalu banyak percobaan salah. Silakan minta kode OTP baru." };
  }

  if (entry.code !== code) {
    return {
      ok: false,
      status: 401,
      message: `Kode OTP yang Anda masukkan salah. Sisa percobaan: ${MAX_ATTEMPTS - entry.attempts} kali.`,
    };
  }

  otpStore.delete(key);
  const token = signToken({
    username: identity.canonicalUsername,
    level: identity.role,
    userId: identity.user.id,
    noInduk: identity.user.no_induk || null,
    exp: Date.now() + SESSION_TTL_MS,
  });

  writeLog("WEB_LOGIN", `${identity.canonicalUsername} (${identity.role}) masuk ke panel web`);

  const sessionUser: SessionUser = {
    username: identity.canonicalUsername,
    displayName: identity.displayName,
    level: identity.role,
    levelLabel: labelLevel(identity.role),
    isSuperAdmin: identity.role === "superadmin",
    isDosen: identity.role === "dosen",
    isSantri: identity.role === "santri",
    userId: identity.user.id,
    noInduk: identity.user.no_induk || null,
    backupId: identity.user.backup_id || null,
  };

  return {
    ok: true,
    token,
    user: sessionUser,
  };
}

function buildSantriPreviewUser(realAdminUsername: string, targetKey: string): SessionUser {
  const cleanKey = targetKey.trim();
  if (!cleanKey || cleanKey === "sandbox") {
    return {
      username: "uji_santri",
      displayName: "Santri Uji Coba",
      level: "santri",
      levelLabel: labelLevel("santri"),
      isSuperAdmin: false,
      isDosen: false,
      isSantri: true,
      noInduk: "SANDBOX-001",
      backupId: "uji_santri",
      isPreviewMode: true,
      isTesterSandbox: true,
      realAdminUsername,
      previewTargetKey: "sandbox",
      previewTargetLabel: "Santri Uji Coba (Virtual)",
      canPreviewRoles: true,
    };
  }

  const db = getDb();
  const lower = cleanKey.replace(/^@/, "").toLowerCase();
  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const [kelasKey, arr] of Object.entries(ko)) {
        if (!Array.isArray(arr)) continue;
        const found = arr.find(
          (s) =>
            (s.no_induk || "").toLowerCase() === lower ||
            (s.username || "").toLowerCase() === lower ||
            (s.backup_id || "").toLowerCase() === lower,
        );
        if (found) {
          const handle = found.username || found.backup_id || `ptk_${found.chat_id || found.no_induk}`;
          return {
            username: handle,
            displayName: found.nama,
            level: "santri",
            levelLabel: labelLevel("santri"),
            isSuperAdmin: false,
            isDosen: false,
            isSantri: true,
            userId: found.chat_id || undefined,
            noInduk: found.no_induk || null,
            backupId: found.backup_id || null,
            isPreviewMode: true,
            realAdminUsername,
            previewTargetKey: found.no_induk || handle,
            previewTargetLabel: `${found.nama} (${kelasKey.toUpperCase()})`,
            canPreviewRoles: true,
          };
        }
      }
    }
  }

  const botUser = findSantriUser(cleanKey);
  if (botUser) {
    const handle = botUser.username || botUser.backup_id || `ptk_${botUser.id}`;
    const displayName = [botUser.first_name, botUser.last_name].filter(Boolean).join(" ") || handle;
    return {
      username: handle,
      displayName,
      level: "santri",
      levelLabel: labelLevel("santri"),
      isSuperAdmin: false,
      isDosen: false,
      isSantri: true,
      userId: botUser.id,
      noInduk: botUser.no_induk || null,
      backupId: botUser.backup_id || null,
      isPreviewMode: true,
      realAdminUsername,
      previewTargetKey: cleanKey,
      previewTargetLabel: displayName,
      canPreviewRoles: true,
    };
  }

  return buildSantriPreviewUser(realAdminUsername, "sandbox");
}

function buildDosenPreviewUser(realAdminUsername: string, targetKey: string): SessionUser {
  const db = getDb();
  const requestedUsername = targetKey.startsWith("admin:") ? targetKey.slice("admin:".length).trim() : "";
  if (requestedUsername) {
    const dosenAdmin = findAdmin(requestedUsername);
    if (dosenAdmin && dosenAdmin.level === "dosen") {
      const botUser = db.users.find((u) => (u.username || "").toLowerCase() === dosenAdmin.username.toLowerCase());
      const displayName = botUser
        ? [botUser.first_name, botUser.last_name].filter(Boolean).join(" ") || dosenAdmin.username
        : dosenAdmin.username;
      return {
        username: dosenAdmin.username,
        displayName,
        level: "dosen",
        levelLabel: labelLevel("dosen"),
        isSuperAdmin: false,
        isDosen: true,
        isSantri: false,
        userId: botUser?.id,
        noInduk: botUser?.no_induk || null,
        backupId: botUser?.backup_id || null,
        isPreviewMode: true,
        realAdminUsername,
        previewTargetKey: `admin:${dosenAdmin.username}`,
        previewTargetLabel: `Dosen @${dosenAdmin.username}`,
        canPreviewRoles: true,
      };
    }
  }

  return {
    username: realAdminUsername,
    displayName: "Dosen (Pratinjau)",
    level: "dosen",
    levelLabel: labelLevel("dosen"),
    isSuperAdmin: false,
    isDosen: true,
    isSantri: false,
    isPreviewMode: true,
    realAdminUsername,
    previewTargetKey: "dosen_sandbox",
    previewTargetLabel: "Dosen (Pratinjau Umum)",
    canPreviewRoles: true,
  };
}

export function getRealSuperAdminFromReq(req: Request): { username: string; displayName: string } | null {
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies[COOKIE_NAME]);
  if (!payload) return null;
  const admin = findAdmin(payload.username);
  if (!admin || admin.level !== "superadmin") return null;
  const user = getDb().users.find((u) => (u.username || "").toLowerCase() === admin.username.toLowerCase());
  const displayName = user ? [user.first_name, user.last_name].filter(Boolean).join(" ") : admin.username;
  return { username: admin.username, displayName: displayName || admin.username };
}

export function createPreviewToken(
  realAdminUsername: string,
  mode: "santri" | "dosen",
  targetKey?: string,
): string {
  return signToken({
    kind: "role_preview",
    actor: realAdminUsername,
    mode,
    targetKey: String(targetKey || "").trim(),
    exp: Date.now() + SESSION_TTL_MS,
  });
}

export function getPreviewRoleOptions(): PreviewRoleOption[] {
  const db = getDb();
  const options: PreviewRoleOption[] = [
    { key: "sandbox", label: "Santri Uji Coba (Virtual Sandbox)", role: "santri" },
    { key: "dosen_sandbox", label: "Dosen (Pratinjau Umum)", role: "dosen" },
  ];

  for (const adm of db.admins) {
    if (adm.level === "dosen") {
      options.push({
        key: `admin:${adm.username}`,
        label: `Dosen @${adm.username}`,
        role: "dosen",
      });
    }
  }

  const seenSantri = new Set<string>();
  const santriList: PreviewRoleOption[] = [];
  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const [kelasKey, arr] of Object.entries(ko)) {
        if (!Array.isArray(arr)) continue;
        for (const s of arr) {
          const key = s.no_induk || s.username || s.backup_id;
          if (!key || seenSantri.has(key.toLowerCase())) continue;
          seenSantri.add(key.toLowerCase());
          santriList.push({
            key,
            label: `${s.nama} (${kelasKey.toUpperCase()})`,
            role: "santri",
          });
        }
      }
    }
  }
  santriList.sort((a, b) => a.label.localeCompare(b.label, "id"));
  return [...options, ...santriList.slice(0, 45)];
}

export function getSessionUser(req: Request): SessionUser | null {
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies[COOKIE_NAME]);
  if (!payload) return null;

  const admin = findAdmin(payload.username);
  if (admin) {
    if (admin.level === "superadmin" && cookies[PREVIEW_COOKIE_NAME]) {
      const preview = verifyToken<{
        kind?: string;
        actor?: string;
        mode?: "santri" | "dosen";
        targetKey?: string;
        exp: number;
      }>(cookies[PREVIEW_COOKIE_NAME]);
      if (
        preview &&
        preview.kind === "role_preview" &&
        preview.actor &&
        preview.actor.toLowerCase() === admin.username.toLowerCase()
      ) {
        if (preview.mode === "santri") {
          return buildSantriPreviewUser(admin.username, preview.targetKey || "sandbox");
        }
        if (preview.mode === "dosen") {
          return buildDosenPreviewUser(admin.username, preview.targetKey || "dosen_sandbox");
        }
      }
    }

    const user = getDb().users.find((u) => (u.username || "").toLowerCase() === admin.username.toLowerCase());
    const displayName = user ? [user.first_name, user.last_name].filter(Boolean).join(" ") : admin.username;
    return {
      username: admin.username,
      displayName: displayName || admin.username,
      level: admin.level,
      levelLabel: labelLevel(admin.level),
      isSuperAdmin: admin.level === "superadmin",
      isDosen: admin.level === "dosen",
      isSantri: false,
      userId: user?.id,
      noInduk: user?.no_induk || null,
      backupId: user?.backup_id || null,
      canPreviewRoles: admin.level === "superadmin",
    };
  }

  const santriUser = findSantriUser(payload.username);
  if (!santriUser) return null;
  const canonicalUsername = santriUser.username || santriUser.backup_id || `ptk_${santriUser.id}`;
  const displayName = [santriUser.first_name, santriUser.last_name].filter(Boolean).join(" ") || canonicalUsername;
  const isTesterSandbox = getTesterChatIds().has(santriUser.id);
  return {
    username: canonicalUsername,
    displayName,
    level: "santri",
    levelLabel: labelLevel("santri"),
    isSuperAdmin: false,
    isDosen: false,
    isSantri: true,
    userId: santriUser.id,
    noInduk: santriUser.no_induk || null,
    backupId: santriUser.backup_id || null,
    isTesterSandbox,
  };
}

export interface AuthedRequest extends Request {
  adminUser?: SessionUser;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ ok: false, message: "Sesi login Anda telah berakhir. Silakan masuk kembali." });
  }
  req.adminUser = user;
  next();
}

export function requireStaff(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.adminUser || req.adminUser.isSantri) {
    return res.status(403).json({ ok: false, message: "Maaf, fitur ini hanya dapat diakses oleh Admin atau Dosen." });
  }
  next();
}

export function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.adminUser?.isSuperAdmin) {
    return res.status(403).json({ ok: false, message: "Maaf, fitur ini hanya dapat diakses oleh Super Admin." });
  }
  next();
}
