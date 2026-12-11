# AI Agent & Developer Patterns Guide — PeTIK Bot Admin Web

File ini adalah referensi resmi arsitektur, pola kode, skema data `.json`, aturan keamanan, dan protokol aksi AI untuk website **PeTIK Bot Admin**. Dirancang agar dapat dibaca langsung oleh **Gemini AI Agent bawaan web** maupun **AI eksternal lainnya** (Cursor, Claude, ChatGPT, Copilot, Windsurf).

---

## 1. Arsitektur Aplikasi & Runtime

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 (`/src`).
  - Entry: `/src/App.tsx`, tipe data UI di `/src/types.ts`, helper API di `/src/lib/api.ts`.
  - Seluruh tampilan terpusat di `/src/components/views/*`.
  - Desain memakai prinsip **Single-Elevation Flat Cards** (`border border-slate-200 dark:border-slate-800`), font tabular untuk angka (`font-mono tabular-nums`), tanpa pill/capsule statis, dan mendukung Dual Theme (`.dark` pada `<html>`).
- **Backend**: Express + TypeScript (`/server.ts` + `/server/*`) berjalan pada port `3000`.
  - Pada mode pengembangan, `vite.middlewares` di-mount ke Express di `server.ts`.
  - Seluruh API diprefiks `/api/*` dan dilindungi middleware autentikasi (`requireAuth` di `server/auth.ts`).
  - Integrasi Gemini SDK (`@google/genai`) **wajib** berjalan di sisi server (`server/aiAgent.ts`), tidak boleh diimpor di frontend.

---

## 2. Pola Penyimpanan Multi-File `.json` (Terintegrasi dengan Bot Telegram)

Website dan bot Telegram membaca/menulis folder data yang sama (`DATA_DIR`), ditentukan berurutan dari:
1. `process.env.BOT_DATA_DIR` (jika diset)
2. `./data` (jika berisi minimal satu file native bot seperti `poin.json`, `admin.json`, `nilai_snapshot.json`)
3. `./bot-data` (fallback default)

`getDb()` di `/server/store.ts` memeriksa `mtimeMs` setiap file yang diawasi (`WATCHED_FILES`). Jika proses bot Telegram mengubah file `.json` di disk secara eksternal, `getDb()` otomatis memuat ulang data terbaru tanpa perlu restart server web.

### Daftar File Native Bot & Skemanya
| File | Kegunaan | Format Utama |
|---|---|---|
| `admin.json` | Daftar admin/dosen & matkul ampu | `{ admins: AdminEntry[], matkul_ampu: Record<string, string[]> }` |
| `nilai_snapshot.json` & `nilai.json` | Nilai pertemuan P1–P14, UTS/UAS, rata-rata, huruf, peringkat | `{ data: [{ matkul, dosen, jumlah_pertemuan, kelas: [{ ppw: SantriNilai[] }] }] }` |
| `poin.json` | Poin keaktifan, riwayat, klaim, mode notif | `{ santri: Record<handle, ...>, klaim: KlaimItem[], notif_config: Record<string, NotifMode> }` |
| `hadiah.json` | Katalog penukaran poin | `HadiahItem[]` |
| `presensi.json` | Rekap presensi per tanggal `YYYY-MM-DD` | `{ sesi: Record<dateKey, { mapel, dibuka_oleh, dibuka_at, batas_at, ditutup, presensi }> }` |
| `jadwal.json` | Kalender akademik per jurusan | `{ data: JadwalJurusan[] }` |
| `kelompok.json` | Pembagian kelompok (snake-draft) & peer review | `{ sesi: KelompokSesi[] }` |
| `assesmen.json` | Sesi assesmen & antrian live | `{ sesi: AssesmenSesi[] }` |
| `broadcast_queue.json` | Antrian broadcast terjadwal | `BroadcastQueueItem[]` |
| `users.json` | Profil user Telegram + status pengingat username | `BotUser[]` |
| `groups.json` | Daftar grup/supergrup Telegram terdaftar | `BotGroup[]` |
| `ajar.json` | Pengajuan program Mengajar Teman | `AjarRequest[]` |
| `web_state.json` | Log aktivitas, Telegram outbox, settings web | `{ logs, outbox, settings }` |
| `error_logs.json` | Log error server, client, bot API, dan file I/O | `{ errors: ErrorLogEntry[] }` |
| `ai_agent_logs.json` | Audit log aktivitas AI Agent & persetujuan aksi sensitif | `{ runs: AiAgentLogEntry[], approvals: AiApprovalRequest[] }` |
| `AI_HANDOFF_REPORT.json` | Laporan gabungan siap-baca lintas AI (errors + agent logs + pola) | `{ schema: "petik-ai-handoff/v1", ... }` |

