import fs from "fs";
import path from "path";
import { DATA_DIR } from "./dataDir";
import { recordError } from "./errorLogger";
import type {
  AdminEntry,
  AjarRequest,
  AssesmenSesi,
  BobotNilaiMatkul,
  BotDatabase,
  BotGroup,
  BotSettings,
  BotUser,
  BroadcastQueueItem,
  HadiahItem,
  JadwalJurusan,
  KelompokGroup,
  KelompokSesi,
  KlaimItem,
  MatkulNilai,
  NilaiSheetSource,
  NotifMode,
  PoinSantri,
  PresensiEntri,
  PresensiSesi,
  PresensiStatus,
  SantriNilai,
  TelegramOutboxMessage,
} from "./types";

const NATIVE_BOT_FILES = [
  "admin.json",
  "nilai.json",
  "nilai_snapshot.json",
  "poin.json",
  "hadiah.json",
  "presensi.json",
  "jadwal.json",
  "kelompok.json",
  "assesmen.json",
  "broadcast_queue.json",
  "users.json",
  "groups.json",
  "ajar.json",
] as const;

export { DATA_DIR };
const DB_FILE = path.join(DATA_DIR, "db.json");

export const KELAS_KE_JURUSAN: Record<string, string> = {
  ppw: "PPL - Peminatan Pemrograman Web",
  ppm: "PPL - Peminatan Pemrograman Mobile",
  psj: "PSJ - Pengelolaan Sistem dan Jaringan",
};

export function todayWibKey(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
}

export function isFallbackHandle(val: string | null | undefined): boolean {
  if (!val) return false;
  return /^(?:ptk|user)_\d+$/i.test(val.trim());
}

export function extractIdFromFallbackHandle(val: string | null | undefined): number | null {
  if (!val) return null;
  const m = val.trim().match(/^(?:ptk|user)_(\d+)$/i);
  return m ? Number(m[1]) : null;
}

function getConfigSuperAdmins(): string[] {
  const raw = (process.env.ADMIN_USERNAMES || "sukmax31").trim();
  const list = raw
    .split(",")
    .map((s) => s.replace(/^@/, "").trim())
    .filter(Boolean);
  return list.length ? list : ["sukmax31"];
}

function safeReadJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    recordError({
      source: "storage",
      severity: "error",
      code: "JSON_READ_ERROR",
      message: `Gagal membaca ${path.basename(filePath)}: ${err instanceof Error ? err.message : "Invalid JSON"}`,
      stack: err instanceof Error ? err.stack : undefined,
      context: { filePath },
    });
    return fallback;
  }
}

function safeWriteJson(filePath: string, data: unknown): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (err) {
    recordError({
      source: "storage",
      severity: "critical",
      code: "JSON_WRITE_ERROR",
      message: `Gagal menulis ${path.basename(filePath)}: ${err instanceof Error ? err.message : "Write failed"}`,
      stack: err instanceof Error ? err.stack : undefined,
      context: { filePath },
    });
    throw err;
  }
}

function hasNativeBotFiles(): boolean {
  return NATIVE_BOT_FILES.some((f) => fs.existsSync(path.join(DATA_DIR, f)));
}

