import { getDb, saveDb, writeLog } from "./store";
import { dispatchTelegramMessage } from "./telegram";
import { ensureFallbackIdentity, findBotUserByIdentifier } from "./usernameReminder";
import { escapeTelegramHtml } from "../shared/top3Templates";
import type { HadiahItem, HadiahSkenario, KlaimItem, KlaimSkenarioDipilih } from "./types";

interface PendingTelegramDetailPrompt {
  klaimId: string;
  skenarioId: string;
  skenarioNama: string;
  opsiLanjutan: string | null;
  labelInput: string;
  at: number;
}

const pendingDetailPrompts = new Map<number, PendingTelegramDetailPrompt>();

export function sanitizeHadiahSkenarioList(raw: unknown): HadiahSkenario[] {
  if (!Array.isArray(raw)) return [];
  const result: HadiahSkenario[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < Math.min(raw.length, 15); i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const nama = String(obj.nama || "").trim().slice(0, 80);
    if (!nama) continue;

    let baseId = String(obj.id || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 24);
    if (!baseId) {
      baseId = `sk_${i + 1}`;
    }
    let id = baseId;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${baseId.slice(0, 20)}_${suffix++}`;
    }
    seenIds.add(id);

    const deskripsi = String(obj.deskripsi || "").trim().slice(0, 240);
    const rawOpsi = Array.isArray(obj.opsi_lanjutan)
      ? obj.opsi_lanjutan
      : typeof obj.opsi_lanjutan === "string"
        ? obj.opsi_lanjutan.split(/[\n,]/)
        : [];
    const opsi_lanjutan = [
      ...new Set(
        rawOpsi
          .map((x) => String(x || "").trim().slice(0, 60))
          .filter(Boolean),
      ),
    ].slice(0, 20);

    const butuh_input = Boolean(obj.butuh_input);
    const label_input = butuh_input
      ? String(obj.label_input || "").trim().slice(0, 100) || "Detail / Nomor Tujuan"
      : "";
    const placeholder_input = butuh_input
      ? String(obj.placeholder_input || "").trim().slice(0, 120)
      : "";

    result.push({
      id,
      nama,
      ...(deskripsi ? { deskripsi } : {}),
      ...(opsi_lanjutan.length > 0 ? { opsi_lanjutan } : {}),
      ...(butuh_input ? { butuh_input: true, label_input, ...(placeholder_input ? { placeholder_input } : {}) } : {}),
    });
  }

  return result;
}

export function sanitizeKlaimSkenarioInput(
  raw: unknown,
  hadiah: HadiahItem | null | undefined,
  filledBy: string,
  strictRequired = false,
): { ok: true; value: KlaimSkenarioDipilih | null } | { ok: false; message: string } {
  const giftScenarios = hadiah?.skenario || [];

  if (!raw || typeof raw !== "object") {
    if (strictRequired && giftScenarios.length > 0) {
      return {
        ok: false,
        message: `Hadiah "${hadiah?.nama}" memiliki pilihan skenario. Pilih salah satu metode/skenario klaim terlebih dahulu.`,
      };
    }
    return { ok: true, value: null };
  }

  const obj = raw as Record<string, unknown>;
  const reqId = String(obj.skenario_id || "").trim();
  const reqNama = String(obj.skenario_nama || "").trim();
  const opsiRaw = String(obj.opsi_lanjutan || "").trim().slice(0, 80);
  const detailRaw = String(obj.detail_input || "").trim().slice(0, 240);

  if (!reqId && !reqNama) {
    if (strictRequired && giftScenarios.length > 0) {
      return { ok: false, message: "Pilih salah satu skenario klaim terlebih dahulu." };
    }
    return { ok: true, value: null };
  }

  if (giftScenarios.length > 0) {
    const matched =
      giftScenarios.find((s) => s.id === reqId) ||
      giftScenarios.find((s) => s.nama.toLowerCase() === reqNama.toLowerCase());

    if (matched) {
      let chosenSub: string | null = opsiRaw || null;
      if (matched.opsi_lanjutan && matched.opsi_lanjutan.length > 0) {
        const matchedSub = matched.opsi_lanjutan.find(
          (o) => o.toLowerCase() === opsiRaw.toLowerCase(),
        );
        if (strictRequired && !matchedSub) {
          return {
            ok: false,
            message: `Pilih salah satu opsi untuk "${matched.nama}" (${matched.opsi_lanjutan.join(", ")}).`,
          };
        }
        chosenSub = matchedSub || opsiRaw || null;
      }

      if (strictRequired && matched.butuh_input && !detailRaw) {
        return {
          ok: false,
          message: `Isi kolom "${matched.label_input || "Detail tujuan"}" untuk skenario "${matched.nama}".`,
        };
      }

      return {
        ok: true,
        value: {
          skenario_id: matched.id,
          skenario_nama: matched.nama,
          opsi_lanjutan: chosenSub,
          detail_input: detailRaw || null,
          diisiOleh: filledBy,
          diisiAt: Date.now(),
        },
      };
    }
  }

  const fallbackName = reqNama || reqId;
  return {
    ok: true,
    value: {
      skenario_id: reqId || fallbackName.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 24) || "custom",
      skenario_nama: fallbackName.slice(0, 80),
      opsi_lanjutan: opsiRaw || null,
      detail_input: detailRaw || null,
      diisiOleh: filledBy,
      diisiAt: Date.now(),
    },
  };
}

export function formatSkenarioText(skenario?: KlaimSkenarioDipilih | null): string {
  if (!skenario) return "";
  const parts = [skenario.skenario_nama];
  if (skenario.opsi_lanjutan) parts.push(skenario.opsi_lanjutan);
  if (skenario.detail_input) parts.push(skenario.detail_input);
  return parts.join(" · ");
}

export async function sendSkenarioPromptToSantri(klaim: KlaimItem, hadiah: HadiahItem) {
  const skenarios = hadiah.skenario || [];
  if (!skenarios.length) {
    return { ok: false as const, message: "Hadiah ini belum memiliki skenario pilihan." };
  }
  const user = findBotUserByIdentifier(klaim.chat_id || klaim.backup_id || klaim.username);
  if (!user) {
    return { ok: false as const, message: "Akun Telegram santri belum terhubung untuk dikirimi pilihan." };
  }

  const keyboardRows = skenarios.map((sk, idx) => [
    {
      text: sk.opsi_lanjutan?.length ? `${sk.nama} (${sk.opsi_lanjutan.slice(0, 3).join("/")})` : sk.nama,
      callback_data: `ks:${klaim.id}:${idx}`,
    },
  ]);

  const detailDesc = skenarios
    .map((sk, i) => {
      const sub = sk.opsi_lanjutan?.length ? ` (${sk.opsi_lanjutan.join(", ")})` : "";
      const desc = sk.deskripsi ? ` — ${sk.deskripsi}` : "";
      return `${i + 1}. <b>${escapeTelegramHtml(sk.nama)}</b>${escapeTelegramHtml(sub)}${escapeTelegramHtml(desc)}`;
    })
    .join("\n");

  const res = await dispatchTelegramMessage({
    chatId: user.id,
    targetLabel: user.username ? `@${user.username}` : `${klaim.nama} (${ensureFallbackIdentity(user)})`,
    type: "klaim",
    text:
      `🎁 <b>Pilih Skenario Klaim Hadiah</b>\n` +
      `Hadiah: <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b>\n\n` +
      `Silakan pilih metode pengambilan/pencairan yang kamu inginkan:\n${detailDesc}`,
    replyMarkup: { inline_keyboard: keyboardRows },
    userId: user.id,
  });

  return { ok: true as const, viaBotApi: res.viaBotApi };
}

export async function handleTelegramKlaimCallback(
  data: string,
  fromId: number,
): Promise<{ handled: boolean; answerText?: string }> {
  const db = getDb();

  if (data.startsWith("ks:")) {
    const [, klaimId, idxStr] = data.split(":");
    const skIdx = Number(idxStr);
    const klaim = db.klaim.find((k) => k.id === klaimId);
    if (!klaim) return { handled: true, answerText: "Data klaim tidak ditemukan." };
    const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
    const skenario = hadiah?.skenario?.[skIdx];
    if (!hadiah || !skenario) return { handled: true, answerText: "Pilihan skenario tidak tersedia." };

    if (skenario.opsi_lanjutan && skenario.opsi_lanjutan.length > 0) {
      const rows: Array<Array<{ text: string; callback_data: string }>> = [];
      for (let i = 0; i < skenario.opsi_lanjutan.length; i += 2) {
        const pair = skenario.opsi_lanjutan.slice(i, i + 2).map((opt, offset) => ({
          text: opt,
          callback_data: `kc:${klaim.id}:${skIdx}:${i + offset}`,
        }));
        rows.push(pair);
      }
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: klaim.nama,
        type: "klaim",
        text: `📌 Kamu memilih <b>${escapeTelegramHtml(skenario.nama)}</b>.\nSekarang pilih channel/opsi lanjutannya:`,
        replyMarkup: { inline_keyboard: rows },
        userId: fromId,
      });
      return { handled: true, answerText: `Dipilih: ${skenario.nama}` };
    }

    klaim.skenario = {
      skenario_id: skenario.id,
      skenario_nama: skenario.nama,
      opsi_lanjutan: null,
      detail_input: null,
      diisiOleh: "telegram_santri",
      diisiAt: Date.now(),
    };
    saveDb();
    writeLog("KLAIM_SKENARIO", `${klaim.nama} memilih skenario "${skenario.nama}" via Telegram`);

    if (skenario.butuh_input) {
      const label = skenario.label_input || "Detail tujuan";
      pendingDetailPrompts.set(fromId, {
        klaimId: klaim.id,
        skenarioId: skenario.id,
        skenarioNama: skenario.nama,
        opsiLanjutan: null,
        labelInput: label,
        at: Date.now(),
      });
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: klaim.nama,
        type: "klaim",
        text:
          `✅ Pilihan <b>${escapeTelegramHtml(skenario.nama)}</b> tersimpan.\n\n` +
          `✏️ Balas chat ini dengan mengirimkan <b>${escapeTelegramHtml(label)}</b>` +
          (skenario.placeholder_input ? `\n<i>${escapeTelegramHtml(skenario.placeholder_input)}</i>` : ""),
        userId: fromId,
      });
    } else {
      pendingDetailPrompts.delete(fromId);
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: klaim.nama,
        type: "klaim",
        text: `✅ Pilihan <b>${escapeTelegramHtml(skenario.nama)}</b> untuk hadiah <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b> sudah dicatat dan diteruskan ke admin.`,
        userId: fromId,
      });
    }
    return { handled: true, answerText: `Dipilih: ${skenario.nama}` };
  }

  if (data.startsWith("kc:")) {
    const [, klaimId, skIdxStr, chIdxStr] = data.split(":");
    const skIdx = Number(skIdxStr);
    const chIdx = Number(chIdxStr);
    const klaim = db.klaim.find((k) => k.id === klaimId);
    if (!klaim) return { handled: true, answerText: "Data klaim tidak ditemukan." };
    const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
    const skenario = hadiah?.skenario?.[skIdx];
    const channel = skenario?.opsi_lanjutan?.[chIdx];
    if (!hadiah || !skenario || !channel) {
      return { handled: true, answerText: "Opsi tidak ditemukan." };
    }

    klaim.skenario = {
      skenario_id: skenario.id,
      skenario_nama: skenario.nama,
      opsi_lanjutan: channel,
      detail_input: null,
      diisiOleh: "telegram_santri",
      diisiAt: Date.now(),
    };
    saveDb();
    writeLog("KLAIM_SKENARIO", `${klaim.nama} memilih "${skenario.nama} (${channel})" via Telegram`);

    if (skenario.butuh_input) {
      const label = skenario.label_input || "Detail tujuan";
      pendingDetailPrompts.set(fromId, {
        klaimId: klaim.id,
        skenarioId: skenario.id,
        skenarioNama: skenario.nama,
        opsiLanjutan: channel,
        labelInput: label,
        at: Date.now(),
      });
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: klaim.nama,
        type: "klaim",
        text:
          `✅ Pilihan <b>${escapeTelegramHtml(skenario.nama)} · ${escapeTelegramHtml(channel)}</b> tersimpan.\n\n` +
          `✏️ Sekarang kirimkan <b>${escapeTelegramHtml(label)}</b> kamu melalui chat ini.` +
          (skenario.placeholder_input ? `\n<i>${escapeTelegramHtml(skenario.placeholder_input)}</i>` : ""),
        userId: fromId,
      });
    } else {
      pendingDetailPrompts.delete(fromId);
      await dispatchTelegramMessage({
        chatId: fromId,
        targetLabel: klaim.nama,
        type: "klaim",
        text: `✅ Pilihan <b>${escapeTelegramHtml(skenario.nama)} · ${escapeTelegramHtml(channel)}</b> untuk <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b> sudah dicatat.`,
        userId: fromId,
      });
    }
    return { handled: true, answerText: `Dipilih: ${channel}` };
  }

  return { handled: false };
}

export async function handleTelegramKlaimTextReply(fromId: number, text: string): Promise<boolean> {
  const pending = pendingDetailPrompts.get(fromId);
  if (!pending) return false;
  if (Date.now() - pending.at > 24 * 3600000) {
    pendingDetailPrompts.delete(fromId);
    return false;
  }
  const cleanText = text.trim();
  if (!cleanText || cleanText.startsWith("/")) return false;

  const db = getDb();
  const klaim = db.klaim.find((k) => k.id === pending.klaimId);
  pendingDetailPrompts.delete(fromId);
  if (!klaim) return false;

  klaim.skenario = {
    skenario_id: pending.skenarioId,
    skenario_nama: pending.skenarioNama,
    opsi_lanjutan: pending.opsiLanjutan,
    detail_input: cleanText.slice(0, 240),
    diisiOleh: "telegram_santri",
    diisiAt: Date.now(),
  };
  saveDb();
  writeLog(
    "KLAIM_SKENARIO",
    `${klaim.nama} mengirim detail ${pending.skenarioNama}${pending.opsiLanjutan ? ` (${pending.opsiLanjutan})` : ""}: ${cleanText}`,
  );

  await dispatchTelegramMessage({
    chatId: fromId,
    targetLabel: klaim.nama,
    type: "klaim",
    text:
      `✅ Detail diterima untuk klaim <b>${escapeTelegramHtml(klaim.hadiah_nama)}</b>:\n` +
      `🎯 <b>${escapeTelegramHtml(formatSkenarioText(klaim.skenario))}</b>\n\n` +
      `Menunggu persetujuan admin.`,
    userId: fromId,
  });

  return true;
}
