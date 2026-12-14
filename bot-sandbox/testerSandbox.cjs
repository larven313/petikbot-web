/**
 * PeTIK Bot Telegram — Drop-in Sandbox Tester Helper (TESTER_CHAT_IDS)
 *
 * Tujuan:
 *   Memungkinkan Admin/Developer menguji seluruh command user (/nilai, /rekap,
 *   /jurusan, /poin, /hadir, /presensi, /klaim, /ajar, /kelompok, /daftarassesmen)
 *   memakai akun Telegram uji coba (mis. Kira Yagami) TANPA menulis atau
 *   mengotori file JSON data santri asli (nilai.json, poin.json, presensi.json, dll).
 *
 * Cara pakai di repo bot Telegram Anda:
 *   1. Tambahkan ID Telegram akun uji ke .env bot:
 *      TESTER_CHAT_IDS=1234567890,987654321
 *   2. Import di entry bot (mis. index.js / bot.js):
 *      const { handleTesterSandboxMessage } = require("./bot-sandbox/testerSandbox.cjs");
 *      // (atau jika bot memakai ESM: import sandbox from "./bot-sandbox/testerSandbox.cjs";)
 *   3. Panggil di paling atas listener `bot.on("message", async (msg) => { ... })`:
 *      if (await handleTesterSandboxMessage(bot, msg)) return;
 */

const sandboxStates = new Map();

function parseTesterIds() {
  const raw = process.env.TESTER_CHAT_IDS || "";
  return new Set(
    raw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n !== 0),
  );
}

function isTesterId(chatId) {
  return parseTesterIds().has(Number(chatId));
}

function getOrCreateSandbox(chatId, from) {
  const id = Number(chatId);
  if (!sandboxStates.has(id)) {
    const nama = [from?.first_name, from?.last_name].filter(Boolean).join(" ") || "Akun Uji";
    sandboxStates.set(id, {
      enabled: true,
      pendingStep: null,
      nama,
      kelas: "PPW",
      jurusan: "Pemrograman Web",
      linkedNama: null,
      poin: 120,
      riwayatPoin: [
        { alasan: "Simulasi hadir kelas", poin: 10, tanggal: "Hari ini" },
        { alasan: "Simulasi mengajar teman", poin: 15, tanggal: "Kemarin" },
      ],
      presensiHariIni: null,
      nilai: [
        { matkul: "Pengelolaan Database", p1: 90, p2: 88, p3: 92, rata: 90, huruf: "A" },
        { matkul: "Pemrograman Web Lanjut", p1: 82, p2: 85, p3: 80, rata: 82.3, huruf: "A-" },
      ],
    });
  }
  return sandboxStates.get(id);
}

