import { useState } from "react";
import { Copy, Check } from "lucide-react";

interface DeployGuideViewProps {
  onToast: (msg: string, type?: "ok" | "err") => void;
}

const ENV_SNIPPET = `PORT=5050
WEB_PORT=5050
APP_URL=https://petikbot.psjpetik.my.id
BOT_TOKEN=token_bot_telegram_dari_botfather
GEMINI_API_KEY=api_key_gemini_dari_aistudio
WEB_SECRET=ganti_dengan_string_acak_minimal_32_karakter
BOT_DATA_DIR=/path/ke/folder-json-bot
ADMIN_USERNAMES=sukmax31
ADMIN_CHAT_ID=`;

const CICD_SNIPPET = `# File workflow sudah tersedia di: .github/workflows/deploy.yml
# Tambahkan Secrets berikut di GitHub Repo -> Settings -> Secrets and variables -> Actions:
VPS_HOST=ip_publik_vps_anda
VPS_USER=root
VPS_PORT=22
VPS_APP_DIR=/root/petik-web
VPS_SSH_KEY=isi_private_key_ssh_untuk_akses_vps`;

const CLOUDFLARE_TUNNEL_SNIPPET = `# OPSI A (Direkomendasikan): Cloudflare Tunnel — TANPA Nginx & TANPA buka port firewall
# 1. Di dashboard Cloudflare Zero Trust -> Networks -> Tunnels -> pilih tunnel VPS Anda
# 2. Tambahkan Public Hostname:
#    Subdomain : petikbot
#    Domain    : psjpetik.my.id
#    Service   : HTTP -> localhost:5050
#
# Jika belum pasang cloudflared di VPS (Ubuntu/Debian):
# cloudflared tunnel route dns <NAMA_TUNNEL> petikbot.psjpetik.my.id
# Config ingress (/etc/cloudflared/config.yml):
ingress:
  - hostname: petikbot.psjpetik.my.id
    service: http://127.0.0.1:5050
  - service: http_status:404`;

const NGINX_SNIPPET = `# OPSI B (Jika pakai Cloudflare Proxy DNS biasa / A Record awan oranye, bukan Tunnel):
# Cloudflare DNS standar tetap masuk ke port 80/443 VPS, sehingga Nginx meneruskannya ke port 5050.
server {
    listen 80;
    server_name petikbot.psjpetik.my.id;

    location / {
        proxy_pass http://127.0.0.1:5050;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        client_max_body_size 12M;
    }
}`;

const BOT_HANDLER_SNIPPET = `// Tambahkan di bot Telegram (node-telegram-bot-api / webhook forwarder)
// 1) Set webhook Telegram ke endpoint web admin:
//    https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://petikbot.psjpetik.my.id/api/telegram/webhook
//
// 2) Atau jika bot VPS pakai polling, teruskan callback & pesan ke port 5050:
bot.on("callback_query", async (query) => {
  const data = query.data || "";
  if (
    data.startsWith("ka:") ||
    data.startsWith("ks:") ||
    data.startsWith("kc:") ||
    data.startsWith("uname_dismiss:") ||
    data.startsWith("uname_check:")
  ) {
    await fetch("http://127.0.0.1:5050/api/telegram/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query: query }),
    });
  }
});

// Teruskan perintah /klaim_pending, /setuju_klaim, /tolak_klaim, atau balasan foto bukti admin:
bot.on("message", async (msg) => {
  await fetch("http://127.0.0.1:5050/api/telegram/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: msg }),
  });
});

// 3) Atau jika bot VPS Anda sudah punya handler setuju klaim sendiri, cukup panggil 1x setelah disetujui:
await fetch("http://127.0.0.1:5050/api/bot/klaim-sync-notif", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    klaimId: klaim.id,
    action: "notify_only", // pakai "approve" jika ingin web yang memotong poin & menyetujui
    approvedBy: adminUsername,
    notifSemuaUser: true,
    telegramFileId: photoFileId || undefined, // opsional, kosong = kirim teks saja
    buktiTeks: catatanBukti || undefined,
  }),
});`;

const TESTER_SANDBOX_SNIPPET = `// 1. Tambahkan ID Telegram akun uji (mis. Kira Yagami) di .env bot & web:
//    TESTER_CHAT_IDS=1234567890
//
// 2. Module siap pakai sudah tersedia di repo pada file:
//    bot-sandbox/testerSandbox.cjs
//
// 3. Pasang di listener pesan bot Telegram (sebelum handler /nilai, /rekap, /hadir, dll):
const { handleTesterSandboxMessage } = require("./bot-sandbox/testerSandbox.cjs");

bot.on("message", async (msg) => {
  // Jika pengirim termasuk TESTER_CHAT_IDS dan mode sandbox aktif,
  // bot membalas dengan data simulasi di memori (tidak menulis ke nilai.json/poin.json).
  if (await handleTesterSandboxMessage(bot, msg)) return;

  // ...handler normal bot untuk santri asli...
});

// Command di chat Telegram khusus tester:
// /sandbox on | /sandbox off | /sandbox status | /sandbox reset`;

