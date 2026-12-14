import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import {
  COOKIE_NAME,
  PREVIEW_COOKIE_NAME,
  SESSION_TTL_MS,
  createPreviewToken,
  getPreviewRoleOptions,
  getRealSuperAdminFromReq,
  requestOtp,
  verifyOtp,
  getSessionUser,
  requireAuth,
} from "./server/auth";
import { createApiRouter } from "./server/routes";
import { getDb, saveDb, writeLog } from "./server/store";
import { answerTelegramCallbackQuery, dispatchTelegramMessage } from "./server/telegram";
import {
  assignUsernameAndSync,
  dismissUsernameReminder,
  registerOrSyncTelegramUser,
  runDailyUsernameReminders,
} from "./server/usernameReminder";
import { recordError, registerAdminChatIdResolver } from "./server/errorLogger";
import { runScheduledSheetSyncs } from "./server/sheetSyncRunner";
import { handleTelegramKlaimCallback, handleTelegramKlaimTextReply } from "./server/klaimSkenario";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || process.env.WEB_PORT) || 3000;

registerAdminChatIdResolver(() => {
  const db = getDb();
  const superAdminUsernames = new Set(
    db.admins.filter((a) => a.level === "superadmin").map((a) => a.username.toLowerCase()),
  );
  return db.users
    .filter((u) => u.username && superAdminUsernames.has(u.username.toLowerCase()) && u.id >= 1000000)
    .map((u) => u.id);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  recordError({
    source: "server",
    severity: "critical",
    code: "UNCAUGHT_EXCEPTION",
    message: err.message || "Uncaught exception",
    stack: err.stack,
  });
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
  recordError({
    source: "server",
    severity: "error",
    code: "UNHANDLED_REJECTION",
    message: reason instanceof Error ? reason.message : String(reason || "Unhandled promise rejection"),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "35mb" }));

  // Auth routes (OTP via Telegram)
  app.post("/api/auth/request-otp", async (req, res) => {
    const result = await requestOtp(req.body?.username);
    res.status(result.ok ? 200 : result.status || 400).json(result);
  });

  app.post("/api/auth/verify-otp", (req, res) => {
    const result = verifyOtp(req.body?.username, req.body?.code);
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }

    const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.cookie(COOKIE_NAME, result.token, {
      httpOnly: true,
      sameSite: isHttps ? "none" : "lax",
      secure: isHttps,
      maxAge: SESSION_TTL_MS,
      path: "/",
    });

    res.json({ ok: true, user: result.user });
  });

  app.post("/api/auth/logout", (req, res) => {
    const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
    const cookieOpts = {
      path: "/",
      sameSite: (isHttps ? "none" : "lax") as "none" | "lax",
      secure: isHttps,
    };
    res.clearCookie(COOKIE_NAME, cookieOpts);
    res.clearCookie(PREVIEW_COOKIE_NAME, cookieOpts);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", (req, res) => {
    const user = getSessionUser(req);
    if (!user) return res.status(401).json({ ok: false });
    res.json({ ok: true, user });
  });

  app.get("/api/auth/preview-options", (req, res) => {
    const realAdmin = getRealSuperAdminFromReq(req);
    if (!realAdmin) {
      return res.status(403).json({ ok: false, message: "Fitur pratinjau peran hanya tersedia untuk Super Admin." });
    }
    res.json({ ok: true, options: getPreviewRoleOptions() });
  });

  app.post("/api/auth/preview-role", (req, res) => {
    const realAdmin = getRealSuperAdminFromReq(req);
    if (!realAdmin) {
      return res.status(403).json({ ok: false, message: "Fitur pratinjau peran hanya tersedia untuk Super Admin." });
    }
    const originHeader = req.headers.origin;
    const expectedHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    if (originHeader && expectedHost) {
      try {
        if (new URL(originHeader).host !== expectedHost) {
          return res.status(403).json({ ok: false, message: "Permintaan lintas domain ditolak." });
        }
      } catch {
        return res.status(403).json({ ok: false, message: "Origin permintaan tidak valid." });
      }
    }

    const mode = String(req.body?.mode || "superadmin").trim().toLowerCase();
    const targetKey = typeof req.body?.targetKey === "string" ? req.body.targetKey.trim() : "";
    const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
    const cookieOpts = {
      httpOnly: true,
      sameSite: (isHttps ? "none" : "lax") as "none" | "lax",
      secure: isHttps,
      path: "/",
    };

    if (mode === "superadmin" || mode === "off" || mode === "reset") {
      res.clearCookie(PREVIEW_COOKIE_NAME, cookieOpts);
      req.headers.cookie = (req.headers.cookie || "")
        .split(";")
        .filter((part) => !part.trim().startsWith(`${PREVIEW_COOKIE_NAME}=`))
        .join("; ");
      const user = getSessionUser(req);
      return res.json({ ok: true, user });
    }

    if (mode !== "santri" && mode !== "dosen") {
      return res.status(400).json({ ok: false, message: "Mode pratinjau harus santri, dosen, atau superadmin." });
    }

    const previewToken = createPreviewToken(realAdmin.username, mode, targetKey);
    res.cookie(PREVIEW_COOKIE_NAME, previewToken, {
      ...cookieOpts,
      maxAge: SESSION_TTL_MS,
    });
    const prevParts = (req.headers.cookie || "")
      .split(";")
      .filter((part) => part.trim() && !part.trim().startsWith(`${PREVIEW_COOKIE_NAME}=`));
    prevParts.push(`${PREVIEW_COOKIE_NAME}=${encodeURIComponent(previewToken)}`);
    req.headers.cookie = prevParts.join("; ");
    const user = getSessionUser(req);
    return res.json({ ok: true, user });
  });

  // Telegram Webhook handler for /start and inline keyboard callbacks (uname_dismiss / uname_check)
  app.post("/api/telegram/webhook", async (req, res) => {
    const secretHeader = req.headers["x-telegram-bot-api-secret-token"];
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
    if (expectedSecret && secretHeader !== expectedSecret) {
      return res.status(403).json({ ok: false });
    }

    const update = req.body || {};
    try {
      if (update.message?.from && typeof update.message.text === "string") {
        if (update.message.text.startsWith("/start")) {
          await registerOrSyncTelegramUser({
            id: Number(update.message.from.id),
            first_name: String(update.message.from.first_name || "Santri"),
            last_name: update.message.from.last_name,
            username: update.message.from.username,
          });
        } else {
          await handleTelegramKlaimTextReply(Number(update.message.from.id), update.message.text);
        }
      }

      if (update.callback_query) {
        const cq = update.callback_query;
        const data = String(cq.data || "");
        const from = cq.from || {};
        const targetId = Number(data.split(":")[1] || from.id);

        if (data.startsWith("ks:") || data.startsWith("kc:")) {
          const resKlaim = await handleTelegramKlaimCallback(data, Number(from.id));
          if (resKlaim.handled) {
            await answerTelegramCallbackQuery(cq.id, resKlaim.answerText);
          }
        } else if (data.startsWith("uname_dismiss:")) {
          await dismissUsernameReminder(targetId, "telegram_button");
          await answerTelegramCallbackQuery(cq.id, "Notifikasi harian dihentikan.");
        } else if (data.startsWith("uname_check:")) {
          if (from.username) {
            await assignUsernameAndSync(targetId, String(from.username), "telegram_button");
            await answerTelegramCallbackQuery(cq.id, `Username @${from.username} terhubung!`);
          } else {
            await answerTelegramCallbackQuery(cq.id, "Username belum terdeteksi di profil Telegram kamu.");
            await dispatchTelegramMessage({
              chatId: targetId,
              targetLabel: `ID: ${targetId}`,
              type: "notif",
              text:
                `ℹ️ <b>Username Telegram belum terdeteksi.</b>\n\n` +
                `Silakan buka <b>Pengaturan Telegram → Edit Profil → Username</b>, isi username publik kamu, lalu tekan tombol <b>Saya Sudah Buat Username</b> lagi.`,
              userId: targetId,
            });
          }
        }
      }
    } catch (err) {
      console.error("Telegram webhook error:", err);
      recordError({
        source: "telegram",
        severity: "error",
        code: "WEBHOOK_HANDLER_ERROR",
        route: "/api/telegram/webhook",
        method: "POST",
        message: err instanceof Error ? err.message : "Telegram webhook handler error",
        stack: err instanceof Error ? err.stack : undefined,
      });
    }

    res.json({ ok: true });
  });

  // Protected API routes
  app.use("/api", requireAuth, createApiRouter());

  // Global Express error handler — logs technical details to PM2/error_logs/Telegram, returns clean message to user
  app.use((err: Error & { status?: number; type?: string }, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof SyntaxError && err.type === "entity.parse.failed") {
      return res.status(400).json({
        ok: false,
        message: "Data yang dikirim tidak sesuai format. Silakan muat ulang halaman lalu coba lagi.",
      });
    }
    recordError({
      source: "server",
      severity: "error",
      code: "EXPRESS_ROUTE_ERROR",
      route: req.originalUrl || req.path,
      method: req.method,
      message: err?.message || "Internal server error",
      stack: err?.stack,
    });
    if (!res.headersSent) {
      res.status(500).json({
        ok: false,
        message: "Terjadi gangguan sementara pada sistem. Silakan coba beberapa saat lagi.",
      });
    }
  });

  // Background scheduled broadcast runner (checks every 30s)
  setInterval(async () => {
    const db = getDb();
    const now = Date.now();
    const due = db.broadcastQueue.filter((item) => item.waktu <= now);
    if (!due.length) return;

    db.broadcastQueue = db.broadcastQueue.filter((item) => item.waktu > now);
    saveDb();

    for (const job of due) {
      let targets: Array<{ id: number; label: string }> = [];
      if (job.target === "users") targets = db.users.map((u) => ({ id: u.id, label: u.username ? `@${u.username}` : `${u.first_name} (${u.backup_id || `ptk_${u.id}`})` }));
      else if (job.target === "groups") targets = db.groups.map((g) => ({ id: g.id, label: g.title }));
      else if (job.target === "user_id") targets = db.users.filter((u) => u.id === job.targetId).map((u) => ({ id: u.id, label: u.username ? `@${u.username}` : `${u.first_name} (${u.backup_id || `ptk_${u.id}`})` }));
      else if (job.target === "group_id") targets = db.groups.filter((g) => g.id === job.targetId).map((g) => ({ id: g.id, label: g.title }));
      else targets = [...db.users.map((u) => ({ id: u.id, label: u.username ? `@${u.username}` : `${u.first_name} (${u.backup_id || `ptk_${u.id}`})` })), ...db.groups.map((g) => ({ id: g.id, label: g.title }))];

      for (const t of targets) {
        await dispatchTelegramMessage({
          chatId: t.id,
          targetLabel: t.label,
          type: "broadcast",
          text: job.konten.text,
        });
      }
      writeLog("BROADCAST_TERJADWAL", `Broadcast terjadwal oleh @${job.createdBy} ke ${job.label} selesai (${targets.length} target)`);
    }
  }, 30000);

  // Daily username reminder scheduler (checks every 60s, sends once per WIB day per eligible user)
  const checkDailyReminders = async () => {
    const db = getDb();
    if (db.settings?.dailyUsernameReminderEnabled === false) return;
    await runDailyUsernameReminders({ triggeredBy: "jadwal_harian" });
  };
  setTimeout(() => {
    checkDailyReminders().catch((err) => console.error("Daily reminder boot check failed:", err));
  }, 4000);
  setInterval(() => {
    checkDailyReminders().catch((err) => console.error("Daily reminder check failed:", err));
  }, 60000);

  // Background live Google Sheets auto-sync scheduler (checks every 60s)
  setInterval(() => {
    runScheduledSheetSyncs().catch((err) => console.error("Scheduled sheet sync failed:", err));
  }, 60000);

  // Vite dev middleware or static production files
  const isProd = process.env.NODE_ENV === "production";
  const distDir = path.resolve(__dirname, "dist");

  if (!isProd || !fs.existsSync(distDir)) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PeTIK Bot Admin server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