---

## 3. Identitas Cadangan (Tanpa `@username` Telegram)

- Santri yang belum memiliki `@username` publik tetap terdata penuh dengan format handle cadangan **`user_<telegram_id>`** atau **`ptk_<id>`** (dideteksi melalui regex `/^(?:ptk|user)_\d+$/i`).
- Ketika user melakukan `/start` dengan `@username` baru, `registerOrSyncTelegramUser` dan `assignUsernameAndSync` di `server/usernameReminder.ts` memigrasikan identitas cadangan tersebut di `users.json`, `nilai.json`, `poin.json`, `presensi.json`, `klaim`, dan `assesmen.json` secara atomik.

---

## 4. Model Peran & Otorisasi (`SessionRole`)

1. **`superadmin`** (dikonfigurasi lewat `ADMIN_USERNAMES` atau `admin.json` level `superadmin`)
   - Akses penuh ke seluruh fitur, broadcast, manajemen admin/hadiah, analisis AI Agent, serta **hak menyetujui/menolak aksi sensitif AI Agent**.
   - Di Dashboard: melihat leaderboard poin global & peringkat nilai tertinggi **keseluruhan lintas matkul** (atau memfilter per matkul / meninjau statistik santri).
2. **`dosen`** (`admin.json` level `dosen`)
   - Mengelola nilai, poin, presensi, kelompok, assesmen, dan dapat berkonsultasi dengan AI Agent (hanya aksi baca/analisis; aksi sensitif tetap menunggu persetujuan `superadmin`).
   - Di Dashboard: melihat leaderboard poin serta nilai tertinggi yang **default-nya terkunci ke matkul yang diajar** (`matkul_ampu`), tetapi dapat diganti melalui dropdown ke matkul lain.
3. **`santri`** (user Telegram yang terdaftar di `users.json`, `nilai`, atau `poin` tanpa status admin/dosen)
   - Login via OTP Telegram menggunakan `@username`, `user_<id>`, `ptk_<id>`, atau `no_induk`.
   - Hanya dapat mengakses endpoint read-only (`overview`, `nilai`, `poin`, `kelompok`, `assesmen`, `jadwal`); seluruh endpoint mutasi dan panel AI/Error diblokir oleh middleware `requireStaff`.
   - Di Dashboard: melihat **leaderboard poin** serta **analisis statistik nilai pribadi** ("bagusnya di mana & perlu ditingkatkan di mana": nilai tertinggi, nilai terendah/kosong, perbandingan rata-rata kelas, dan catatan dosen).

---

## 5. Protokol AI Agent & Keamanan Aksi Sensitif

1. **Pencatatan Penuh**: Setiap analisis, inspeksi sistem, diagnosis error, dan eksekusi aksi dicatat di `ai_agent_logs.json` dan disinkronkan ke `AI_HANDOFF_REPORT.json`.
2. **Pemisahan Aksi Aman vs Aksi Sensitif**:
   - **Aksi Aman (Otomatis)**: Membaca `error_logs.json`, menganalisis statistik nilai/poin, mendeteksi inkonsistensi data (mis. `#ERROR!` atau santri belum tertaut), menyusun diagnosis & saran perbaikan.
   - **Aksi Sensitif (Wajib Tanya & Persetujuan Admin)**: Segala aksi yang mengubah file `.json` utama, mengirim pesan Telegram, atau menghapus log **tidak boleh dijalankan otomatis**. AI Agent wajib membuat item persetujuan berisi:
     - **Masalah (`problem`)**: Akar masalah yang ditemukan.
     - **Solusi (`solution`)**: Tindakan spesifik yang akan dijalankan.
     - **Dampak (`impact`)**: File `.json`, jumlah entitas, atau pengguna yang terdampak beserta risiko/reversibilitasnya.
3. **Format Handoff Antar-AI**: `GET /api/ai-agent/export?format=json` atau `?format=md` menghasilkan ringkasan lengkap yang dapat langsung disalin atau diumpankan ke AI lain untuk melanjutkan perbaikan kode/data.