async function handleTesterSandboxMessage(bot, msg) {
  if (!msg?.chat?.id || msg.chat.type !== "private") return false;
  const chatId = Number(msg.chat.id);
  if (!isTesterId(chatId)) return false;

  const text = String(msg.text || "").trim();
  if (!text) return false;

  const sb = getOrCreateSandbox(chatId, msg.from);
  const lower = text.toLowerCase();

  // Command kontrol sandbox khusus akun tester
  if (lower === "/sandbox on") {
    sb.enabled = true;
    await bot.sendMessage(
      chatId,
      "🧪 Mode Sandbox Tester AKTIF.\nSemua command user sekarang berjalan di memori simulasi dan tidak tercatat ke data santri asli.",
    );
    return true;
  }
  if (lower === "/sandbox off") {
    sb.enabled = false;
    sb.pendingStep = null;
    await bot.sendMessage(
      chatId,
      "⚙️ Mode Sandbox Tester NONAKTIF.\nCommand akan diteruskan ke handler produksi normal.",
    );
    return true;
  }
  if (lower === "/sandbox reset") {
    sandboxStates.delete(chatId);
    getOrCreateSandbox(chatId, msg.from);
    await bot.sendMessage(chatId, "🔄 Data simulasi sandbox berhasil di-reset.");
    return true;
  }
  if (lower === "/sandbox" || lower === "/sandbox status") {
    await bot.sendMessage(
      chatId,
      `🧪 Status Sandbox: ${sb.enabled ? "AKTIF" : "NONAKTIF"}\nNama simulasi: ${sb.linkedNama || sb.nama} (${sb.kelas})\nGunakan /sandbox on | /sandbox off | /sandbox reset`,
    );
    return true;
  }

  if (!sb.enabled) return false;

  if (lower === "/cancel") {
    sb.pendingStep = null;
    await bot.sendMessage(chatId, "❌ [SANDBOX] Command dibatalkan. Kembali ke mode normal.");
    return true;
  }

  // Tangani balasan input format ppw;Nama untuk /nilai
  if (sb.pendingStep === "link_nilai" && !text.startsWith("/")) {
    const parts = text.split(";");
    if (parts.length !== 2 || !parts[1].trim()) {
      await bot.sendMessage(
        chatId,
        "⚠️ [SANDBOX] Gunakan format: ppw;Nama Lengkap atau ppm;Nama Lengkap (ketik /cancel untuk batal).",
      );
      return true;
    }
    sb.kelas = parts[0].trim().toUpperCase() === "PPM" ? "PPM" : "PPW";
    sb.jurusan = sb.kelas === "PPM" ? "Pengembangan Perangkat Lunak Mobile" : "Pemrograman Web";
    sb.linkedNama = parts[1].trim();
    sb.pendingStep = null;

    await bot.sendMessage(
      chatId,
      `✅ [SANDBOX] Akun uji ditautkan sementara ke "${sb.linkedNama}" (${sb.kelas}) hanya di memori.\n\nSekarang coba /rekap atau /nilai tanpa mengotori nilai.json asli!`,
    );
    return true;
  }

  if (lower.startsWith("/jurusan")) {
    await bot.sendMessage(
      chatId,
      `📚 [SANDBOX] Jurusan simulasi kamu saat ini: ${sb.jurusan} (${sb.kelas}).\nGunakan /editjurusan untuk mengganti jurusan simulasi.`,
    );
    return true;
  }

  if (lower.startsWith("/editjurusan")) {
    sb.kelas = sb.kelas === "PPW" ? "PPM" : "PPW";
    sb.jurusan = sb.kelas === "PPM" ? "Pengembangan Perangkat Lunak Mobile" : "Pemrograman Web";
    await bot.sendMessage(chatId, `✏️ [SANDBOX] Jurusan simulasi diubah ke: ${sb.jurusan} (${sb.kelas}).`);
    return true;
  }

  if (lower.startsWith("/nilai") || lower.startsWith("/rekap")) {
    if (!sb.linkedNama) {
      sb.pendingStep = "link_nilai";
      await bot.sendMessage(
        chatId,
        `❓ [SANDBOX] Simulasi belum ditautkan ke nama uji.\nKetik format bebas: ppw;Ucup Sarucup (atau ppm;Nama Uji).\nData hanya disimpan di memori sandbox.`,
      );
      return true;
    }
    const baris = sb.nilai
      .map((m) => `• ${m.matkul}: P1 ${m.p1}, P2 ${m.p2}, P3 ${m.p3} → Rata-rata ${m.rata} (${m.huruf})`)
      .join("\n");
    await bot.sendMessage(
      chatId,
      `📊 [SANDBOX] Rekap Nilai Simulasi — ${sb.linkedNama} (${sb.kelas})\n\n${baris}\n\nℹ️ Data simulasi ini tidak tercatat di database santri asli.`,
    );
    return true;
  }

  if (lower.startsWith("/poin")) {
    const riwayat = sb.riwayatPoin.map((r) => `• +${r.poin} (${r.alasan})`).join("\n");
    await bot.sendMessage(
      chatId,
      `🏆 [SANDBOX] Total Poin Simulasi: ${sb.poin}\n\nRiwayat:\n${riwayat}\n\nℹ️ Tidak tercatat ke poin.json.`,
    );
    return true;
  }

  if (lower.startsWith("/hadir")) {
    sb.presensiHariIni = "Hadir (Simulasi)";
    sb.poin += 5;
    await bot.sendMessage(
      chatId,
      `✅ [SANDBOX] Presensi hari ini tercatat sebagai "Hadir (Simulasi)" (+5 poin simulasi).\nℹ️ Data presensi.json asli tetap bersih.`,
    );
    return true;
  }

  if (lower.startsWith("/presensi")) {
    await bot.sendMessage(
      chatId,
      `📋 [SANDBOX] Status presensi hari ini: ${sb.presensiHariIni || "Belum presensi (ketik /hadir untuk simulasi)"}.`,
    );
    return true;
  }

  if (lower.startsWith("/klaim")) {
    await bot.sendMessage(
      chatId,
      `🎁 [SANDBOX] Simulasi klaim hadiah berhasil diuji (saldo poin simulasi: ${sb.poin}). Tidak ada pengurangan kuota/poin asli.`,
    );
    return true;
  }

  if (
    lower.startsWith("/kelompok") ||
    lower.startsWith("/daftarkelompok") ||
    lower.startsWith("/peer") ||
    lower.startsWith("/assesmen") ||
    lower.startsWith("/daftarassesmen") ||
    lower.startsWith("/batalassesmen") ||
    lower.startsWith("/ajar")
  ) {
    await bot.sendMessage(
      chatId,
      `🧪 [SANDBOX] Perintah "${text.split(" ")[0]}" berhasil diuji dalam mode sandbox tanpa menulis ke database produksi.\nKetik /sandbox off jika ingin menonaktifkan mode sandbox.`,
    );
    return true;
  }

  return false;
}

module.exports = {
  isTesterId,
  handleTesterSandboxMessage,
};