function normalizeNilaiList(rawList: unknown): MatkulNilai[] {
  const arr = Array.isArray(rawList)
    ? rawList
    : rawList && typeof rawList === "object" && Array.isArray((rawList as { data?: unknown }).data)
      ? (rawList as { data: unknown[] }).data
      : [];

  return arr.map((mRaw) => {
    const m = (mRaw || {}) as Record<string, unknown>;
    const rawKelas = Array.isArray(m.kelas) ? m.kelas : [];
    const kelas = rawKelas.map((koRaw) => {
      const ko = (koRaw || {}) as Record<string, unknown>;
      const mappedKo: Record<string, SantriNilai[]> = {};
      for (const [kKey, listVal] of Object.entries(ko)) {
        if (!Array.isArray(listVal)) continue;
        mappedKo[kKey] = listVal.map((sRaw) => {
          const s = (sRaw || {}) as Record<string, unknown>;
          const rawUsername = typeof s.username === "string" ? s.username.replace(/^@/, "").trim() : null;
          const fallbackMatch = isFallbackHandle(rawUsername) ? rawUsername : null;
          const fallbackChatId = extractIdFromFallbackHandle(fallbackMatch);
          const ujian = (s.ujian && typeof s.ujian === "object" ? s.ujian : {}) as Record<string, unknown>;
          const uts_quiz = (ujian.uts_quiz ?? s.uts_quiz ?? null) as number | null;
          const uts_praktik = (ujian.uts_praktik ?? s.uts_praktik ?? null) as number | null;
          const uas_quiz = (ujian.uas_quiz ?? s.uas_quiz ?? null) as number | null;
          const uas_praktik = (ujian.uas_praktik ?? s.uas_praktik ?? null) as number | null;
          const normalizedUjian: Record<string, number | null> = {
            uts_quiz,
            uts_praktik,
            uas_quiz,
            uas_praktik,
          };
          for (const [uk, uv] of Object.entries(ujian)) {
            if (uk === "uts_quiz" || uk === "uts_praktik" || uk === "uas_quiz" || uk === "uas_praktik") continue;
            if (uv === null || typeof uv === "number") {
              normalizedUjian[uk] = uv;
            } else if (typeof uv === "string" && uv.trim() !== "" && !isNaN(Number(uv))) {
              normalizedUjian[uk] = Number(uv);
            }
          }
          const rawHuruf = typeof s.huruf === "string" ? s.huruf.trim() : null;

          return {
            no: Number(s.no || 0),
            no_induk: String(s.no_induk || ""),
            nama: String(s.nama || ""),
            username: fallbackMatch ? null : rawUsername || null,
            backup_id: (typeof s.backup_id === "string" && s.backup_id) || fallbackMatch || null,
            chat_id: (typeof s.chat_id === "number" ? s.chat_id : null) || fallbackChatId || null,
            nilai_pertemuan: (s.nilai_pertemuan as SantriNilai["nilai_pertemuan"]) || {},
            ujian: normalizedUjian,
            uts_quiz,
            uts_praktik,
            uas_quiz,
            uas_praktik,
            "rata-rata": typeof s["rata-rata"] === "number" ? s["rata-rata"] : null,
            huruf: rawHuruf && rawHuruf !== "#ERROR!" ? rawHuruf : null,
            peringkat: typeof s.peringkat === "number" ? s.peringkat : null,
          };
        });
      }
      return mappedKo;
    });

    const rawUjianLabels =
      m.ujian_labels && typeof m.ujian_labels === "object" && !Array.isArray(m.ujian_labels)
        ? Object.fromEntries(
            Object.entries(m.ujian_labels as Record<string, unknown>)
              .filter(([k, v]) => k && typeof v === "string" && v.trim())
              .map(([k, v]) => [k, String(v).trim()]),
          )
        : undefined;

    const rawBobot = m.bobot_nilai && typeof m.bobot_nilai === "object"
      ? (m.bobot_nilai as Partial<BobotNilaiMatkul>)
      : undefined;
    const normalizedBobot: BobotNilaiMatkul | undefined = rawBobot
      ? {
          mode:
            rawBobot.mode === "tugas_dan_ujian_avg" || rawBobot.mode === "per_komponen"
              ? rawBobot.mode
              : "rata_rata_semua",
          tugasPersen: Number(rawBobot.tugasPersen) || 0,
          ...(rawBobot.ujianAvgPersen !== undefined ? { ujianAvgPersen: Number(rawBobot.ujianAvgPersen) || 0 } : {}),
          ...(rawBobot.komponenUjianPersen && typeof rawBobot.komponenUjianPersen === "object"
            ? {
                komponenUjianPersen: Object.fromEntries(
                  Object.entries(rawBobot.komponenUjianPersen)
                    .filter(([k, v]) => k && !isNaN(Number(v)))
                    .map(([k, v]) => [k, Number(v)]),
                ),
              }
            : {}),
          ...(rawBobot.bulatkanTugas ? { bulatkanTugas: true } : {}),
          ...(rawBobot.desimal !== undefined ? { desimal: Math.max(0, Math.min(2, Number(rawBobot.desimal) || 0)) } : {}),
          ...(rawBobot.kosongSebagaiNol ? { kosongSebagaiNol: true } : {}),
        }
      : undefined;

    return {
      matkul: String(m.matkul || ""),
      dosen: String(m.dosen || ""),
      jumlah_pertemuan: typeof m.jumlah_pertemuan === "number" ? m.jumlah_pertemuan : undefined,
      ...(rawUjianLabels && Object.keys(rawUjianLabels).length ? { ujian_labels: rawUjianLabels } : {}),
      ...(normalizedBobot ? { bobot_nilai: normalizedBobot } : {}),
      kelas,
    };
  });
}

