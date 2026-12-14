import { recordError } from "./errorLogger";
import { getDb, saveDb } from "./store";
import type { TelegramOutboxButton, TelegramOutboxMessage } from "./types";

interface DispatchOptions {
  chatId: number | string;
  targetLabel: string;
  type: TelegramOutboxMessage["type"];
  text: string;
  photoBase64?: string | null;
  replyMarkup?: {
    inline_keyboard: TelegramOutboxButton[][];
  };
  userId?: number;
  skipErrorLog?: boolean;
}

export function isLiveTelegramConfigured(): boolean {
  const token = (process.env.BOT_TOKEN || "").trim();
  return Boolean(token && token !== "ISI_DI_ENV" && token.includes(":"));
}

export async function answerTelegramCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  if (!isLiveTelegramConfigured() || !callbackQueryId) return;
  const token = (process.env.BOT_TOKEN || "").trim();
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text: text || "Diproses.",
        show_alert: false,
      }),
    });
  } catch {
    // ignore transient network error
  }
}

export async function dispatchTelegramMessage(opts: DispatchOptions): Promise<{ ok: boolean; viaBotApi: boolean; error?: string }> {
  const db = getDb();
  const token = (process.env.BOT_TOKEN || "").trim();
  let deliveredViaBotApi = false;
  let errorMsg: string | undefined;

  if (isLiveTelegramConfigured()) {
    try {
      if (opts.photoBase64) {
        const cleanB64 = opts.photoBase64.replace(/^data:image\/\w+;base64,/, "");
        const buf = Buffer.from(cleanB64, "base64");
        const form = new FormData();
        form.append("chat_id", String(opts.chatId));
        form.append("caption", opts.text || "");
        form.append("parse_mode", "HTML");
        if (opts.replyMarkup) {
          form.append("reply_markup", JSON.stringify(opts.replyMarkup));
        }
        form.append("photo", new Blob([buf], { type: "image/jpeg" }), "broadcast.jpg");

        const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
          method: "POST",
          body: form,
        });
        const json = (await res.json()) as { ok: boolean; description?: string };
        deliveredViaBotApi = Boolean(json.ok);
        if (!json.ok) errorMsg = json.description || "Telegram sendPhoto error";
      } else {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: opts.chatId,
            text: opts.text,
            parse_mode: "HTML",
            ...(opts.replyMarkup ? { reply_markup: opts.replyMarkup } : {}),
          }),
        });
        const json = (await res.json()) as { ok: boolean; description?: string };
        deliveredViaBotApi = Boolean(json.ok);
        if (!json.ok) errorMsg = json.description || "Telegram sendMessage error";
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : "Network error";
    }
  }

  const numericChatId = Number(opts.chatId);
  const isSyntheticPlaceholder = Number.isFinite(numericChatId) && numericChatId > 0 && numericChatId < 1000000;
  if (errorMsg && !isSyntheticPlaceholder && !opts.skipErrorLog) {
    recordError({
      source: "telegram",
      severity: "error",
      code: "TELEGRAM_API_ERROR",
      message: `Gagal kirim pesan Telegram (${opts.type}) ke ${opts.targetLabel}: ${errorMsg}`,
      context: { chatId: opts.chatId, targetLabel: opts.targetLabel, type: opts.type },
    });
  }

  const flatButtons = opts.replyMarkup?.inline_keyboard?.flat();

  db.outbox.unshift({
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    chatId: opts.chatId,
    targetLabel: opts.targetLabel,
    type: opts.type,
    text: opts.text,
    hasPhoto: Boolean(opts.photoBase64),
    buttons: flatButtons?.length ? flatButtons : undefined,
    userId: opts.userId,
    deliveredViaBotApi,
    error: errorMsg,
    at: Date.now(),
  });
  if (db.outbox.length > 120) db.outbox = db.outbox.slice(0, 120);
  saveDb();

  return { ok: deliveredViaBotApi || !isLiveTelegramConfigured(), viaBotApi: deliveredViaBotApi, error: errorMsg };
}
