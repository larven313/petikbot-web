import { useState } from "react";
import { Copy, Check } from "lucide-react";

interface DeployGuideViewProps {
  onToast: (msg: string, type?: "ok" | "err") => void;
}

const ENV_SNIPPET = `PORT=5000
WEB_PORT=5000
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
#    Service   : HTTP -> localhost:5000
#
# Jika belum pasang cloudflared di VPS (Ubuntu/Debian):
# cloudflared tunnel route dns <NAMA_TUNNEL> petikbot.psjpetik.my.id
# Config ingress (/etc/cloudflared/config.yml):
ingress:
  - hostname: petikbot.psjpetik.my.id
    service: http://127.0.0.1:5000
  - service: http_status:404`;

const NGINX_SNIPPET = `# OPSI B (Jika pakai Cloudflare Proxy DNS biasa / A Record awan oranye, bukan Tunnel):
# Cloudflare DNS standar tetap masuk ke port 80/443 VPS, sehingga Nginx meneruskannya ke port 5000.
server {
    listen 80;
    server_name petikbot.psjpetik.my.id;

    location / {
        proxy_pass http://127.0.0.1:5000;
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
// 2) Atau jika bot VPS pakai polling, teruskan update /start & callback_query:
bot.on("callback_query", async (query) => {
  const data = query.data || "";
  if (data.startsWith("uname_dismiss:") || data.startsWith("uname_check:")) {
    await fetch("http://127.0.0.1:5000/api/telegram/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callback_query: query }),
    });
  }
});`;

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
      desc: "Set PORT=5000, BOT_TOKEN, WEB_SECRET, GEMINI_API_KEY, dan BOT_DATA_DIR (mengarah ke folder .json milik bot di luar folder repo web agar aman saat CI/CD pull).",
      code: ENV_SNIPPET,
    },
    {
      id: "cicd",
      title: "2. Auto-Deploy CI/CD GitHub Actions (.github/workflows/deploy.yml)",
      desc: "Setiap kali push ke branch main, GitHub Actions otomatis cek TypeScript, build Vite, dan deploy ke VPS via SSH lalu restart PM2 di port 5000.",
      code: CICD_SNIPPET,
    },
    {
      id: "cf-tunnel",
      title: "3A. Cloudflare Tunnel (Tanpa Nginx — Paling Praktis)",
      desc: "Jika memakai Cloudflare Tunnel (cloudflared), langsung arahkan petikbot.psjpetik.my.id ke http://127.0.0.1:5000 tanpa perlu install Nginx atau membuka port VPS.",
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
      desc: "Hubungkan webhook atau teruskan callback_query dari polling bot ke port 5000 agar tombol 'Hilangkan Notif' & '/start' tanpa username langsung tersinkron.",
      code: BOT_HANDLER_SNIPPET,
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