function serializeNilaiList(list: MatkulNilai[]): { data: unknown[] } {
  return {
    data: list.map((m) => ({
      matkul: m.matkul,
      dosen: m.dosen,
      ...(m.jumlah_pertemuan !== undefined ? { jumlah_pertemuan: m.jumlah_pertemuan } : {}),
      ...(m.ujian_labels && Object.keys(m.ujian_labels).length ? { ujian_labels: m.ujian_labels } : {}),
      ...(m.bobot_nilai ? { bobot_nilai: m.bobot_nilai } : {}),
      kelas: m.kelas.map((ko) => {
        const out: Record<string, unknown[]> = {};
        for (const [kKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          out[kKey] = arr.map((s) => {
            const u = s.ujian || {};
            const uts_quiz = s.uts_quiz ?? u.uts_quiz ?? null;
            const uts_praktik = s.uts_praktik ?? u.uts_praktik ?? null;
            const uas_quiz = s.uas_quiz ?? u.uas_quiz ?? null;
            const uas_praktik = s.uas_praktik ?? u.uas_praktik ?? null;
            const serializedUjian: Record<string, number | null> = {
              uts_quiz,
              uts_praktik,
              uas_quiz,
              ...(uas_praktik !== null && uas_praktik !== undefined ? { uas_praktik } : {}),
            };
            for (const [uk, uv] of Object.entries(u)) {
              if (uk === "uts_quiz" || uk === "uts_praktik" || uk === "uas_quiz" || uk === "uas_praktik") continue;
              if (uv === null || typeof uv === "number") {
                serializedUjian[uk] = uv;
              }
            }
            const persistedUsername =
              s.username || (s.backup_id && /^user_\d+$/i.test(s.backup_id) ? s.backup_id : null);

            return {
              no: s.no,
              no_induk: s.no_induk,
              nama: s.nama,
              username: persistedUsername,
              ...(s.backup_id && !/^user_\d+$/i.test(s.backup_id) ? { backup_id: s.backup_id } : {}),
              ...(s.chat_id ? { chat_id: s.chat_id } : {}),
              nilai_pertemuan: s.nilai_pertemuan,
              ujian: serializedUjian,
              "rata-rata": s["rata-rata"] ?? null,
              huruf: s.huruf ?? null,
              peringkat: s.peringkat ?? null,
            };
          });
        }
        return out;
      }),
    })),
  };
}

function deriveUsersFromBotFiles(params: {
  admins: AdminEntry[];
  nilai: MatkulNilai[];
  poin: PoinSantri[];
  assesmen: AssesmenSesi[];
  presensi: PresensiSesi[];
}): BotUser[] {
  const now = Date.now();
  const users: BotUser[] = [];
  let syntheticSeq = 200001;

  const findExisting = (opts: { id?: number | null; username?: string | null; backupId?: string | null; noInduk?: string | null }) =>
    users.find((u) => {
      if (opts.id && u.id === opts.id) return true;
      if (opts.username && u.username && u.username.toLowerCase() === opts.username.toLowerCase()) return true;
      if (opts.backupId && u.backup_id && u.backup_id.toLowerCase() === opts.backupId.toLowerCase()) return true;
      if (opts.noInduk && u.no_induk && u.no_induk === opts.noInduk) return true;
      return false;
    });

  // 1. Seed admins/dosen first (with real name if found in assesmen/poin)
  let adminSeq = 100001;
  for (const a of params.admins) {
    const clean = a.username.replace(/^@/, "").trim();
    const pMatch = params.poin.find((p) => p.username.toLowerCase() === clean.toLowerCase());
    const full = pMatch?.nama || clean;
    const [first_name, ...rest] = full.split(" ");
    users.push({
      id: pMatch?.chat_id || adminSeq++,
      first_name: first_name || clean,
      last_name: rest.length ? rest.join(" ") : undefined,
      username: clean,
      backup_id: `ptk_${pMatch?.chat_id || adminSeq - 1}`,
      city: "Depok",
      jurusan: KELAS_KE_JURUSAN.ppw,
      joinedAt: now - 86400000 * 60,
    });
  }

  // 2. Seed from nilai
  for (const m of params.nilai) {
    for (const ko of m.kelas || []) {
      for (const [kelasKey, arr] of Object.entries(ko)) {
        if (!Array.isArray(arr)) continue;
        for (const s of arr) {
          const poinMatch = params.poin.find(
            (p) =>
              (s.no_induk && p.no_induk === s.no_induk) ||
              (s.username && p.username.toLowerCase() === s.username.toLowerCase()) ||
              (s.backup_id && p.username.toLowerCase() === s.backup_id.toLowerCase()),
          );
          const resolvedUsername =
            s.username ||
            (poinMatch && !isFallbackHandle(poinMatch.username) ? poinMatch.username : null);
          const resolvedBackup = s.backup_id || (poinMatch && isFallbackHandle(poinMatch.username) ? poinMatch.username : null);
          const resolvedId =
            s.chat_id ||
            extractIdFromFallbackHandle(resolvedBackup) ||
            poinMatch?.chat_id ||
            syntheticSeq++;

          const existing = findExisting({
            id: resolvedId,
            username: resolvedUsername,
            backupId: resolvedBackup,
            noInduk: s.no_induk,
          });
          if (existing) {
            if (!existing.no_induk && s.no_induk) existing.no_induk = s.no_induk;
            if (!existing.username && resolvedUsername) existing.username = resolvedUsername;
            continue;
          }

          const parts = s.nama.trim().split(/\s+/);
          const first_name = parts[0] || s.nama;
          const last_name = parts.length > 1 ? parts.slice(1).join(" ") : undefined;
          const backupId = resolvedBackup || `ptk_${resolvedId}`;

          users.push({
            id: resolvedId,
            first_name,
            last_name,
            ...(resolvedUsername ? { username: resolvedUsername } : {}),
            backup_id: backupId,
            no_induk: s.no_induk || null,
            jurusan: KELAS_KE_JURUSAN[kelasKey] || KELAS_KE_JURUSAN.ppw,
            joinedAt: now - 86400000 * 14,
            ...(!resolvedUsername
              ? {
                  usernameReminder: {
                    enabled: true,
                    dismissedAt: null,
                    lastSentAt: null,
                    lastSentDateKey: null,
                    totalSent: 0,
                  },
                }
              : {}),
          });
        }
      }
    }
  }

  // 3. Seed remaining santri from poin.json, presensi.json, assesmen.json
  const extraRecords: Array<{ username: string | null; nama: string; no_induk?: string | null; chat_id?: number | null }> = [
    ...params.poin.map((p) => ({
      username: isFallbackHandle(p.username) ? null : p.username,
      nama: p.nama,
      no_induk: p.no_induk,
      chat_id: p.chat_id || extractIdFromFallbackHandle(p.username),
    })),
  ];
  for (const s of params.presensi) {
    for (const p of s.peserta) {
      extraRecords.push({
        username: isFallbackHandle(p.username) ? null : p.username,
        nama: p.nama,
        chat_id: p.chat_id || extractIdFromFallbackHandle(p.username),
      });
    }
  }
  for (const a of params.assesmen) {
    for (const p of a.peserta) {
      extraRecords.push({
        username: p.username && !isFallbackHandle(p.username) ? p.username : null,
        nama: p.nama,
        chat_id: p.chat_id || extractIdFromFallbackHandle(p.username),
      });
    }
  }

  for (const rec of extraRecords) {
    if (!rec.username && !rec.no_induk) continue;
    const existing = findExisting({
      id: rec.chat_id,
      username: rec.username,
      noInduk: rec.no_induk,
    });
    if (existing) continue;

    const id = rec.chat_id || syntheticSeq++;
    const parts = (rec.nama || rec.username || "Santri").trim().split(/\s+/);
    users.push({
      id,
      first_name: parts[0] || "Santri",
      last_name: parts.length > 1 ? parts.slice(1).join(" ") : undefined,
      ...(rec.username ? { username: rec.username } : {}),
      backup_id: `ptk_${id}`,
      no_induk: rec.no_induk || null,
      joinedAt: now - 86400000 * 7,
      ...(!rec.username
        ? {
            usernameReminder: {
              enabled: true,
              dismissedAt: null,
              lastSentAt: null,
              lastSentDateKey: null,
              totalSent: 0,
            },
          }
        : {}),
    });
  }

  return users;
}

function loadFromNativeFiles(): BotDatabase {
  const now = Date.now();

  // 1. admin.json
  const adminJson = safeReadJson<{
    admins?: Array<string | Partial<AdminEntry>>;
    matkul_ampu?: Record<string, string[]>;
  }>(path.join(DATA_DIR, "admin.json"), {});

  const admins: AdminEntry[] = [];
  for (const item of adminJson.admins || []) {
    if (typeof item === "string") {
      const clean = item.replace(/^@/, "").trim();
      if (clean) admins.push({ username: clean, level: "dosen", fromConfig: false, addedAt: now });
    } else if (item && item.username) {
      admins.push({
        username: item.username.replace(/^@/, "").trim(),
        level: item.level === "superadmin" ? "superadmin" : "dosen",
        fromConfig: Boolean(item.fromConfig),
        addedAt: item.addedAt || now,
      });
    }
  }
  for (const cfgUname of getConfigSuperAdmins()) {
    const existing = admins.find((a) => a.username.toLowerCase() === cfgUname.toLowerCase());
    if (existing) {
      existing.level = "superadmin";
      existing.fromConfig = true;
    } else {
      admins.unshift({ username: cfgUname, level: "superadmin", fromConfig: true, addedAt: now });
    }
  }

  const matkulAmpu: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(adminJson.matkul_ampu || {})) {
    if (Array.isArray(v)) matkulAmpu[k.replace(/^@/, "").toLowerCase()] = v;
  }

  // 2. nilai.json & nilai_snapshot.json
  const nilaiPath = path.join(DATA_DIR, "nilai.json");
  const snapshotPath = path.join(DATA_DIR, "nilai_snapshot.json");
  const rawSnapshot = safeReadJson<unknown>(snapshotPath, { data: [] });
  const rawNilai = fs.existsSync(nilaiPath) ? safeReadJson<unknown>(nilaiPath, rawSnapshot) : rawSnapshot;
  const nilai = normalizeNilaiList(rawNilai);
  const snapshotNilai = normalizeNilaiList(rawSnapshot);

  // 3. poin.json
  const poinJson = safeReadJson<{
    santri?: Record<string, { no_induk?: string | null; nama: string; total_poin: number; riwayat: PoinSantri["riwayat"] }>;
    klaim?: KlaimItem[];
    notif_config?: Record<string, NotifMode>;
  }>(path.join(DATA_DIR, "poin.json"), {});

  const poin: PoinSantri[] = Object.entries(poinJson.santri || {}).map(([key, val]) => {
    const cleanKey = key.replace(/^@/, "").trim();
    const isFb = isFallbackHandle(cleanKey);
    return {
      username: cleanKey,
      backup_id: isFb ? cleanKey : undefined,
      chat_id: extractIdFromFallbackHandle(cleanKey) || undefined,
      nama: val.nama || cleanKey,
      no_induk: val.no_induk ?? null,
      total_poin: Number(val.total_poin || 0),
      riwayat: Array.isArray(val.riwayat) ? val.riwayat : [],
    };
  });

  const klaim: KlaimItem[] = Array.isArray(poinJson.klaim)
    ? poinJson.klaim.map((k) => ({
        ...k,
        username: String(k.username || "").replace(/^@/, "").trim(),
        backup_id: k.backup_id || (isFallbackHandle(k.username) ? k.username : undefined),
        chat_id: k.chat_id || extractIdFromFallbackHandle(k.username) || undefined,
      }))
    : [];

  const poinNotifMode: Record<string, NotifMode> = {};
  for (const [k, v] of Object.entries(poinJson.notif_config || {})) {
    poinNotifMode[k.replace(/^@/, "").toLowerCase()] = v;
  }

  // 4. hadiah.json
  const rawHadiah = safeReadJson<HadiahItem[]>(path.join(DATA_DIR, "hadiah.json"), []);
  const hadiah: HadiahItem[] = Array.isArray(rawHadiah)
    ? rawHadiah.map((h) => ({ ...h, batas_global: h.batas_global ?? null }))
    : [];

  // 5. presensi.json
  const presensiJson = safeReadJson<{
    sesi?: Record<
      string,
      {
        mapel: string;
        dibuka_oleh: string;
        dibuka_at: number;
        batas_at?: number;
        ditutup: boolean;
        ditutup_at?: number;
        presensi?: Record<string, { nama: string; at: number; status: PresensiStatus; oleh?: string }>;
      }
    >;
  }>(path.join(DATA_DIR, "presensi.json"), {});

  const presensi: PresensiSesi[] = Object.entries(presensiJson.sesi || {}).map(([dateKey, val]) => {
    const peserta: PresensiEntri[] = Object.entries(val.presensi || {}).map(([uname, entri]) => {
      const clean = uname.replace(/^@/, "").trim();
      return {
        username: clean,
        backup_id: isFallbackHandle(clean) ? clean : undefined,
        chat_id: extractIdFromFallbackHandle(clean) || undefined,
        nama: entri.nama || clean,
        status: entri.status || "hadir",
        waktu: entri.at || val.dibuka_at || now,
        ...(entri.oleh ? { oleh: entri.oleh } : {}),
      };
    });
    return {
      dateKey,
      mapel: val.mapel || "-",
      dibukaOleh: val.dibuka_oleh || "admin",
      dibukaAt: val.dibuka_at || now,
      batasAt: val.batas_at || (val.dibuka_at || now) + 3 * 3600000,
      ditutup: Boolean(val.ditutup),
      ...(val.ditutup_at ? { ditutupAt: val.ditutup_at } : {}),
      peserta,
    };
  });

  // 6. jadwal.json
  const jadwalRaw = safeReadJson<{ data?: JadwalJurusan[] } | JadwalJurusan[]>(
    path.join(DATA_DIR, "jadwal.json"),
    { data: [] },
  );
  const jadwal: JadwalJurusan[] = Array.isArray(jadwalRaw)
    ? jadwalRaw
    : Array.isArray(jadwalRaw?.data)
      ? jadwalRaw.data
      : [];

  // 7. kelompok.json
  const kelompokRaw = safeReadJson<{ sesi?: KelompokSesi[] }>(path.join(DATA_DIR, "kelompok.json"), { sesi: [] });
  const kelompok: KelompokSesi[] = Array.isArray(kelompokRaw?.sesi)
    ? kelompokRaw.sesi.map((s) => ({
        ...s,
        peer_reviews: Array.isArray(s.peer_reviews) ? s.peer_reviews : [],
        kelompok: (s.kelompok || []).map((k) => ({
          ...k,
          anggota: (k.anggota || []).map((a) => ({
            ...a,
            poin: a.poin ?? a.total_poin,
          })),
        })),
      }))
    : [];

  // 8. assesmen.json
  const assesmenRaw = safeReadJson<{ sesi?: AssesmenSesi[] }>(path.join(DATA_DIR, "assesmen.json"), { sesi: [] });
  const assesmen: AssesmenSesi[] = Array.isArray(assesmenRaw?.sesi)
    ? assesmenRaw.sesi.map((s) => ({
        ...s,
        grup_id: s.grup_id ?? null,
        antrian: s.antrian || { status: "belum", no_sekarang: null },
        peserta: (s.peserta || []).map((p) => {
          const isFb = isFallbackHandle(p.username);
          return {
            ...p,
            username: isFb ? null : p.username || null,
            backup_id: p.backup_id || (isFb ? p.username : null),
            chat_id: p.chat_id || extractIdFromFallbackHandle(p.username) || null,
          };
        }),
      }))
    : [];

  // 9. broadcast_queue.json
  const broadcastRaw = safeReadJson<BroadcastQueueItem[]>(path.join(DATA_DIR, "broadcast_queue.json"), []);
  const broadcastQueue: BroadcastQueueItem[] = Array.isArray(broadcastRaw) ? broadcastRaw : [];

  // 10. users.json (supports array, { users: [...] }, or { [id]: user } map)
  const usersFile = path.join(DATA_DIR, "users.json");
  let users: BotUser[] = [];
  if (fs.existsSync(usersFile)) {
    const rawUsers = safeReadJson<unknown>(usersFile, []);
    if (Array.isArray(rawUsers)) {
      users = rawUsers as BotUser[];
    } else if (rawUsers && typeof rawUsers === "object") {
      const obj = rawUsers as Record<string, unknown>;
      if (Array.isArray(obj.users)) {
        users = obj.users as BotUser[];
      } else {
        users = Object.entries(obj).map(([k, v]) => ({
          ...((v as BotUser) || {}),
          id: Number((v as BotUser)?.id || k),
        }));
      }
    }
  } else {
    users = deriveUsersFromBotFiles({ admins, nilai, poin, assesmen, presensi });
    safeWriteJson(usersFile, users);
  }

  // 11. groups.json
  const groupsFile = path.join(DATA_DIR, "groups.json");
  let groups: BotGroup[] = [];
  if (fs.existsSync(groupsFile)) {
    const rawGroups = safeReadJson<unknown>(groupsFile, []);
    if (Array.isArray(rawGroups)) groups = rawGroups as BotGroup[];
    else if (rawGroups && typeof rawGroups === "object" && Array.isArray((rawGroups as { groups?: unknown }).groups)) {
      groups = (rawGroups as { groups: BotGroup[] }).groups;
    }
  } else {
    groups = [
      { id: -1001982341, title: "Grup Kelas PPL - Pemrograman Web", type: "supergroup", jurusan: KELAS_KE_JURUSAN.ppw },
      { id: -1001982342, title: "Grup Kelas PPL - Pemrograman Mobile", type: "supergroup", jurusan: KELAS_KE_JURUSAN.ppm },
      { id: -1001982343, title: "Grup Santri PeTIK Angkatan 2026", type: "supergroup" },
    ];
    safeWriteJson(groupsFile, groups);
  }

  // 12. ajar.json
  const ajarFile = path.join(DATA_DIR, "ajar.json");
  let ajar: AjarRequest[] = [];
  if (fs.existsSync(ajarFile)) {
    const rawAjar = safeReadJson<unknown>(ajarFile, []);
    if (Array.isArray(rawAjar)) ajar = rawAjar as AjarRequest[];
    else if (rawAjar && typeof rawAjar === "object") {
      const obj = rawAjar as { requests?: AjarRequest[]; sesi?: AjarRequest[]; data?: AjarRequest[] };
      ajar = obj.requests || obj.sesi || obj.data || [];
    }
  }

  // 13. web_state.json (logs, outbox, settings, nilaiSheetSources, top3TemplateHistory, top3AwardsLog)
  const webStateFile = path.join(DATA_DIR, "web_state.json");
  const webState = safeReadJson<{
    logs?: string[];
    outbox?: TelegramOutboxMessage[];
    settings?: BotSettings;
    nilaiSheetSources?: NilaiSheetSource[];
    top3TemplateHistory?: Record<string, string[]>;
    top3AwardsLog?: BotDatabase["top3AwardsLog"];
  }>(webStateFile, {});

  return {
    admins,
    users,
    groups,
    nilai,
    snapshotNilai,
    matkulAmpu,
    poin,
    poinNotifMode,
    hadiah,
    klaim,
    presensi,
    ajar,
    kelompok,
    assesmen,
    broadcastQueue,
    jadwal,
    logs: Array.isArray(webState.logs) ? webState.logs : [],
    outbox: Array.isArray(webState.outbox) ? webState.outbox : [],
    settings: webState.settings || { dailyUsernameReminderEnabled: true },
    nilaiSheetSources: Array.isArray(webState.nilaiSheetSources) ? webState.nilaiSheetSources : [],
    top3TemplateHistory:
      webState.top3TemplateHistory && typeof webState.top3TemplateHistory === "object"
        ? webState.top3TemplateHistory
        : {},
    top3AwardsLog: Array.isArray(webState.top3AwardsLog) ? webState.top3AwardsLog : [],
  };
}