const STAGING_BOT_SNIPPET = `# OPSI STAGING BOT TERPISAH (Untuk uji penuh tanpa sentuh data produksi)
# 1. Buat bot baru di @BotFather, misal @PeTIK_StagingBot -> dapat BOT_TOKEN_STAGING
# 2. Siapkan folder data terpisah hasil salinan awal tanpa mengotori produksi:
mkdir -p /home/petikbot-staging/bot-data
cp /home/petikbot-data/*.json /home/petikbot-staging/bot-data/

# 3. Buat .env khusus staging:
BOT_TOKEN=token_bot_staging_dari_botfather
BOT_DATA_DIR=/home/petikbot-staging/bot-data
WEB_PORT=5051
PORT=5051
ADMIN_USERNAMES=sukmax31

# 4. Jalankan via PM2 terpisah:
pm2 start index.js --name petik-bot-staging`;

export function DeployGuideView({ onToast }: DeployGuideViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast("Konfigurasi disalin ke clipboard.");
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onToast("Gagal menyalin teks.", "err");
    }
  }

  const blocks = [
    {
      id: "env",
      title: "1. Environment VPS (.env)",
      desc: "Set PORT=5050, BOT_TOKEN, WEB_SECRET, GEMINI_API_KEY, dan BOT_DATA_DIR (mengarah ke folder .json milik bot di luar folder repo web agar aman saat CI/CD pull).",
      code: ENV_SNIPPET,
    },
    {
      id: "cicd",
      title: "2. Auto-Deploy CI/CD GitHub Actions (.github/workflows/deploy.yml)",
      desc: "Setiap kali push ke branch main, GitHub Actions otomatis cek TypeScript, build Vite, dan deploy ke VPS via SSH lalu restart PM2 di port 5050.",
      code: CICD_SNIPPET,
    },
    {
      id: "cf-tunnel",
      title: "3A. Cloudflare Tunnel (Tanpa Nginx — Paling Praktis)",
      desc: "Jika memakai Cloudflare Tunnel (cloudflared), langsung arahkan petikbot.psjpetik.my.id ke http://127.0.0.1:5050 tanpa perlu install Nginx atau membuka port VPS.",
      code: CLOUDFLARE_TUNNEL_SNIPPET,
    },
    {
      id: "nginx",
      title: "3B. Cloudflare Proxy DNS Biasa + Nginx (Alternatif jika tidak pakai Tunnel)",
      desc: "Cloudflare A Record standar masuk ke port 80/443 VPS; Nginx bertugas meneruskannya ke port 5000 (atau gunakan Origin Rules di dashboard Cloudflare untuk port 5000).",
      code: NGINX_SNIPPET,
    },
    {
      id: "handler",
      title: "4. Sinkron Webhook / Callback Bot Telegram",
      desc: "Hubungkan webhook atau teruskan callback_query dari polling bot ke port 5050 agar tombol 'Hilangkan Notif' & '/start' tanpa username langsung tersinkron.",
      code: BOT_HANDLER_SNIPPET,
    },
    {
      id: "tester-sandbox",
      title: "5. Sandbox Akun Uji Bot Telegram (TESTER_CHAT_IDS)",
      desc: "Aktifkan mode sandbox di memori untuk akun uji coba (seperti Kira Yagami) agar bebas tes /nilai, /rekap, /hadir, dan /poin tanpa mencatat ke data santri asli.",
      code: TESTER_SANDBOX_SNIPPET,
    },
    {
      id: "staging-bot",
      title: "6. Bot Staging Terpisah (Uji Fitur Penuh)",
      desc: "Jalankan bot Telegram kedua dengan token @BotFather dan folder BOT_DATA_DIR terpisah agar pengujian tulis database tetap terisolasi dari produksi.",
      code: STAGING_BOT_SNIPPET,
    },
  ];

  return (
    <div className="space-y-5">
      {blocks.map((b) => (
        <section
          key={b.id}
          className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{b.title}</h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{b.desc}</p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy(b.id, b.code)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {copiedId === b.id ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin</span>
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200 rounded-b-xl">
            {b.code}
          </pre>
        </section>
      ))}
    </div>
  );
}