function saveToNativeFiles(db: BotDatabase): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  // 1. admin.json (preserve config superadmins outside or keep non-config admins in admins[])
  const persistedAdmins = db.admins
    .filter((a) => !a.fromConfig)
    .map((a) => ({ username: a.username, level: a.level, addedAt: a.addedAt }));
  safeWriteJson(path.join(DATA_DIR, "admin.json"), {
    admins: persistedAdmins,
    matkul_ampu: db.matkulAmpu,
  });

  // 2. nilai_snapshot.json & nilai.json (keep both synced if nilai.json already exists, always keep nilai_snapshot.json synced)
  safeWriteJson(path.join(DATA_DIR, "nilai_snapshot.json"), serializeNilaiList(db.snapshotNilai));
  if (fs.existsSync(path.join(DATA_DIR, "nilai.json")) || JSON.stringify(db.nilai) !== JSON.stringify(db.snapshotNilai)) {
    safeWriteJson(path.join(DATA_DIR, "nilai.json"), serializeNilaiList(db.nilai));
  }

  // 3. poin.json
  const santriMap: Record<string, { no_induk: string | null; nama: string; total_poin: number; riwayat: PoinSantri["riwayat"] }> = {};
  for (const p of db.poin) {
    const key = p.username || p.backup_id || `ptk_${p.chat_id || Date.now()}`;
    santriMap[key] = {
      no_induk: p.no_induk ?? null,
      nama: p.nama,
      total_poin: p.total_poin,
      riwayat: p.riwayat,
    };
  }
  safeWriteJson(path.join(DATA_DIR, "poin.json"), {
    santri: santriMap,
    klaim: db.klaim,
    notif_config: db.poinNotifMode,
  });

  // 4. hadiah.json
  safeWriteJson(path.join(DATA_DIR, "hadiah.json"), db.hadiah);

  // 5. presensi.json
  const sesiMap: Record<string, unknown> = {};
  for (const s of db.presensi) {
    const presensiEntries: Record<string, unknown> = {};
    for (const p of s.peserta) {
      const key = p.username || p.backup_id || `ptk_${p.chat_id || Date.now()}`;
      presensiEntries[key] = {
        nama: p.nama,
        at: p.waktu,
        status: p.status,
        ...(p.oleh ? { oleh: p.oleh } : {}),
      };
    }
    sesiMap[s.dateKey] = {
      mapel: s.mapel,
      dibuka_oleh: s.dibukaOleh,
      dibuka_at: s.dibukaAt,
      batas_at: s.batasAt,
      ditutup: s.ditutup,
      ...(s.ditutupAt ? { ditutup_at: s.ditutupAt } : {}),
      presensi: presensiEntries,
    };
  }
  safeWriteJson(path.join(DATA_DIR, "presensi.json"), { sesi: sesiMap });

  // 6. jadwal.json
  safeWriteJson(path.join(DATA_DIR, "jadwal.json"), { data: db.jadwal });

  // 7. kelompok.json
  safeWriteJson(path.join(DATA_DIR, "kelompok.json"), {
    sesi: db.kelompok.map((s) => ({
      ...s,
      kelompok: s.kelompok.map((k) => ({
        ...k,
        anggota: k.anggota.map((a) => ({
          ...a,
          ...(a.poin !== undefined && a.total_poin === undefined ? { total_poin: a.poin } : {}),
        })),
      })),
    })),
  });

  // 8. assesmen.json
  safeWriteJson(path.join(DATA_DIR, "assesmen.json"), { sesi: db.assesmen });

  // 9. broadcast_queue.json
  safeWriteJson(path.join(DATA_DIR, "broadcast_queue.json"), db.broadcastQueue);

  // 10. users.json, groups.json, ajar.json, web_state.json
  safeWriteJson(path.join(DATA_DIR, "users.json"), db.users);
  safeWriteJson(path.join(DATA_DIR, "groups.json"), db.groups);
  safeWriteJson(path.join(DATA_DIR, "ajar.json"), db.ajar);
  safeWriteJson(path.join(DATA_DIR, "web_state.json"), {
    logs: db.logs,
    outbox: db.outbox,
    settings: db.settings || { dailyUsernameReminderEnabled: true },
    nilaiSheetSources: db.nilaiSheetSources || [],
    top3TemplateHistory: db.top3TemplateHistory || {},
    top3AwardsLog: db.top3AwardsLog || [],
  });
}

function createFallbackSeed(): BotDatabase {
  const now = Date.now();
  return {
    admins: [{ username: "sukmax31", level: "superadmin", fromConfig: true, addedAt: now }],
    users: [
      { id: 100001, first_name: "Sukma", last_name: "Hidayatullah", username: "sukmax31", city: "Depok", jurusan: KELAS_KE_JURUSAN.ppw, joinedAt: now },
    ],
    groups: [],
    nilai: [],
    snapshotNilai: [],
    matkulAmpu: { sukmax31: [] },
    poin: [],
    poinNotifMode: { sukmax31: "user_saja" },
    hadiah: [],
    klaim: [],
    presensi: [],
    ajar: [],
    kelompok: [],
    assesmen: [],
    broadcastQueue: [],
    jadwal: [],
    logs: [],
    outbox: [],
    settings: { dailyUsernameReminderEnabled: true },
    nilaiSheetSources: [],
    top3TemplateHistory: {},
    top3AwardsLog: [],
  };
}

export function normalizeDatabase(db: BotDatabase): BotDatabase {
  let dirty = false;
  if (!db.settings) {
    db.settings = { dailyUsernameReminderEnabled: true };
    dirty = true;
  }
  if (!Array.isArray(db.nilaiSheetSources)) {
    db.nilaiSheetSources = [];
    dirty = true;
  }
  if (!db.top3TemplateHistory || typeof db.top3TemplateHistory !== "object") {
    db.top3TemplateHistory = {};
    dirty = true;
  }
  if (!Array.isArray(db.top3AwardsLog)) {
    db.top3AwardsLog = [];
    dirty = true;
  }

  for (const u of db.users) {
    if (u.username && isFallbackHandle(u.username)) {
      if (!u.backup_id) u.backup_id = u.username;
      u.username = undefined;
      dirty = true;
    }
    if (!u.backup_id) {
      u.backup_id = `ptk_${u.id}`;
      dirty = true;
    }
    if (!u.username && !u.usernameReminder) {
      u.usernameReminder = {
        enabled: true,
        dismissedAt: null,
        lastSentAt: null,
        lastSentDateKey: null,
        totalSent: 0,
      };
      dirty = true;
    }
  }

  if (dirty) {
    if (hasNativeBotFiles()) saveToNativeFiles(db);
    else safeWriteJson(DB_FILE, db);
  }
  return db;
}

export function recalcSantri(s: SantriNilai, bobot?: BobotNilaiMatkul) {
  const nums: number[] = [];
  for (const v of Object.values(s.nilai_pertemuan || {})) {
    if (v?.nilai !== null && v?.nilai !== undefined && !isNaN(Number(v.nilai))) {
      nums.push(Number(v.nilai));
    }
  }
  const u = s.ujian || {};
  const mergedUjian: Record<string, number | null | undefined> = {
    ...u,
    uts_quiz: s.uts_quiz ?? u.uts_quiz ?? null,
    uts_praktik: s.uts_praktik ?? u.uts_praktik ?? null,
    uas_quiz: s.uas_quiz ?? u.uas_quiz ?? null,
    uas_praktik: s.uas_praktik ?? u.uas_praktik ?? null,
  };
  const extra = Object.values(mergedUjian).filter(
    (x): x is number => x !== null && x !== undefined && !isNaN(Number(x)),
  );

  let avg: number | null = null;

  if (!bobot || bobot.mode === "rata_rata_semua") {
    const all = [...nums, ...extra];
    if (all.length > 0) {
      avg = Math.round(all.reduce((a, b) => a + b, 0) / all.length);
    }
  } else {
    const rawTugasAvg = nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    const tugasScore =
      rawTugasAvg !== null ? (bobot.bulatkanTugas ? Math.round(rawTugasAvg) : rawTugasAvg) : null;
    const dec = Math.max(0, Math.min(2, bobot.desimal !== undefined ? Number(bobot.desimal) : 2));
    const factor = 10 ** dec;

    const buckets: Array<{ weight: number; score: number | null }> = [];
    if (bobot.mode === "tugas_dan_ujian_avg") {
      const ujianAvg = extra.length > 0 ? extra.reduce((a, b) => a + b, 0) / extra.length : null;
      buckets.push({ weight: Number(bobot.tugasPersen) || 0, score: tugasScore });
      buckets.push({ weight: Number(bobot.ujianAvgPersen) || 0, score: ujianAvg });
    } else if (bobot.mode === "per_komponen") {
      buckets.push({ weight: Number(bobot.tugasPersen) || 0, score: tugasScore });
      for (const [examKey, weightVal] of Object.entries(bobot.komponenUjianPersen || {})) {
        const rawVal = mergedUjian[examKey];
        const scoreVal =
          rawVal !== null && rawVal !== undefined && !isNaN(Number(rawVal)) ? Number(rawVal) : null;
        buckets.push({ weight: Number(weightVal) || 0, score: scoreVal });
      }
    }

    const hasAnyScore = buckets.some((b) => b.score !== null && b.weight > 0);
    if (hasAnyScore) {
      if (bobot.kosongSebagaiNol) {
        const totalW = buckets.reduce((sum, b) => sum + Math.max(0, b.weight), 0);
        if (totalW > 0) {
          const weighted = buckets.reduce((sum, b) => sum + Math.max(0, b.weight) * (b.score ?? 0), 0);
          avg = Math.round((weighted / totalW + Number.EPSILON) * factor) / factor;
        }
      } else {
        const activeBuckets = buckets.filter((b) => b.score !== null && b.weight > 0);
        const activeW = activeBuckets.reduce((sum, b) => sum + b.weight, 0);
        if (activeW > 0) {
          const weighted = activeBuckets.reduce((sum, b) => sum + b.weight * (b.score as number), 0);
          avg = Math.round((weighted / activeW + Number.EPSILON) * factor) / factor;
        }
      }
    }
  }

  if (avg === null) {
    s["rata-rata"] = null;
    s.huruf = null;
    return;
  }
  s["rata-rata"] = avg;
  s.huruf =
    avg >= 85
      ? "A"
      : avg >= 80
        ? "A-"
        : avg >= 75
          ? "B+"
          : avg >= 70
            ? "B"
            : avg >= 65
              ? "B-"
              : avg >= 60
                ? "C+"
                : avg >= 55
                  ? "C"
                  : avg >= 50
                    ? "C-"
                    : avg >= 40
                      ? "D"
                      : "E";
}

export function recalcAllNilai(list: MatkulNilai[]) {
  for (const m of list) {
    for (const ko of m.kelas || []) {
      for (const arr of Object.values(ko)) {
        if (!Array.isArray(arr)) continue;
        arr.forEach((s) => recalcSantri(s, m.bobot_nilai));
        const sorted = [...arr].sort((a, b) => (b["rata-rata"] ?? -1) - (a["rata-rata"] ?? -1));
        sorted.forEach((s, idx) => {
          s.peringkat = s["rata-rata"] !== null && s["rata-rata"] !== undefined ? idx + 1 : null;
        });
      }
    }
  }
}

const WATCHED_FILES = [...NATIVE_BOT_FILES, "web_state.json", "db.json"];
let cachedDb: BotDatabase | null = null;
let cachedMode: "native" | "monolithic" = "native";
let lastFileMtimes: Record<string, number> = {};

function captureFileMtimes(): Record<string, number> {
  const mtimes: Record<string, number> = {};
  for (const f of WATCHED_FILES) {
    const p = path.join(DATA_DIR, f);
    try {
      if (fs.existsSync(p)) {
        mtimes[f] = fs.statSync(p).mtimeMs;
      }
    } catch {
      // ignore stat errors
    }
  }
  return mtimes;
}

function hasDiskFilesChanged(): boolean {
  for (const f of WATCHED_FILES) {
    const p = path.join(DATA_DIR, f);
    let current = 0;
    try {
      if (fs.existsSync(p)) current = fs.statSync(p).mtimeMs;
    } catch {
      current = 0;
    }
    if ((lastFileMtimes[f] || 0) !== current) return true;
  }
  return false;
}

export function getDb(): BotDatabase {
  if (cachedDb && !hasDiskFilesChanged()) return cachedDb;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  if (hasNativeBotFiles()) {
    cachedMode = "native";
    cachedDb = normalizeDatabase(loadFromNativeFiles());
    lastFileMtimes = captureFileMtimes();
    return cachedDb;
  }

  cachedMode = "monolithic";
  if (!fs.existsSync(DB_FILE)) {
    cachedDb = normalizeDatabase(createFallbackSeed());
    safeWriteJson(DB_FILE, cachedDb);
    lastFileMtimes = captureFileMtimes();
    return cachedDb;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf-8")) as BotDatabase;
    cachedDb = normalizeDatabase(parsed);
    lastFileMtimes = captureFileMtimes();
    return cachedDb;
  } catch {
    cachedDb = normalizeDatabase(createFallbackSeed());
    safeWriteJson(DB_FILE, cachedDb);
    lastFileMtimes = captureFileMtimes();
    return cachedDb;
  }
}

export function saveDb(): void {
  if (!cachedDb) return;
  if (cachedMode === "native" || hasNativeBotFiles()) {
    cachedMode = "native";
    saveToNativeFiles(cachedDb);
  } else {
    safeWriteJson(DB_FILE, cachedDb);
  }
  lastFileMtimes = captureFileMtimes();
}

export function writeLog(type: string, message: string): void {
  const db = getDb();
  const stamp = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
  db.logs.push(`[${stamp}] [${type}] ${message}`);
  if (db.logs.length > 500) db.logs = db.logs.slice(-500);
  saveDb();
}

export function getKelasTersedia(): string[] {
  const db = getDb();
  const set = new Set<string>();
  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const k of Object.keys(ko)) {
        if (Array.isArray(ko[k])) set.add(k);
      }
    }
  }
  return [...set];
}

export function getSantriDenganNilai(kelasKey: string, matkulName: string | null) {
  const db = getDb();
  const map = new Map<
    string,
    { username: string | null; backup_id: string | null; chat_id: number | null; nama: string; nilaiSum: number; nilaiCnt: number; poin: number }
  >();

  for (const m of db.nilai) {
    if (matkulName && m.matkul !== matkulName) continue;
    for (const ko of m.kelas || []) {
      const arr = ko[kelasKey];
      if (!Array.isArray(arr)) continue;
      for (const s of arr) {
        const key = (s.username || s.backup_id || s.no_induk || s.nama).toLowerCase();
        const cur = map.get(key) || {
          username: s.username || null,
          backup_id: s.backup_id || null,
          chat_id: s.chat_id || null,
          nama: s.nama,
          nilaiSum: 0,
          nilaiCnt: 0,
          poin: 0,
        };
        if (s["rata-rata"] !== null && s["rata-rata"] !== undefined) {
          cur.nilaiSum += s["rata-rata"];
          cur.nilaiCnt += 1;
        }
        map.set(key, cur);
      }
    }
  }

  const maxPoin = Math.max(1, ...db.poin.map((p) => p.total_poin));
  return [...map.values()].map((item) => {
    const pObj = db.poin.find(
      (p) =>
        (item.username && p.username.toLowerCase() === item.username.toLowerCase()) ||
        (item.backup_id && (p.backup_id || p.username).toLowerCase() === item.backup_id.toLowerCase()) ||
        (item.chat_id && p.chat_id === item.chat_id),
    );
    const poin = pObj?.total_poin || 0;
    const nilai_rata = item.nilaiCnt > 0 ? +(item.nilaiSum / item.nilaiCnt).toFixed(1) : 75;
    const poin_normal = +((poin / maxPoin) * 100).toFixed(1);
    return {
      username: item.username,
      backup_id: item.backup_id,
      chat_id: item.chat_id,
      nama: item.nama,
      nilai_rata,
      poin,
      poin_normal,
      skor: 0,
    };
  });
}

export function bagiKelompokSnakeDraft(
  kelasKey: string,
  matkulName: string | null,
  jumlahKelompok: number,
  bobotNilai = 0.7,
  bobotPoin = 0.3,
): { kelompok: KelompokGroup[] } {
  const santri = getSantriDenganNilai(kelasKey, matkulName);
  for (const s of santri) {
    s.skor = +(s.nilai_rata * bobotNilai + s.poin_normal * bobotPoin).toFixed(1);
  }
  santri.sort((a, b) => b.skor - a.skor);

  const kelompok: KelompokGroup[] = Array.from({ length: jumlahKelompok }, (_, i) => ({
    no: i + 1,
    nama: `Kelompok ${i + 1}`,
    anggota: [],
  }));

  santri.forEach((s, idx) => {
    const round = Math.floor(idx / jumlahKelompok);
    const pos = round % 2 === 0 ? idx % jumlahKelompok : jumlahKelompok - 1 - (idx % jumlahKelompok);
    kelompok[pos].anggota.push({
      username: s.username,
      backup_id: s.backup_id,
      chat_id: s.chat_id,
      nama: s.nama,
      nilai_rata: s.nilai_rata,
      poin: s.poin,
    });
  });

  return { kelompok };
}
