import fs from "fs";
import path from "path";
import crypto from "crypto";
import express from "express";
import {
  requireStaff,
  requireSuperAdmin,
  labelLevel,
  type AuthedRequest,
} from "./auth";
import {
  getDb,
  saveDb,
  writeLog,
  recalcAllNilai,
  getKelasTersedia,
  getSantriDenganNilai,
  bagiKelompokSnakeDraft,
  todayWibKey,
  KELAS_KE_JURUSAN,
  isFallbackHandle,
} from "./store";
import {
  buildHandoffMarkdown,
  buildHandoffPayload,
  clearResolvedErrorEntries,
  readAiAgentStore,
  readErrorStore,
  recordError,
  reopenErrorEntry,
  resolveErrorEntry,
} from "./errorLogger";
import {
  decideApprovalRequest,
  inspectSystemHealth,
  runAiAgentAnalysis,
} from "./aiAgent";
import { dispatchTelegramMessage, isLiveTelegramConfigured, type TelegramAttachmentOption } from "./telegram";
import {
  assignUsernameAndSync,
  dismissUsernameReminder,
  ensureFallbackIdentity,
  findBestBotUserForSantri,
  findBotUserByIdentifier,
  formatTelegramMention,
  getCanonicalHandle,
  getUserDisplayName,
  linkUserToSantriNilai,
  registerOrSyncTelegramUser,
  restoreUsernameReminder,
  runDailyUsernameReminders,
  sendUsernameReminderToUser,
  syncNilaiUsernamesFromUsers,
} from "./usernameReminder";
import type {
  BobotNilaiMatkul,
  HadiahSkenario,
  KlaimBukti,
  KlaimBuktiMedia,
  KlaimItem,
  NilaiSheetColumnMapping,
  NilaiSheetSource,
  NotifMode,
  PresensiStatus,
  SantriNilai,
  Top3AwardWinner,
} from "./types";
import {
  formatSkenarioText,
  sanitizeHadiahSkenarioList,
  sanitizeKlaimSkenarioInput,
  sendSkenarioPromptToSantri,
} from "./klaimSkenario";
import {
  TOP3_ANNOUNCEMENT_TEMPLATES,
  escapeTelegramHtml,
  pickNextTop3TemplateForGroup,
} from "../shared/top3Templates";
import { fetchGoogleSheetCsv, normalizeGoogleSheetCsvUrl } from "./googleSheets";
import {
  autoDetectNilaiMapping,
  importNilaiFromCsvText,
  parseSpreadsheetCsv,
  syncSnapshotForMatkulKelas,
} from "./nilaiCsvImporter";
import { syncSingleNilaiSheet } from "./sheetSyncRunner";

const MODE_VALID: NotifMode[] = ["user_dan_grup", "user_saja", "grup_saja", "tidak"];

function findUserForSantri(santri: {
  username?: string | null;
  backup_id?: string | null;
  chat_id?: number | null;
  no_induk?: string | null;
}) {
  const db = getDb();
  return db.users.find((u) => {
    if (santri.chat_id && u.id === santri.chat_id) return true;
    if (santri.username && u.username && u.username.toLowerCase() === santri.username.toLowerCase()) return true;
    if (santri.backup_id && (u.backup_id || `ptk_${u.id}`).toLowerCase() === santri.backup_id.toLowerCase()) return true;
    if (santri.no_induk && u.no_induk === santri.no_induk) return true;
    return false;
  });
}

function getAllMapelCatalog(db: ReturnType<typeof getDb>): string[] {
  const set = new Set<string>();
  const liburKw = ["libur", "idul", "isra", "natal", "nyepi", "tahun baru", "uji kompetensi"];
  for (const e of db.jadwal) {
    for (const w of e.jadwal_mingguan || []) {
      for (const h of w.jadwal_harian || []) {
        if (h.mapel && h.mapel !== "-" && !liburKw.some((k) => h.mapel.toLowerCase().includes(k))) {
          set.add(h.mapel.trim());
        }
      }
    }
  }
  for (const m of db.nilai) {
    if (m.matkul) set.add(m.matkul.trim());
  }
  for (const list of Object.values(db.matkulAmpu || {})) {
    for (const mk of list || []) {
      if (mk && mk.trim()) set.add(mk.trim());
    }
  }
  return [...set].sort((a, b) => a.localeCompare(b, "id"));
}

function resolveDosenDisplayName(
  db: ReturnType<typeof getDb>,
  adminUser: NonNullable<AuthedRequest["adminUser"]>,
  explicitDosen?: string,
): string {
  const cleanExplicit = String(explicitDosen || "").trim();
  if (cleanExplicit) return cleanExplicit;
  const uname = adminUser.username.toLowerCase();
  const botUser = db.users.find((u) => u.username?.toLowerCase() === uname);
  if (botUser) return getUserDisplayName(botUser);
  return adminUser.displayName || `@${adminUser.username}`;
}

function isMatkulAllowedForUser(
  db: ReturnType<typeof getDb>,
  adminUser: NonNullable<AuthedRequest["adminUser"]>,
  matkulName: string,
): boolean {
  if (adminUser.isSuperAdmin) return true;
  const uname = adminUser.username.toLowerCase();
  const target = matkulName.trim().toLowerCase();
  const ampuList = db.matkulAmpu[uname] || [];
  if (ampuList.some((x) => x.trim().toLowerCase() === target)) return true;
  const existing = db.nilai.find((m) => m.matkul.trim().toLowerCase() === target);
  if (existing?.dosen) {
    const dLower = existing.dosen.toLowerCase();
    if (dLower.includes(uname) || (adminUser.displayName && dLower.includes(adminUser.displayName.toLowerCase()))) {
      return true;
    }
  }
  return false;
}

function getRosterSantriForKelas(db: ReturnType<typeof getDb>, rawKelasKey: string) {
  const kelasKey = rawKelasKey.trim().toLowerCase();
  const adminSet = new Set(db.admins.map((a) => a.username.toLowerCase()));
  const seenKey = new Set<string>();
  const roster: Array<{
    no: number;
    no_induk: string;
    nama: string;
    username: string | null;
    backup_id: string | null;
    chat_id: number | null;
  }> = [];

  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      const arr = ko[kelasKey];
      if (!Array.isArray(arr)) continue;
      for (const s of [...arr].sort((a, b) => (a.no || 999) - (b.no || 999))) {
        const linked = findUserForSantri(s);
        const normName = s.nama.trim().toLowerCase();
        const dedupeKey = s.no_induk ? `id:${s.no_induk}` : `nm:${normName}`;
        if (seenKey.has(dedupeKey) || seenKey.has(`nm:${normName}`)) continue;
        seenKey.add(dedupeKey);
        seenKey.add(`nm:${normName}`);
        roster.push({
          no: s.no || roster.length + 1,
          no_induk: s.no_induk || linked?.no_induk || (linked ? ensureFallbackIdentity(linked) : `ptk_${s.chat_id || roster.length + 1}`),
          nama: s.nama,
          username: linked?.username || s.username || null,
          backup_id: linked ? ensureFallbackIdentity(linked) : s.backup_id || null,
          chat_id: linked?.id || s.chat_id || null,
        });
      }
    }
  }

  const targetJurusan = KELAS_KE_JURUSAN[kelasKey];
  if (targetJurusan || kelasKey) {
    const matchingUsers = db.users
      .filter((u) => {
        if (u.username && adminSet.has(u.username.toLowerCase())) return false;
        const j = (u.jurusan || "").toLowerCase();
        if (targetJurusan && j === targetJurusan.toLowerCase()) return true;
        return kelasKey ? j.includes(`(${kelasKey})`) || j.includes(`- ${kelasKey}`) || j.startsWith(kelasKey) : false;
      })
      .sort((a, b) => getUserDisplayName(a).localeCompare(getUserDisplayName(b), "id"));

    for (const u of matchingUsers) {
      const displayName = getUserDisplayName(u);
      const normName = displayName.trim().toLowerCase();
      const noInduk = u.no_induk || ensureFallbackIdentity(u);
      if (seenKey.has(`id:${noInduk}`) || seenKey.has(`nm:${normName}`)) continue;
      seenKey.add(`id:${noInduk}`);
      seenKey.add(`nm:${normName}`);
      roster.push({
        no: roster.length + 1,
        no_induk: noInduk,
        nama: displayName,
        username: u.username || null,
        backup_id: ensureFallbackIdentity(u),
        chat_id: u.id,
      });
    }
  }

  return roster.map((r, idx) => ({ ...r, no: idx + 1 }));
}



function escapeCsvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function getDaftarSantriGabungan() {
  const db = getDb();
  const hasil: Array<{
    key: string;
    nama: string;
    username: string | null;
    backup_id: string | null;
    chat_id: number | null;
    no_induk: string | null;
    kelas: string | null;
    hasUsername: boolean;
  }> = [];
  const seen = new Set<string>();

  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const [kelasKey, arr] of Object.entries(ko)) {
        if (!Array.isArray(arr)) continue;
        for (const s of arr) {
          const linkedUser = findUserForSantri(s);
          const backupId = linkedUser ? ensureFallbackIdentity(linkedUser) : s.backup_id || null;
          const uname = linkedUser?.username || s.username || null;
          const handleKey = uname || backupId || s.no_induk || s.nama;
          const dedupeKey = handleKey.toLowerCase();
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          hasil.push({
            key: handleKey,
            nama: s.nama,
            username: uname,
            backup_id: backupId,
            chat_id: linkedUser?.id || s.chat_id || null,
            no_induk: s.no_induk,
            kelas: kelasKey,
            hasUsername: Boolean(uname),
          });
        }
      }
    }
  }

  for (const u of db.users) {
    const backupId = ensureFallbackIdentity(u);
    const handleKey = u.username || backupId;
    const dedupeKey = handleKey.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    hasil.push({
      key: handleKey,
      nama: getUserDisplayName(u),
      username: u.username || null,
      backup_id: backupId,
      chat_id: u.id,
      no_induk: u.no_induk || null,
      kelas: null,
      hasUsername: Boolean(u.username),
    });
  }

  return hasil.sort((a, b) => a.nama.localeCompare(b.nama));
}

function cariInfoSantri(identifier: string) {
  const db = getDb();
  const clean = String(identifier || "").replace(/^@/, "").trim();
  const lower = clean.toLowerCase();
  const botUser = findBotUserByIdentifier(clean);

  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const arr of Object.values(ko)) {
        if (!Array.isArray(arr)) continue;
        const found = arr.find(
          (s) =>
            (s.username || "").toLowerCase() === lower ||
            (s.backup_id || "").toLowerCase() === lower ||
            (botUser && s.chat_id === botUser.id) ||
            (botUser?.no_induk && s.no_induk === botUser.no_induk),
        );
        if (found) {
          return {
            nama: found.nama,
            noInduk: found.no_induk,
            chatId: found.chat_id || botUser?.id || null,
            backupId: found.backup_id || (botUser ? ensureFallbackIdentity(botUser) : null),
            username: found.username || botUser?.username || null,
          };
        }
      }
    }
  }
  if (botUser) {
    return {
      nama: getUserDisplayName(botUser),
      noInduk: botUser.no_induk || null,
      chatId: botUser.id,
      backupId: ensureFallbackIdentity(botUser),
      username: botUser.username || null,
    };
  }
  return { nama: clean, noInduk: null, chatId: null, backupId: null, username: clean || null };
}

function detectMapelHariIni(dateKey: string) {
  const db = getDb();
  const liburKw = ["libur", "cuti", "natal", "idul", "imlek", "nyepi", "isra", "maulid", "buruh", "tahun baru", "hari raya"];
  for (const j of db.jadwal) {
    if (!j.peminatan?.includes("Web")) continue;
    for (const w of j.jadwal_mingguan || []) {
      const h = (w.jadwal_harian || []).find((x) => x.tanggal === dateKey);
      if (h) {
        const isLibur = liburKw.some((k) => (h.mapel || "").toLowerCase().includes(k));
        return { mapel: h.mapel, isLibur };
      }
    }
  }
  return null;
}

function calcRekapPresensi(dateKey: string) {
  const db = getDb();
  const sesi = db.presensi.find((s) => s.dateKey === dateKey);
  if (!sesi) return { hadir: 0, terlambat: 0, izin: 0, alpha: 0, list: [] };
  const list = sesi.peserta || [];
  return {
    hadir: list.filter((p) => p.status === "hadir").length,
    terlambat: list.filter((p) => p.status === "terlambat").length,
    izin: list.filter((p) => p.status === "izin").length,
    alpha: list.filter((p) => p.status === "alpha").length,
    list,
  };
}

function tambahPoinInternal(
  identifier: string,
  jumlah: number,
  alasan: string,
  dari: string,
  namaOpt?: string | null,
  noIndukOpt?: string | null,
) {
  const db = getDb();
  const clean = identifier.replace(/^@/, "").trim();
  const lower = clean.toLowerCase();
  const botUser = findBotUserByIdentifier(clean);
  const canonical = botUser ? getCanonicalHandle(botUser) : clean;
  const backupId = botUser ? ensureFallbackIdentity(botUser) : null;

  let entry = db.poin.find(
    (p) =>
      p.username.toLowerCase() === lower ||
      p.username.toLowerCase() === canonical.toLowerCase() ||
      (p.backup_id && p.backup_id.toLowerCase() === lower) ||
      (botUser && p.chat_id === botUser.id),
  );
  if (!entry) {
    const info = cariInfoSantri(clean);
    entry = {
      username: canonical,
      backup_id: backupId || info.backupId,
      chat_id: botUser?.id || info.chatId,
      nama: namaOpt || info.nama || canonical,
      no_induk: noIndukOpt || info.noInduk || null,
      total_poin: 0,
      riwayat: [],
    };
    db.poin.push(entry);
  } else if (botUser) {
    entry.chat_id = botUser.id;
    entry.backup_id = backupId;
    if (botUser.username) entry.username = botUser.username;
  }

  entry.total_poin += jumlah;
  entry.riwayat.push({
    id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    poin: jumlah,
    alasan,
    dari,
    at: Date.now(),
  });
  saveDb();
  return { ok: true as const, total: entry.total_poin, entry, handle: entry.username };
}

function kurangiPoinInternal(identifier: string, jumlah: number, alasan: string, dari: string) {
  const db = getDb();
  const clean = identifier.replace(/^@/, "").trim();
  const lower = clean.toLowerCase();
  const botUser = findBotUserByIdentifier(clean);

  const entry = db.poin.find(
    (p) =>
      p.username.toLowerCase() === lower ||
      (p.backup_id && p.backup_id.toLowerCase() === lower) ||
      (botUser && p.chat_id === botUser.id),
  );
  if (!entry) return { ok: false as const, reason: `${clean} belum memiliki catatan poin.` };
  entry.total_poin = Math.max(0, entry.total_poin - jumlah);
  entry.riwayat.push({
    id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    poin: -jumlah,
    alasan,
    dari,
    at: Date.now(),
  });
  saveDb();
  return { ok: true as const, total: entry.total_poin, entry };
}

async function notifPoin(identifier: string, jumlah: number, alasan: string, total: number, dari: string, modeOverride?: NotifMode) {
  const db = getDb();
  const modeAktif = modeOverride || db.poinNotifMode[dari.toLowerCase()] || "user_dan_grup";
  if (modeAktif === "tidak") return;

  const user = findBotUserByIdentifier(identifier);
  const label = user ? (user.username ? `@${user.username}` : `${getUserDisplayName(user)} (${ensureFallbackIdentity(user)})`) : identifier;
  const sebelum = total - jumlah;
  const isPlus = jumlah > 0;
  const perubahan = isPlus ? `+${jumlah}` : `${jumlah}`;
  const judul = isPlus ? "Kamu dapat poin!" : "Poin kamu dikurangi";

  const pesan =
    `${isPlus ? "🟢" : "🔴"} <b>${judul}</b>\n` +
    `📝 <b>Alasan:</b> ${alasan}\n` +
    `👤 <b>Dari:</b> @${dari}\n` +
    `💰 <b>Sebelum:</b> ${sebelum} poin · <b>Perubahan:</b> ${perubahan} · <b>Sekarang:</b> ${total} poin` +
    (user && !user.username
      ? `\n\n💡 <i>Pasang @username Telegram kamu agar lebih mudah menukar poin dengan hadiah di bot.</i>`
      : "");

  if ((modeAktif === "user_saja" || modeAktif === "user_dan_grup") && user) {
    await dispatchTelegramMessage({
      chatId: user.id,
      targetLabel: label,
      type: "notif",
      text: pesan,
      userId: user.id,
    });
  }

  if (modeAktif === "grup_saja" || modeAktif === "user_dan_grup") {
    const grup = db.groups.find((g) => !user?.jurusan || g.jurusan === user.jurusan) || db.groups[0];
    if (grup) {
      await dispatchTelegramMessage({
        chatId: grup.id,
        targetLabel: grup.title,
        type: "notif",
        text: `${isPlus ? "🎉" : "⚠️"} <b>Update Poin Santri</b>\n${formatTelegramMention(user, label)}: <b>${perubahan} poin</b> (${alasan}) — Total: <b>${total}</b>`,
      });
    }
  }
}

function scoreToLetter(avg: number | null): string | null {
  if (avg === null || avg === undefined || isNaN(avg)) return null;
  if (avg >= 85) return "A";
  if (avg >= 80) return "A-";
  if (avg >= 75) return "B+";
  if (avg >= 70) return "B";
  if (avg >= 65) return "B-";
  if (avg >= 60) return "C+";
  if (avg >= 55) return "C";
  if (avg >= 50) return "C-";
  if (avg >= 40) return "D";
  return "E";
}

function getSantriHandle(s: { username?: string | null; backup_id?: string | null; chat_id?: number | null }) {
  if (s.username) return `@${s.username}`;
  if (s.backup_id) return s.backup_id;
  if (s.chat_id) return `ptk_${s.chat_id}`;
  return "belum tertaut";
}

function buildPersonalSantriStats(
  targetIdentifier: string,
  poinLeaderboard: Array<{
    rank: number;
    key: string;
    username: string | null;
    backup_id: string | null;
    nama: string;
    no_induk: string | null;
    total_poin: number;
  }>,
) {
  const db = getDb();
  const clean = targetIdentifier.replace(/^@/, "").trim().toLowerCase();
  const botUser = findBotUserByIdentifier(clean);

  const matchesSantri = (s: SantriNilai) => {
    if (botUser?.no_induk && s.no_induk === botUser.no_induk) return true;
    if (botUser?.id && s.chat_id === botUser.id) return true;
    if ((s.no_induk || "").toLowerCase() === clean) return true;
    if ((s.username || "").toLowerCase() === clean) return true;
    if ((s.backup_id || "").toLowerCase() === clean) return true;
    if (botUser?.username && (s.username || "").toLowerCase() === botUser.username.toLowerCase()) return true;
    if (botUser?.backup_id && (s.backup_id || "").toLowerCase() === botUser.backup_id.toLowerCase()) return true;
    return false;
  };

  let resolvedNama = botUser ? getUserDisplayName(botUser) : targetIdentifier;
  let resolvedNoInduk: string | null = botUser?.no_induk || null;
  let resolvedHandle = botUser ? getCanonicalHandle(botUser) : targetIdentifier;
  let resolvedKelas: string | null = null;

  const matkulEntries: Array<{
    matkul: string;
    dosen: string;
    kelas: string;
    rataRata: number | null;
    huruf: string | null;
    peringkat: number | null;
    totalPesertaKelas: number;
    classAverage: number | null;
    gapVsClass: number | null;
    strengths: Array<{ label: string; score: number; komentar: string }>;
    weaknesses: Array<{ label: string; score: number | null; komentar: string; reason: string }>;
    breakdown: Array<{
      key: string;
      label: string;
      score: number | null;
      classAvg: number | null;
      komentar: string;
      status: "bagus" | "cukup" | "kurang" | "kosong";
    }>;
  }> = [];

  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const [kelasKey, arr] of Object.entries(ko)) {
        if (!Array.isArray(arr)) continue;
        const found = arr.find(matchesSantri);
        if (!found) continue;

        resolvedNama = found.nama || resolvedNama;
        resolvedNoInduk = found.no_induk || resolvedNoInduk;
        resolvedKelas = kelasKey.toUpperCase();
        if (found.username) resolvedHandle = `@${found.username}`;
        else if (found.backup_id) resolvedHandle = found.backup_id;

        const classAvgs = arr
          .map((x) => x["rata-rata"])
          .filter((v): v is number => v !== null && v !== undefined && !isNaN(v));
        const classAverage = classAvgs.length
          ? +(classAvgs.reduce((a, b) => a + b, 0) / classAvgs.length).toFixed(1)
          : null;

        // Per-column class averages to detect missing assignments vs inactive columns
        const colScores = new Map<string, number[]>();
        for (const peer of arr) {
          for (const [pKey, pv] of Object.entries(peer.nilai_pertemuan || {})) {
            if (pv?.nilai !== null && pv?.nilai !== undefined && !isNaN(Number(pv.nilai))) {
              if (!colScores.has(pKey)) colScores.set(pKey, []);
              colScores.get(pKey)!.push(Number(pv.nilai));
            }
          }
        }

        const pKeys = Object.keys(found.nilai_pertemuan || {}).sort((a, b) => Number(a) - Number(b));
        const breakdown: Array<{
          key: string;
          label: string;
          score: number | null;
          classAvg: number | null;
          komentar: string;
          status: "bagus" | "cukup" | "kurang" | "kosong";
        }> = [];

        const scoredItems: Array<{ label: string; score: number; komentar: string }> = [];
        const weakItems: Array<{ label: string; score: number | null; komentar: string; reason: string }> = [];

        for (const pKey of pKeys) {
          const item = found.nilai_pertemuan[pKey];
          const val = item?.nilai !== null && item?.nilai !== undefined && !isNaN(Number(item.nilai))
            ? Number(item.nilai)
            : null;
          const kom = (item?.komentar || "").trim();
          const peerVals = colScores.get(pKey) || [];
          const colAvg = peerVals.length ? +(peerVals.reduce((a, b) => a + b, 0) / peerVals.length).toFixed(1) : null;

          const status: "bagus" | "cukup" | "kurang" | "kosong" =
            val === null ? "kosong" : val >= 80 ? "bagus" : val >= 65 ? "cukup" : "kurang";

          breakdown.push({
            key: `P${pKey}`,
            label: `P${pKey}`,
            score: val,
            classAvg: colAvg,
            komentar: kom,
            status,
          });

          if (val !== null) {
            scoredItems.push({ label: `Pertemuan ${pKey}`, score: val, komentar: kom });
            if (val < 70 || /kurang|salah|indikasi|telat|revisi/i.test(kom)) {
              weakItems.push({
                label: `Pertemuan ${pKey}`,
                score: val,
                komentar: kom,
                reason:
                  val === 0
                    ? "Nilai 0 (belum mengumpulkan / tidak lulus)"
                    : val < 70
                      ? `Di bawah target kelulusan (${val}/100)`
                      : `Catatan dosen: ${kom}`,
              });
            }
          } else if (peerVals.length >= Math.max(2, Math.floor(arr.length * 0.25))) {
            weakItems.push({
              label: `Pertemuan ${pKey}`,
              score: null,
              komentar: kom,
              reason: `Belum ada nilai padahal rata-rata kelas ${colAvg ?? "-"} (${peerVals.length} santri sudah dinilai)`,
            });
          }
        }

        const ujian = found.ujian || {};
        const mergedUjian: Record<string, number | null | undefined> = {
          ...ujian,
          uts_quiz: found.uts_quiz ?? ujian.uts_quiz,
          uts_praktik: found.uts_praktik ?? ujian.uts_praktik,
          uas_quiz: found.uas_quiz ?? ujian.uas_quiz,
          uas_praktik: found.uas_praktik ?? ujian.uas_praktik,
        };
        const defaultExamLabels: Record<string, string> = {
          uts_quiz: "UTS Quiz",
          uts_praktik: "UTS Praktik",
          uas_quiz: "UAS Quiz",
          uas_praktik: "UAS Praktik",
        };
        const orderedExamKeys = [
          "uts_quiz",
          "uts_praktik",
          "uas_quiz",
          "uas_praktik",
          ...Object.keys(mergedUjian).filter(
            (k) => !["uts_quiz", "uts_praktik", "uas_quiz", "uas_praktik"].includes(k),
          ),
        ];
        for (const key of orderedExamKeys) {
          const val = mergedUjian[key];
          if (val !== null && val !== undefined && !isNaN(Number(val))) {
            const label =
              m.ujian_labels?.[key] ||
              defaultExamLabels[key] ||
              key.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
            const num = Number(val);
            breakdown.push({
              key: label,
              label,
              score: num,
              classAvg: null,
              komentar: "",
              status: num >= 80 ? "bagus" : num >= 65 ? "cukup" : "kurang",
            });
            scoredItems.push({ label, score: num, komentar: "" });
            if (num < 70) {
              weakItems.push({
                label,
                score: num,
                komentar: "",
                reason: `Skor ujian ${num}/100 perlu ditingkatkan`,
              });
            }
          }
        }

        const strengths = [...scoredItems]
          .filter((x) => x.score >= 75)
          .sort((a, b) => b.score - a.score)
          .slice(0, 4);
        const weaknesses = [...weakItems]
          .sort((a, b) => (a.score ?? -1) - (b.score ?? -1))
          .slice(0, 5);

        const rata = found["rata-rata"] ?? null;
        const gapVsClass =
          rata !== null && classAverage !== null ? +(rata - classAverage).toFixed(1) : null;

        matkulEntries.push({
          matkul: m.matkul,
          dosen: m.dosen,
          kelas: kelasKey.toUpperCase(),
          rataRata: rata,
          huruf: found.huruf ?? scoreToLetter(rata),
          peringkat: found.peringkat ?? null,
          totalPesertaKelas: arr.length,
          classAverage,
          gapVsClass,
          strengths,
          weaknesses,
          breakdown,
        });
      }
    }
  }

  const poinMatch = poinLeaderboard.find(
    (p) =>
      (resolvedNoInduk && p.no_induk === resolvedNoInduk) ||
      (p.username && p.username.toLowerCase() === clean) ||
      (p.backup_id && p.backup_id.toLowerCase() === clean) ||
      p.key.toLowerCase() === clean,
  );

  const validAvgs = matkulEntries
    .map((e) => e.rataRata)
    .filter((v): v is number => v !== null && !isNaN(v));
  const overallRataRata = validAvgs.length
    ? +(validAvgs.reduce((a, b) => a + b, 0) / validAvgs.length).toFixed(1)
    : null;

  const sortedMatkuls = [...matkulEntries].sort((a, b) => (b.rataRata ?? -1) - (a.rataRata ?? -1));
  const bestMatkul = sortedMatkuls[0]
    ? {
        matkul: sortedMatkuls[0].matkul,
        rataRata: sortedMatkuls[0].rataRata,
        huruf: sortedMatkuls[0].huruf,
        gapVsClass: sortedMatkuls[0].gapVsClass,
      }
    : null;
  const weakestMatkul = sortedMatkuls.length > 1
    ? {
        matkul: sortedMatkuls[sortedMatkuls.length - 1].matkul,
        rataRata: sortedMatkuls[sortedMatkuls.length - 1].rataRata,
        huruf: sortedMatkuls[sortedMatkuls.length - 1].huruf,
        gapVsClass: sortedMatkuls[sortedMatkuls.length - 1].gapVsClass,
      }
    : bestMatkul;

  const strengthSummary: string[] = [];
  const weaknessSummary: string[] = [];

  for (const me of matkulEntries) {
    if (me.strengths.length) {
      const topLabels = me.strengths.slice(0, 3).map((s) => `${s.label} (${s.score})`).join(", ");
      const gapText =
        me.gapVsClass !== null && me.gapVsClass > 0
          ? ` — ${me.gapVsClass} poin di atas rata-rata kelas`
          : "";
      strengthSummary.push(`${me.matkul}: Unggul di ${topLabels}${gapText}.`);
    }
    if (me.weaknesses.length) {
      const lowLabels = me.weaknesses
        .slice(0, 3)
        .map((w) => `${w.label} (${w.score !== null ? w.score : "Belum diisi"})`)
        .join(", ");
      weaknessSummary.push(`${me.matkul}: Perlu perbaikan di ${lowLabels}.`);
    }
  }

  return {
    santri: {
      nama: resolvedNama,
      no_induk: resolvedNoInduk,
      handle: resolvedHandle,
      kelas: resolvedKelas,
      totalPoin: poinMatch?.total_poin ?? 0,
      poinRank: poinMatch?.rank ?? null,
      totalPoinParticipants: poinLeaderboard.length,
    },
    overallRataRata,
    overallHuruf: scoreToLetter(overallRataRata),
    bestMatkul,
    weakestMatkul,
    strengthSummary,
    weaknessSummary,
    matkuls: matkulEntries,
  };
}

function buildSandboxPersonalStats(
  db: ReturnType<typeof getDb>,
  user: NonNullable<AuthedRequest["adminUser"]>,
  totalPoinParticipants: number,
) {
  const sampleMatkuls = (db.nilai.length
    ? db.nilai.slice(0, 3)
    : [{ matkul: "Pengelolaan Database", dosen: "Dosen PeTIK", kelas: [] }]
  ).map((m, idx) => {
    const kelasKey = Object.keys((m.kelas || [])[0] || { ppw: [] })[0] || "ppw";
    const baseScores = idx === 0 ? [92, 88, 90, 85] : idx === 1 ? [80, 76, 84, 72] : [86, 82, 88, 79];
    const breakdown = baseScores.map((score, i) => ({
      key: String(i + 1),
      label: `P${i + 1}`,
      score,
      classAvg: 81,
      komentar: i === 0 ? "Contoh catatan sandbox (simulasi)" : "",
      status: (score >= 85 ? "bagus" : score >= 75 ? "cukup" : "kurang") as "bagus" | "cukup" | "kurang",
    }));
    const avg = +(baseScores.reduce((a, b) => a + b, 0) / baseScores.length).toFixed(1);
    return {
      matkul: m.matkul,
      dosen: m.dosen || "Dosen PeTIK",
      kelas: kelasKey.toUpperCase(),
      rataRata: avg,
      huruf: scoreToLetter(avg),
      peringkat: idx + 3,
      totalPesertaKelas: 15,
      classAverage: 81,
      gapVsClass: +(avg - 81).toFixed(1),
      strengths: [{ label: "P1", score: baseScores[0], komentar: "Simulasi keunggulan materi" }],
      weaknesses: baseScores[3] < 80 ? [{ label: "P4", score: baseScores[3], komentar: "", reason: "Simulasi latihan evaluasi" }] : [],
      breakdown,
    };
  });

  const sorted = [...sampleMatkuls].sort((a, b) => (b.rataRata ?? -1) - (a.rataRata ?? -1));
  const overallAvg = +(
    sampleMatkuls.reduce((acc, m) => acc + (m.rataRata ?? 0), 0) / sampleMatkuls.length
  ).toFixed(1);

  return {
    santri: {
      nama: `${user.displayName} (Sandbox)`,
      no_induk: user.noInduk || "SANDBOX-001",
      handle: user.username.startsWith("@") ? user.username : `@${user.username}`,
      kelas: sampleMatkuls[0]?.kelas || "PPW",
      totalPoin: 120,
      poinRank: null,
      totalPoinParticipants,
    },
    overallRataRata: overallAvg,
    overallHuruf: scoreToLetter(overallAvg),
    bestMatkul: sorted[0]
      ? {
          matkul: sorted[0].matkul,
          rataRata: sorted[0].rataRata,
          huruf: sorted[0].huruf,
          gapVsClass: sorted[0].gapVsClass,
        }
      : null,
    weakestMatkul: sorted[sorted.length - 1]
      ? {
          matkul: sorted[sorted.length - 1].matkul,
          rataRata: sorted[sorted.length - 1].rataRata,
          huruf: sorted[sorted.length - 1].huruf,
          gapVsClass: sorted[sorted.length - 1].gapVsClass,
        }
      : null,
    strengthSummary: [
      `${sampleMatkuls[0]?.matkul || "Matkul"}: Data simulasi sandbox — tidak tersimpan ke database santri.`,
    ],
    weaknessSummary: [],
    matkuls: sampleMatkuls,
  };
}

function normalizeIdentityText(raw?: string | null): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanIdentityHandle(raw?: string | null): string {
  return String(raw || "").replace(/^@/, "").trim().toLowerCase();
}

function doesSantriNilaiBelongToUser(
  s: SantriNilai,
  user: NonNullable<AuthedRequest["adminUser"]>,
  botUser?: ReturnType<typeof findBotUserByIdentifier>,
): boolean {
  const selfChatId = user.userId || botUser?.id || null;
  if (selfChatId && s.chat_id && s.chat_id === selfChatId) return true;

  const candidateNoInduks = new Set<string>();
  if (user.noInduk) candidateNoInduks.add(user.noInduk.trim().toLowerCase());
  if (botUser?.no_induk) candidateNoInduks.add(botUser.no_induk.trim().toLowerCase());
  const recordNoInduk = (s.no_induk || "").trim().toLowerCase();
  if (recordNoInduk && candidateNoInduks.has(recordNoInduk)) return true;

  const selfHandles = new Set<string>();
  for (const h of [user.username, user.backupId, botUser?.username, botUser?.backup_id]) {
    const cleaned = cleanIdentityHandle(h);
    if (cleaned) selfHandles.add(cleaned);
  }
  if (user.userId) {
    selfHandles.add(`ptk_${user.userId}`);
    selfHandles.add(`user_${user.userId}`);
  }
  const sUser = cleanIdentityHandle(s.username);
  const sBackup = cleanIdentityHandle(s.backup_id);
  if (sUser && selfHandles.has(sUser)) return true;
  if (sBackup && selfHandles.has(sBackup)) return true;

  const selfName = normalizeIdentityText(
    botUser ? getUserDisplayName(botUser) : user.displayName,
  );
  const recordName = normalizeIdentityText(s.nama);
  if (selfName && recordName && selfName === recordName) {
    if (candidateNoInduks.size > 0 && recordNoInduk && !candidateNoInduks.has(recordNoInduk)) {
      return false;
    }
    const primarySelfHandle = cleanIdentityHandle(user.username);
    if (primarySelfHandle && sUser && sUser !== primarySelfHandle && !selfHandles.has(sUser)) {
      return false;
    }
    return true;
  }

  return false;
}

function buildSandboxNilaiList(
  db: ReturnType<typeof getDb>,
  user: NonNullable<AuthedRequest["adminUser"]>,
) {
  const sourceMatkuls = db.nilai.length
    ? db.nilai.slice(0, 3)
    : [{ matkul: "Pengelolaan Database", dosen: "Dosen PeTIK", kelas: [], ujian_labels: undefined, bobot_nilai: undefined }];

  return sourceMatkuls.map((m, idx) => {
    const kelasKey = Object.keys((m.kelas || [])[0] || { ppw: [] })[0] || "ppw";
    const baseScores = idx === 0 ? [92, 88, 90, 85] : idx === 1 ? [80, 76, 84, 72] : [86, 82, 88, 79];
    const nilaiPertemuan: SantriNilai["nilai_pertemuan"] = {};
    baseScores.forEach((score, i) => {
      nilaiPertemuan[String(i + 1)] = {
        nilai: score,
        komentar: i === 0 ? "Contoh catatan sandbox (simulasi)" : "",
      };
    });
    const avg = +(baseScores.reduce((a, b) => a + b, 0) / baseScores.length).toFixed(1);
    const selfRow: SantriNilai = {
      no: 1,
      no_induk: user.noInduk || "SANDBOX-001",
      nama: `${user.displayName} (Sandbox)`,
      username: cleanIdentityHandle(user.username) || "santri_sandbox",
      backup_id: user.backupId || null,
      chat_id: user.userId || null,
      nilai_pertemuan: nilaiPertemuan,
      ujian: { uts_quiz: idx === 0 ? 89 : 82 },
      uts_quiz: idx === 0 ? 89 : 82,
      "rata-rata": avg,
      huruf: scoreToLetter(avg),
      peringkat: idx + 3,
    };
    return {
      matkul: m.matkul,
      dosen: m.dosen || "Dosen PeTIK",
      jumlah_pertemuan: 4,
      ujian_labels: { uts_quiz: "UTS Quiz" },
      bobot_nilai: m.bobot_nilai,
      kelas: [{ [kelasKey]: [selfRow] }],
    };
  });
}

export function createApiRouter() {
  const router = express.Router();

  const SANTRI_ALLOWED_GET = new Set([
    "/overview",
    "/nilai",
    "/poin",
    "/hadiah",
    "/klaim/feed",
    "/klaim/santri",
    "/kelompok",
    "/assesmen",
    "/jadwal",
  ]);

  router.use((req: AuthedRequest, res, next) => {
    if (!req.adminUser?.isPreviewMode && !req.adminUser?.isTesterSandbox) return next();
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (req.method === "POST" && req.path === "/errors/report-client") return next();
    return res.status(403).json({
      ok: false,
      message:
        "Mode Pratinjau / Sandbox bersifat baca-saja agar data santri dan nilai asli tidak ikut berubah. Kembali ke mode Super Admin untuk menyimpan perubahan.",
    });
  });

  router.use((req: AuthedRequest, res, next) => {
    if (!req.adminUser?.isSantri) return next();
    if (
      req.method === "POST" &&
      (req.path === "/errors/report-client" ||
        req.path === "/klaim/ajukan" ||
        /^\/klaim\/[^/]+\/batalkan$/.test(req.path))
    ) {
      return next();
    }
    if (req.method === "PUT" && /^\/klaim\/[^/]+\/skenario-saya$/.test(req.path)) {
      return next();
    }
    if (req.method === "GET" && (SANTRI_ALLOWED_GET.has(req.path) || req.path.startsWith("/klaim/bukti-file/"))) {
      return next();
    }
    return res.status(403).json({ ok: false, message: "Akses ditolak: fitur ini khusus Admin atau Dosen." });
  });

  /* ── 1. OVERVIEW, LEADERBOARD, SCORE ANALYTICS, LOGS & TELEGRAM OUTBOX ── */
  router.get("/overview", (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.adminUser!;
    const uname = user.username.toLowerCase();
    const requestedMatkul = typeof req.query.matkul === "string" ? req.query.matkul.trim() : "";
    const requestedSantri = typeof req.query.santri === "string" ? req.query.santri.trim() : "";

    const matkulStats = db.nilai.map((m) => {
      let totalSantri = 0;
      let sudahTautkan = 0;
      let nilaiTerisi = 0;
      let nilaiTotal = 0;
      for (const ko of m.kelas || []) {
        for (const arr of Object.values(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) {
            totalSantri++;
            if (s.username || s.chat_id || s.backup_id) sudahTautkan++;
            for (const v of Object.values(s.nilai_pertemuan || {})) {
              nilaiTotal++;
              if (v?.nilai !== null && v?.nilai !== undefined) nilaiTerisi++;
            }
          }
        }
      }
      return { matkul: m.matkul, dosen: m.dosen, totalSantri, sudahTautkan, nilaiTerisi, nilaiTotal };
    });

    // Leaderboard poin (for Admin, Dosen, and Santri/User)
    const poinLeaderboard = [...db.poin]
      .sort((a, b) => b.total_poin - a.total_poin)
      .map((p, idx) => {
        const isSelf =
          user.isSantri &&
          ((user.noInduk && p.no_induk === user.noInduk) ||
            p.username.toLowerCase() === uname ||
            (p.backup_id && p.backup_id.toLowerCase() === uname) ||
            (user.userId && p.chat_id === user.userId));
        return {
          rank: idx + 1,
          key: p.username,
          username: isFallbackHandle(p.username) ? null : p.username,
          backup_id: p.backup_id || (isFallbackHandle(p.username) ? p.username : null),
          nama: p.nama,
          no_induk: p.no_induk ?? null,
          total_poin: p.total_poin,
          riwayatCount: p.riwayat?.length || 0,
          isSelf: Boolean(isSelf),
        };
      });

    // Determine taught matkuls for Dosen/Admin
    const availableMatkuls = db.nilai.map((m) => m.matkul);
    const ampuFromConfig = db.matkulAmpu[uname] || [];
    const taughtSet = new Set<string>(ampuFromConfig);
    for (const m of db.nilai) {
      if (
        m.dosen &&
        (m.dosen.toLowerCase().includes(user.displayName.toLowerCase()) ||
          m.dosen.toLowerCase().includes(uname))
      ) {
        taughtSet.add(m.matkul);
      }
    }
    const taughtMatkuls = availableMatkuls.filter((mk) => taughtSet.has(mk));

    const defaultMatkul = user.isDosen
      ? taughtMatkuls[0] || availableMatkuls[0] || "__all__"
      : "__all__";
    const selectedMatkul =
      requestedMatkul === "__all__" || availableMatkuls.includes(requestedMatkul)
        ? requestedMatkul
        : defaultMatkul;

    const botUserForSantri = user.isSantri
      ? findBotUserByIdentifier(user.noInduk || user.username)
      : undefined;

    const matkulChampions = user.isSantri
      ? []
      : db.nilai.map((m) => {
      const allSantri: Array<{ s: SantriNilai; kelas: string }> = [];
      for (const ko of m.kelas || []) {
        for (const [kKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) allSantri.push({ s, kelas: kKey.toUpperCase() });
        }
      }
      const valid = allSantri
        .filter((x) => x.s["rata-rata"] !== null && x.s["rata-rata"] !== undefined)
        .sort((a, b) => (b.s["rata-rata"] ?? -1) - (a.s["rata-rata"] ?? -1));
      const top = valid[0];
      const classAverage = valid.length
        ? +(valid.reduce((acc, x) => acc + (x.s["rata-rata"] ?? 0), 0) / valid.length).toFixed(1)
        : null;
      return {
        matkul: m.matkul,
        dosen: m.dosen,
        isTaughtByUser: taughtSet.has(m.matkul),
        topSantriNama: top?.s.nama || "-",
        topHandle: top ? getSantriHandle(top.s) : "-",
        topRataRata: top?.s["rata-rata"] ?? null,
        topHuruf: top?.s.huruf || scoreToLetter(top?.s["rata-rata"] ?? null),
        classAverage,
        totalSantri: allSantri.length,
      };
    });

    type TopStudentRow = {
      rank: number;
      nama: string;
      no_induk: string;
      handle: string;
      kelas: string;
      matkulCount: number;
      matkulLabel: string;
      rataRata: number;
      huruf: string | null;
      nilaiTerisi: number;
      isSelf: boolean;
    };

    let topStudents: TopStudentRow[] = [];
    if (selectedMatkul === "__all__") {
      const aggMap = new Map<
        string,
        {
          nama: string;
          no_induk: string;
          handle: string;
          kelas: string;
          sum: number;
          count: number;
          terisi: number;
          isSelf: boolean;
          bestMatkul: string;
          bestVal: number;
        }
      >();
      for (const m of db.nilai) {
        for (const ko of m.kelas || []) {
          for (const [kKey, arr] of Object.entries(ko)) {
            if (!Array.isArray(arr)) continue;
            for (const s of arr) {
              if (s["rata-rata"] === null || s["rata-rata"] === undefined) continue;
              const idKey = (s.no_induk || s.nama).toLowerCase();
              const filled = Object.values(s.nilai_pertemuan || {}).filter(
                (v) => v?.nilai !== null && v?.nilai !== undefined,
              ).length;
              const isSelf = user.isSantri
                ? doesSantriNilaiBelongToUser(s, user, botUserForSantri)
                : false;
              const cur = aggMap.get(idKey) || {
                nama: s.nama,
                no_induk: s.no_induk,
                handle: getSantriHandle(s),
                kelas: kKey.toUpperCase(),
                sum: 0,
                count: 0,
                terisi: 0,
                isSelf,
                bestMatkul: m.matkul,
                bestVal: -1,
              };
              cur.sum += s["rata-rata"];
              cur.count += 1;
              cur.terisi += filled;
              if (s["rata-rata"] > cur.bestVal) {
                cur.bestVal = s["rata-rata"];
                cur.bestMatkul = m.matkul;
              }
              aggMap.set(idKey, cur);
            }
          }
        }
      }
      topStudents = [...aggMap.values()]
        .map((item) => {
          const avg = +(item.sum / item.count).toFixed(1);
          return {
            rank: 0,
            nama: item.nama,
            no_induk: item.no_induk,
            handle: item.handle,
            kelas: item.kelas,
            matkulCount: item.count,
            matkulLabel: `Terbaik: ${item.bestMatkul}`,
            rataRata: avg,
            huruf: scoreToLetter(avg),
            nilaiTerisi: item.terisi,
            isSelf: item.isSelf,
          };
        })
        .sort((a, b) => b.rataRata - a.rataRata || b.nilaiTerisi - a.nilaiTerisi)
        .map((row, idx) => ({ ...row, rank: idx + 1 }));
    } else {
      const targetMatkul = db.nilai.find((m) => m.matkul === selectedMatkul);
      const rows: TopStudentRow[] = [];
      for (const ko of targetMatkul?.kelas || []) {
        for (const [kKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) {
            if (s["rata-rata"] === null || s["rata-rata"] === undefined) continue;
            const filled = Object.values(s.nilai_pertemuan || {}).filter(
              (v) => v?.nilai !== null && v?.nilai !== undefined,
            ).length;
            const isSelf = user.isSantri
              ? doesSantriNilaiBelongToUser(s, user, botUserForSantri)
              : false;
            rows.push({
              rank: 0,
              nama: s.nama,
              no_induk: s.no_induk,
              handle: getSantriHandle(s),
              kelas: kKey.toUpperCase(),
              matkulCount: 1,
              matkulLabel: targetMatkul?.matkul || selectedMatkul,
              rataRata: s["rata-rata"],
              huruf: s.huruf || scoreToLetter(s["rata-rata"]),
              nilaiTerisi: filled,
              isSelf,
            });
          }
        }
      }
      topStudents = rows
        .sort((a, b) => b.rataRata - a.rataRata || b.nilaiTerisi - a.nilaiTerisi)
        .map((row, idx) => ({ ...row, rank: idx + 1 }));
    }

    if (user.isSantri) {
      topStudents = topStudents.filter((row) => row.isSelf);
    }

    const santriDirectory = !user.isSantri
      ? getDaftarSantriGabungan()
          .filter((s) => s.no_induk)
          .map((s) => ({ key: s.no_induk || s.key, nama: s.nama, no_induk: s.no_induk }))
      : [];

    const personalTarget = user.isSantri
      ? user.noInduk || user.username
      : requestedSantri || "";
    let personalStats = personalTarget
      ? buildPersonalSantriStats(personalTarget, poinLeaderboard)
      : null;
    if (
      user.isSantri &&
      (user.isTesterSandbox || (user.isPreviewMode && user.previewTargetKey === "sandbox")) &&
      (!personalStats || personalStats.matkuls.length === 0)
    ) {
      personalStats = buildSandboxPersonalStats(db, user, poinLeaderboard.length);
    }

    const tanpaUsernameUsers = db.users.filter((u) => !u.username);
    const errStore = !user.isSantri ? readErrorStore() : { errors: [] };
    const aiStore = !user.isSantri ? readAiAgentStore() : { runs: [], approvals: [] };
    const openErrors = errStore.errors.filter((e) => !e.resolved);

    res.json({
      ok: true,
      role: user.level,
      liveTelegramConfigured: isLiveTelegramConfigured(),
      users: {
        total: db.users.length,
        username: db.users.filter((u) => u.username).length,
        tanpaUsername: tanpaUsernameUsers.length,
        reminderAktif: tanpaUsernameUsers.filter((u) => u.usernameReminder?.enabled !== false).length,
        reminderDismissed: tanpaUsernameUsers.filter((u) => u.usernameReminder?.enabled === false).length,
        jurusan: db.users.filter((u) => u.jurusan).length,
        kota: db.users.filter((u) => u.city).length,
      },
      groups: db.groups.length,
      matkulStats: user.isSantri ? [] : matkulStats,
      pendingKlaim: db.klaim.filter((k) => k.status === "pending").length,
      ajarTerbuka: db.ajar.filter((a) => a.status === "menunggu_konfirmasi" || a.status === "menunggu_keputusan").length,
      presensiAktif: db.presensi.find((p) => !p.ditutup) || null,
      kelompokAktif: db.kelompok.length,
      assesmenAktif: db.assesmen.filter((a) => a.status === "aktif").length,
      broadcastQueue: db.broadcastQueue.length,
      poinLeaderboard,
      scoreBoard: {
        selectedMatkul,
        defaultMatkul,
        taughtMatkuls: user.isSantri ? [] : taughtMatkuls,
        availableMatkuls: user.isSantri ? [] : availableMatkuls,
        matkulChampions,
        topStudents,
      },
      personalStats,
      santriDirectory,
      errorSummary: !user.isSantri
        ? {
            openCount: openErrors.length,
            criticalCount: openErrors.filter((e) => e.severity === "critical").length,
            pendingApprovalsCount: aiStore.approvals.filter((a) => a.status === "pending").length,
          }
        : null,
      recentKlaimNotifs: [...db.klaim]
        .filter((k) => k.status === "disetujui")
        .sort((a, b) => (b.diproseAt || b.at) - (a.diproseAt || a.at))
        .slice(0, 12),
      logs: user.isSantri ? [] : db.logs.slice(-40).reverse(),
      outbox: user.isSantri ? [] : db.outbox.slice(0, 20),
    });
  });

  router.get("/logs", (req, res) => {
    const db = getDb();
    const type = String(req.query.type || "").trim().toUpperCase();
    const limit = Math.min(Number(req.query.limit) || 100, 300);
    const filtered = type ? db.logs.filter((l) => l.includes(`[${type}]`)) : db.logs;
    res.json({ ok: true, lines: filtered.slice(-limit).reverse() });
  });

  router.get("/outbox", (_req, res) => {
    const db = getDb();
    res.json({ ok: true, liveTelegramConfigured: isLiveTelegramConfigured(), messages: db.outbox });
  });

  /* ── 2. AKADEMIK, NILAI & MATKULKU ── */
  router.get("/nilai", (req: AuthedRequest, res) => {
    const user = req.adminUser!;
    if (!user.isPreviewMode && !user.isTesterSandbox) {
      syncNilaiUsernamesFromUsers({ save: true });
    }
    const db = getDb();
    const uname = user.username.toLowerCase();

    if (user.isSantri) {
      const botUser = findBotUserByIdentifier(user.noInduk || user.username);
      let santriData = db.nilai
        .map((m) => {
          const filteredKelas: Record<string, SantriNilai[]>[] = [];
          for (const ko of m.kelas || []) {
            for (const [kKey, arr] of Object.entries(ko)) {
              if (!Array.isArray(arr)) continue;
              const mine = arr.filter((s) => doesSantriNilaiBelongToUser(s, user, botUser));
              if (mine.length > 0) {
                filteredKelas.push({ [kKey]: mine });
              }
            }
          }
          if (filteredKelas.length === 0) return null;
          return {
            matkul: m.matkul,
            dosen: m.dosen,
            jumlah_pertemuan: m.jumlah_pertemuan,
            ujian_labels: m.ujian_labels,
            bobot_nilai: m.bobot_nilai,
            kelas: filteredKelas,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const isSandboxSession =
        user.isTesterSandbox || (user.isPreviewMode && user.previewTargetKey === "sandbox");
      if (santriData.length === 0 && isSandboxSession) {
        santriData = buildSandboxNilaiList(db, user);
      }

      const kelasTersedia = [
        ...new Set(
          santriData.flatMap((m) =>
            m.kelas.flatMap((ko) => Object.keys(ko).filter((k) => Array.isArray(ko[k]) && ko[k].length > 0)),
          ),
        ),
      ];

      return res.json({
        ok: true,
        data: santriData,
        kelasTersedia,
        matkulAmpu: [],
        semuaMapel: [],
        santriSelfOnly: true,
      });
    }

    const kelasTersedia = [...new Set(["ppw", "ppm", "psj", ...getKelasTersedia()])];
    res.json({
      ok: true,
      data: db.nilai,
      kelasTersedia,
      matkulAmpu: db.matkulAmpu[uname] || [],
      semuaMapel: getAllMapelCatalog(db),
      santriSelfOnly: false,
    });
  });

  router.get("/nilai/template-csv", (req: AuthedRequest, res) => {
    const db = getDb();
    const kelasKey = String(req.query.kelas || "ppw").trim().toLowerCase() || "ppw";
    const matkulRaw = String(req.query.matkul || "").trim();
    const roster = getRosterSantriForKelas(db, kelasKey);

    const existingMatkul = matkulRaw
      ? db.nilai.find((x) => x.matkul.toLowerCase() === matkulRaw.toLowerCase())
      : undefined;
    const existingArr = existingMatkul?.kelas.find((ko) => Array.isArray(ko[kelasKey]))?.[kelasKey];

    const header = "no,no_induk,nama,username,P1,P2,P3,uts_quiz,uts_praktik,uas_quiz,uas_praktik,komentar";
    const lines = [header];

    if (existingArr && existingArr.length > 0) {
      for (const s of existingArr) {
        const p1 = s.nilai_pertemuan?.["1"]?.nilai ?? "";
        const p2 = s.nilai_pertemuan?.["2"]?.nilai ?? "";
        const p3 = s.nilai_pertemuan?.["3"]?.nilai ?? "";
        const uq = s.uts_quiz ?? s.ujian?.uts_quiz ?? "";
        const up = s.uts_praktik ?? s.ujian?.uts_praktik ?? "";
        const aq = s.uas_quiz ?? s.ujian?.uas_quiz ?? "";
        const ap = s.uas_praktik ?? s.ujian?.uas_praktik ?? "";
        const k1 = s.nilai_pertemuan?.["1"]?.komentar || "";
        lines.push(
          [s.no, s.no_induk, s.nama, s.username || "", p1, p2, p3, uq, up, aq, ap, k1]
            .map(escapeCsvCell)
            .join(","),
        );
      }
    } else if (roster.length > 0) {
      for (const s of roster) {
        lines.push(
          [s.no, s.no_induk, s.nama, s.username || "", "", "", "", "", "", "", "", ""]
            .map(escapeCsvCell)
            .join(","),
        );
      }
    } else {
      lines.push("1,20260101,Ahmad Fauzan,ahmadfauzan,88,90,92,85,90,,,Catatan opsional");
      lines.push("2,20260102,Bima Pratama,bimapratama,84,86,88,82,85,,,");
    }

    const slugMatkul = (matkulRaw || "nilai")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    res.json({
      ok: true,
      filename: `template_${slugMatkul || "nilai"}_${kelasKey}.csv`,
      csv: lines.join("\n"),
      santriCount: existingArr?.length || roster.length,
    });
  });

  router.post("/nilai/init-matkul", (req: AuthedRequest, res) => {
    const { matkul, kelasKey, dosen, pertemuanCount } = req.body || {};
    const targetMatkul = String(matkul || "").trim();
    const targetKelas = String(kelasKey || "").trim().toLowerCase();
    if (!targetMatkul || !targetKelas) {
      return res.status(400).json({ ok: false, message: "Mata kuliah dan kelas wajib dipilih." });
    }

    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, targetMatkul)) {
      return res.status(403).json({
        ok: false,
        message: "Anda hanya dapat menginisialisasi mata kuliah yang Anda ampu (/matkulku).",
      });
    }

    const pTotal = Math.max(1, Math.min(16, Number(pertemuanCount) || 3));
    const roster = getRosterSantriForKelas(db, targetKelas);
    if (!roster.length) {
      return res.status(400).json({
        ok: false,
        message: `Belum ada data roster santri untuk kelas ${targetKelas.toUpperCase()}. Gunakan Import CSV untuk menambahkan santri baru.`,
      });
    }

    let m = db.nilai.find((x) => x.matkul.toLowerCase() === targetMatkul.toLowerCase());
    if (!m) {
      m = {
        matkul: targetMatkul,
        dosen: resolveDosenDisplayName(db, req.adminUser!, dosen),
        jumlah_pertemuan: pTotal,
        kelas: [],
      };
      db.nilai.push(m);
    }

    const existingKelas = m.kelas.find((ko) => Array.isArray(ko[targetKelas]));
    if (existingKelas && existingKelas[targetKelas].length > 0) {
      return res.status(409).json({
        ok: false,
        message: `${m.matkul} kelas ${targetKelas.toUpperCase()} sudah memiliki ${existingKelas[targetKelas].length} data santri.`,
      });
    }

    const initialPertemuan: SantriNilai["nilai_pertemuan"] = {};
    for (let i = 1; i <= pTotal; i++) {
      initialPertemuan[String(i)] = { nilai: null, komentar: "" };
    }

    const newRows: SantriNilai[] = roster.map((r) => ({
      no: r.no,
      no_induk: r.no_induk,
      nama: r.nama,
      username: r.username,
      backup_id: r.backup_id,
      chat_id: r.chat_id,
      nilai_pertemuan: JSON.parse(JSON.stringify(initialPertemuan)),
      ujian: { uts_quiz: null, uts_praktik: null, uas_quiz: null },
      uts_quiz: null,
      uts_praktik: null,
      uas_quiz: null,
      uas_praktik: null,
      "rata-rata": null,
      huruf: null,
      peringkat: null,
    }));

    if (existingKelas) {
      existingKelas[targetKelas] = newRows;
    } else {
      m.kelas.push({ [targetKelas]: newRows });
    }

    syncSnapshotForMatkulKelas(db, m.matkul, targetKelas);
    saveDb();
    writeLog(
      "NILAI_INIT_MATKUL",
      `@${req.adminUser!.username} menginisialisasi roster ${m.matkul} (${targetKelas.toUpperCase()}): ${newRows.length} santri`,
    );
    res.json({
      ok: true,
      matkul: m.matkul,
      kelasKey: targetKelas,
      santriCount: newRows.length,
      message: `Roster ${m.matkul} (${targetKelas.toUpperCase()}) siap dengan ${newRows.length} santri.`,
    });
  });

  router.post("/nilai/ubah", async (req: AuthedRequest, res) => {
    const { matkul, kelasKey, no_induk, no, pertemuan, nilai, komentar, kirimNotif } = req.body || {};
    const numNilai = Number(nilai);
    if (!matkul || !kelasKey || !pertemuan || isNaN(numNilai) || numNilai < 0 || numNilai > 100) {
      return res.status(400).json({ ok: false, message: "Nilai harus di antara 0–100." });
    }
    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, String(matkul))) {
      return res.status(403).json({
        ok: false,
        message: "Anda hanya dapat mengubah nilai mata kuliah yang Anda ampu (/matkulku).",
      });
    }
    const m = db.nilai.find((x) => x.matkul === matkul);
    let santri: SantriNilai | undefined;
    for (const ko of m?.kelas || []) {
      const arr = ko[kelasKey];
      if (!Array.isArray(arr)) continue;
      santri = arr.find((s) => (no_induk ? s.no_induk === no_induk : s.no === Number(no)));
      if (santri) break;
    }
    if (!santri) return res.status(404).json({ ok: false, message: "Santri tidak ditemukan." });

    const pKey = String(pertemuan);
    if (!santri.nilai_pertemuan) santri.nilai_pertemuan = {};
    const lama = santri.nilai_pertemuan[pKey]?.nilai ?? null;
    santri.nilai_pertemuan[pKey] = { nilai: numNilai, komentar: String(komentar ?? "") };
    recalcAllNilai(db.nilai);

    if (!kirimNotif) {
      const sm = db.snapshotNilai.find((x) => x.matkul === matkul);
      for (const ko of sm?.kelas || []) {
        const arr = ko[kelasKey];
        if (!Array.isArray(arr)) continue;
        const ss = arr.find((x) => (no_induk ? x.no_induk === no_induk : x.no === Number(no)));
        if (ss) {
          ss.nilai_pertemuan[pKey] = { nilai: numNilai, komentar: String(komentar ?? "") };
          break;
        }
      }
    } else {
      const user = findUserForSantri(santri);
      if (user) {
        await dispatchTelegramMessage({
          chatId: user.id,
          targetLabel: user.username ? `@${user.username}` : `${santri.nama} (${ensureFallbackIdentity(user)})`,
          type: "notif",
          text:
            `📚 <b>Pembaruan Nilai ${matkul}</b>\n\n` +
            `Pertemuan <b>P${pKey}</b>: ${lama ?? "—"} → <b>${numNilai}</b>\n` +
            (komentar ? `💬 Catatan: <i>${komentar}</i>\n` : "") +
            `📊 Rata-rata saat ini: <b>${santri["rata-rata"] ?? "-"} (${santri.huruf ?? "-"})</b>`,
          userId: user.id,
        });
      }
    }

    saveDb();
    writeLog(
      "NILAI_UBAH",
      `@${req.adminUser!.username} → ${santri.nama} | ${matkul} ${kelasKey.toUpperCase()} P${pKey}: ${lama ?? "—"} → ${numNilai}`,
    );
    res.json({ ok: true, message: `Nilai P${pKey} ${santri.nama} disimpan (${lama ?? "—"} → ${numNilai}).` });
  });

  router.post("/nilai/ubah-ujian", async (req: AuthedRequest, res) => {
    const { matkul, kelasKey, no_induk, no, examKey, examLabel, nilai, kirimNotif } = req.body || {};
    const cleanTargetMatkul = String(matkul || "").trim();
    const cleanTargetKelas = String(kelasKey || "").trim().toLowerCase();
    const cleanLabel = String(examLabel || "").trim();
    const rawKey = String(examKey || cleanLabel || "")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");

    if (!cleanTargetMatkul || !cleanTargetKelas || !rawKey) {
      return res.status(400).json({ ok: false, message: "Mata kuliah, kelas, dan nama komponen ujian wajib diisi." });
    }

    const rawVal = nilai === null || nilai === undefined ? "" : String(nilai).trim();
    let parsedNilai: number | null = null;
    if (rawVal !== "" && rawVal !== "-") {
      const n = Number(rawVal);
      if (isNaN(n) || n < 0 || n > 100) {
        return res.status(400).json({ ok: false, message: "Nilai ujian harus di antara 0–100 (atau kosongkan untuk menghapus)." });
      }
      parsedNilai = n;
    }

    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, cleanTargetMatkul)) {
      return res.status(403).json({
        ok: false,
        message: "Anda hanya dapat mengubah nilai mata kuliah yang Anda ampu (/matkulku).",
      });
    }

    const m = db.nilai.find((x) => x.matkul.toLowerCase() === cleanTargetMatkul.toLowerCase());
    let santri: SantriNilai | undefined;
    for (const ko of m?.kelas || []) {
      const arr = ko[cleanTargetKelas];
      if (!Array.isArray(arr)) continue;
      santri = arr.find((s) => (no_induk ? s.no_induk === no_induk : s.no === Number(no)));
      if (santri) break;
    }
    if (!m || !santri) return res.status(404).json({ ok: false, message: "Santri tidak ditemukan." });

    const defaultExamLabels: Record<string, string> = {
      uts_quiz: "UTS Quiz",
      uts_praktik: "UTS Praktik",
      uas_quiz: "UAS Quiz",
      uas_praktik: "UAS Praktik",
    };
    const finalLabel = cleanLabel || m.ujian_labels?.[rawKey] || defaultExamLabels[rawKey] || rawKey;

    if (!santri.ujian) santri.ujian = {};
    const lama =
      santri.ujian[rawKey] ??
      (rawKey === "uts_quiz"
        ? santri.uts_quiz
        : rawKey === "uts_praktik"
          ? santri.uts_praktik
          : rawKey === "uas_quiz"
            ? santri.uas_quiz
            : rawKey === "uas_praktik"
              ? santri.uas_praktik
              : null) ??
      null;

    santri.ujian[rawKey] = parsedNilai;
    if (rawKey === "uts_quiz") santri.uts_quiz = parsedNilai;
    else if (rawKey === "uts_praktik") santri.uts_praktik = parsedNilai;
    else if (rawKey === "uas_quiz") santri.uas_quiz = parsedNilai;
    else if (rawKey === "uas_praktik") santri.uas_praktik = parsedNilai;

    m.ujian_labels = { ...(m.ujian_labels || {}), [rawKey]: finalLabel };
    recalcAllNilai(db.nilai);

    if (!kirimNotif) {
      syncSnapshotForMatkulKelas(db, m.matkul, cleanTargetKelas);
    } else if (parsedNilai !== null) {
      const user = findUserForSantri(santri);
      if (user) {
        await dispatchTelegramMessage({
          chatId: user.id,
          targetLabel: user.username ? `@${user.username}` : `${santri.nama} (${ensureFallbackIdentity(user)})`,
          type: "notif",
          text:
            `📚 <b>Pembaruan Nilai ${m.matkul}</b>\n\n` +
            `<b>${finalLabel}</b>: ${lama ?? "—"} → <b>${parsedNilai}</b>\n` +
            `📊 Rata-rata saat ini: <b>${santri["rata-rata"] ?? "-"} (${santri.huruf ?? "-"})</b>`,
          userId: user.id,
        });
      }
    }

    saveDb();
    writeLog(
      "NILAI_UBAH_UJIAN",
      `@${req.adminUser!.username} → ${santri.nama} | ${m.matkul} ${cleanTargetKelas.toUpperCase()} ${finalLabel}: ${lama ?? "—"} → ${parsedNilai ?? "—"}`,
    );
    res.json({
      ok: true,
      message: `Nilai ${finalLabel} ${santri.nama} disimpan (${lama ?? "—"} → ${parsedNilai ?? "—"}).`,
    });
  });

  router.post("/nilai/bobot", (req: AuthedRequest, res) => {
    const { matkul, bobot } = req.body || {};
    const cleanTargetMatkul = String(matkul || "").trim();
    if (!cleanTargetMatkul) {
      return res.status(400).json({ ok: false, message: "Mata kuliah wajib dipilih." });
    }

    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, cleanTargetMatkul)) {
      return res.status(403).json({
        ok: false,
        message: "Anda hanya dapat mengatur rumus nilai untuk mata kuliah yang Anda ampu (/matkulku).",
      });
    }

    const raw = (bobot || {}) as Partial<BobotNilaiMatkul>;
    const mode =
      raw.mode === "tugas_dan_ujian_avg" || raw.mode === "per_komponen"
        ? raw.mode
        : "rata_rata_semua";

    let nextBobot: BobotNilaiMatkul | undefined;
    if (mode !== "rata_rata_semua") {
      const tugasPersen = Number(raw.tugasPersen);
      if (isNaN(tugasPersen) || tugasPersen < 0 || tugasPersen > 100) {
        return res.status(400).json({ ok: false, message: "Bobot tugas harus berupa angka 0–100%." });
      }
      const desimalNum = Number(raw.desimal ?? 2);
      const desimal = !isNaN(desimalNum) ? Math.max(0, Math.min(2, Math.round(desimalNum))) : 2;
      const bulatkanTugas = Boolean(raw.bulatkanTugas);
      const kosongSebagaiNol = Boolean(raw.kosongSebagaiNol);

      if (mode === "tugas_dan_ujian_avg") {
        const ujianAvgPersen = Number(raw.ujianAvgPersen);
        if (isNaN(ujianAvgPersen) || ujianAvgPersen < 0 || ujianAvgPersen > 100) {
          return res.status(400).json({ ok: false, message: "Bobot rata-rata ujian harus berupa angka 0–100%." });
        }
        const total = tugasPersen + ujianAvgPersen;
        if (total <= 0 || total > 100.5) {
          return res.status(400).json({ ok: false, message: "Total bobot tugas + rata-rata ujian harus di antara 1% dan 100%." });
        }
        nextBobot = {
          mode,
          tugasPersen,
          ujianAvgPersen,
          ...(bulatkanTugas ? { bulatkanTugas: true } : {}),
          desimal,
          ...(kosongSebagaiNol ? { kosongSebagaiNol: true } : {}),
        };
      } else {
        const komponenEntries = Object.entries(raw.komponenUjianPersen || {})
          .map(([k, v]) => [String(k).trim(), Number(v)] as const)
          .filter(([k, v]) => Boolean(k) && !isNaN(v) && v >= 0 && v <= 100);
        const komponenUjianPersen = Object.fromEntries(komponenEntries);
        const ujianSum = komponenEntries.reduce((s, [, v]) => s + v, 0);
        const total = tugasPersen + ujianSum;
        if (total <= 0 || total > 100.5) {
          return res.status(400).json({
            ok: false,
            message: "Total bobot tugas + komponen ujian harus di antara 1% dan 100%.",
          });
        }
        nextBobot = {
          mode,
          tugasPersen,
          komponenUjianPersen,
          ...(bulatkanTugas ? { bulatkanTugas: true } : {}),
          desimal,
          ...(kosongSebagaiNol ? { kosongSebagaiNol: true } : {}),
        };
      }
    }

    let m = db.nilai.find((x) => x.matkul.toLowerCase() === cleanTargetMatkul.toLowerCase());
    if (!m) {
      m = {
        matkul: cleanTargetMatkul,
        dosen: req.adminUser!.displayName || `@${req.adminUser!.username}`,
        kelas: [],
      };
      db.nilai.push(m);
    }

    if (nextBobot) {
      m.bobot_nilai = nextBobot;
    } else {
      delete m.bobot_nilai;
    }

    recalcAllNilai(db.nilai);
    for (const ko of m.kelas) {
      for (const kKey of Object.keys(ko)) {
        if (Array.isArray(ko[kKey])) {
          syncSnapshotForMatkulKelas(db, m.matkul, kKey);
        }
      }
    }

    saveDb();
    const summaryLabel = !nextBobot
      ? "Rata-rata sederhana"
      : nextBobot.mode === "tugas_dan_ujian_avg"
        ? `Tugas ${nextBobot.tugasPersen}% + Rata-rata Ujian ${nextBobot.ujianAvgPersen ?? 0}%`
        : `Tugas ${nextBobot.tugasPersen}% + ${Object.entries(nextBobot.komponenUjianPersen || {})
            .map(([k, v]) => `${m?.ujian_labels?.[k] || k} ${v}%`)
            .join(" + ")}`;

    writeLog(
      "NILAI_BOBOT",
      `@${req.adminUser!.username} mengatur rumus nilai ${m.matkul}: ${summaryLabel}`,
    );

    res.json({
      ok: true,
      bobot_nilai: m.bobot_nilai || null,
      message: `Rumus nilai ${m.matkul} disimpan (${summaryLabel}) dan peringkat diperbarui.`,
    });
  });

  router.post("/nilai/komentar-massal", async (req: AuthedRequest, res) => {
    const {
      matkul,
      kelasKey,
      pertemuan,
      komentar,
      timpaSemua,
      targetNoInduk,
      mode,
      kirimNotif,
    } = req.body || {};
    if (!matkul || !kelasKey || !pertemuan) {
      return res.status(400).json({ ok: false, message: "Matkul, kelas, dan pertemuan wajib dipilih." });
    }
    const db = getDb();
    const m = db.nilai.find((x) => x.matkul === matkul);
    let arr: SantriNilai[] | null = null;
    for (const ko of m?.kelas || []) {
      if (Array.isArray(ko[kelasKey])) {
        arr = ko[kelasKey];
        break;
      }
    }
    if (!arr) return res.status(404).json({ ok: false, message: "Kelas tidak ditemukan." });

    const targetSet =
      Array.isArray(targetNoInduk) && targetNoInduk.length > 0
        ? new Set(targetNoInduk.map((x) => String(x)))
        : null;
    const effectiveMode: "timpa" | "kosong_saja" | "append" =
      mode === "append" || mode === "timpa" || mode === "kosong_saja"
        ? mode
        : timpaSemua
          ? "timpa"
          : "kosong_saja";

    let ditimpa = 0;
    let dilewati = 0;
    const pKey = String(pertemuan);
    const teksBaru = String(komentar || "").trim();

    for (const s of arr) {
      if (targetSet && !targetSet.has(s.no_induk)) {
        continue;
      }
      if (!s.nilai_pertemuan) s.nilai_pertemuan = {};
      if (!s.nilai_pertemuan[pKey]) {
        s.nilai_pertemuan[pKey] = { nilai: null, komentar: "" };
      }
      const pt = s.nilai_pertemuan[pKey];
      const existingComment = (pt.komentar || "").trim();

      if (effectiveMode === "kosong_saja" && existingComment) {
        dilewati++;
        continue;
      }

      if (effectiveMode === "append" && existingComment && teksBaru) {
        pt.komentar = `${existingComment}; ${teksBaru}`;
      } else {
        pt.komentar = teksBaru;
      }
      ditimpa++;

      if (kirimNotif && teksBaru) {
        const user = findUserForSantri(s);
        if (user) {
          await dispatchTelegramMessage({
            chatId: user.id,
            targetLabel: user.username ? `@${user.username}` : `${s.nama} (${ensureFallbackIdentity(user)})`,
            type: "notif",
            text: `💬 <b>Catatan Dosen (${matkul} — P${pKey})</b>\n\n${pt.komentar}`,
            userId: user.id,
          });
        }
      }
    }

    saveDb();
    writeLog(
      "KOMENTAR_MASSAL",
      `@${req.adminUser!.username} → ${matkul} ${kelasKey.toUpperCase()} P${pKey}: ${ditimpa} santri (${effectiveMode})`,
    );
    res.json({ ok: true, ditimpa, dilewati });
  });

  router.post("/nilai/cek-notif", async (req: AuthedRequest, res) => {
    const db = getDb();
    let changes = 0;
    let notified = 0;

    for (const m of db.nilai) {
      const snapM = db.snapshotNilai.find((x) => x.matkul === m.matkul);
      for (const ko of m.kelas || []) {
        for (const [kelasKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          const snapArr = snapM?.kelas.find((sk) => Array.isArray(sk[kelasKey]))?.[kelasKey] || [];
          for (const s of arr) {
            const snapS = snapArr.find((x) => x.no_induk === s.no_induk);
            const diffList: string[] = [];
            for (const [pKey, val] of Object.entries(s.nilai_pertemuan || {})) {
              const oldVal = snapS?.nilai_pertemuan?.[pKey]?.nilai ?? null;
              if (val.nilai !== null && val.nilai !== oldVal) {
                diffList.push(`P${pKey}: ${oldVal ?? "—"} → <b>${val.nilai}</b>`);
              }
            }
            if (diffList.length > 0) {
              changes += diffList.length;
              const u = findUserForSantri(s);
              if (u) {
                await dispatchTelegramMessage({
                  chatId: u.id,
                  targetLabel: u.username ? `@${u.username}` : `${s.nama} (${ensureFallbackIdentity(u)})`,
                  type: "notif",
                  text: `🔔 <b>Update Nilai ${m.matkul}</b>\n${diffList.join("\n")}\n\nRata-rata terbaru: <b>${s["rata-rata"] ?? "-"}</b>`,
                  userId: u.id,
                });
                notified++;
              }
            }
          }
        }
      }
    }

    db.snapshotNilai = JSON.parse(JSON.stringify(db.nilai));
    saveDb();
    writeLog("CEK_NILAI", `@${req.adminUser!.username} menjalankan cek nilai baru (${changes} perubahan, ${notified} notif)`);
    res.json({ ok: true, changes, notified });
  });

  router.get("/matkulku", (req: AuthedRequest, res) => {
    const db = getDb();
    const uname = req.adminUser!.username.toLowerCase();
    res.json({ ok: true, semuaMapel: getAllMapelCatalog(db), ampu: db.matkulAmpu[uname] || [] });
  });

  router.post("/matkulku", (req: AuthedRequest, res) => {
    const db = getDb();
    const uname = req.adminUser!.username.toLowerCase();
    const { action, matkul } = req.body || {};
    const cur = db.matkulAmpu[uname] || [];
    if (action === "tambah" && matkul && !cur.includes(matkul)) {
      db.matkulAmpu[uname] = [...cur, matkul];
    } else if (action === "hapus" && matkul) {
      db.matkulAmpu[uname] = cur.filter((x) => x !== matkul);
    }
    saveDb();
    res.json({ ok: true, ampu: db.matkulAmpu[uname] || [] });
  });

  /* ── 3. POIN, LEADERBOARD & HADIAH ── */
  router.get("/poin", (req: AuthedRequest, res) => {
    const db = getDb();
    const leaderboard = [...db.poin].sort((a, b) => b.total_poin - a.total_poin);
    const uname = req.adminUser!.username.toLowerCase();
    res.json({
      ok: true,
      leaderboard,
      daftarSantri: getDaftarSantriGabungan(),
      notifMode: db.poinNotifMode[uname] || "user_dan_grup",
      notifModes: MODE_VALID,
      logs: db.logs.filter((l) => l.includes("[POIN_")).slice(-25).reverse(),
    });
  });

  router.post("/poin/notif-mode", (req: AuthedRequest, res) => {
    const mode = req.body?.mode as NotifMode;
    if (!MODE_VALID.includes(mode)) {
      return res.status(400).json({ ok: false, message: "Mode notifikasi tidak valid." });
    }
    const db = getDb();
    db.poinNotifMode[req.adminUser!.username.toLowerCase()] = mode;
    saveDb();
    res.json({ ok: true, mode });
  });

  router.post("/poin/beri", async (req: AuthedRequest, res) => {
    const { usernames, jumlah, alasan, modeNotif } = req.body || {};
    const jml = parseInt(jumlah, 10);
    if (!Array.isArray(usernames) || !usernames.length || isNaN(jml) || jml <= 0) {
      return res.status(400).json({ ok: false, message: "Pilih minimal 1 santri dan masukkan jumlah poin > 0." });
    }
    const reason = String(alasan || "").trim() || "Pemberian poin dari admin";
    let sukses = 0;
    const hasil: Array<{ username: string; total: number }> = [];

    for (const rawU of usernames) {
      const uname = String(rawU).replace(/^@/, "").trim();
      if (!uname) continue;
      const r = tambahPoinInternal(uname, jml, reason, req.adminUser!.username);
      sukses++;
      hasil.push({ username: uname, total: r.total });
      await notifPoin(uname, jml, reason, r.total, req.adminUser!.username, modeNotif);
    }

    if (sukses === 1) {
      writeLog("POIN_BERI", `@${req.adminUser!.username} → @${hasil[0].username} (+${jml} poin): ${reason}`);
    } else if (sukses > 1) {
      writeLog("POIN_MASSAL", `@${req.adminUser!.username} → ${sukses} santri (+${jml} poin): ${reason}`);
    }
    res.json({ ok: true, sukses, totalTarget: usernames.length, hasil });
  });

  router.post("/poin/kurangi", async (req: AuthedRequest, res) => {
    const uname = String(req.body?.username || "").replace(/^@/, "").trim();
    const jml = parseInt(req.body?.jumlah, 10);
    const reason = String(req.body?.alasan || "").trim() || "Pengurangan poin oleh admin";
    if (!uname || isNaN(jml) || jml <= 0) {
      return res.status(400).json({ ok: false, message: "Username dan jumlah > 0 wajib diisi." });
    }
    const r = kurangiPoinInternal(uname, jml, reason, req.adminUser!.username);
    if (!r.ok) return res.status(400).json({ ok: false, message: r.reason });
    writeLog("POIN_KURANG", `@${req.adminUser!.username} → @${uname} (-${jml} poin): ${reason}`);
    await notifPoin(uname, -jml, reason, r.total, req.adminUser!.username, req.body?.modeNotif);
    res.json({ ok: true, total: r.total });
  });

  /* ── 3B. TOP 3 MATKUL REWARD & PER-GROUP ANNOUNCEMENT BROADCAST ── */
  function buildTop3StudentCandidate(s: SantriNilai, kelasKey: string) {
    const linked = findUserForSantri(s);
    const uname = linked?.username || s.username || null;
    const backupId = linked ? ensureFallbackIdentity(linked) : s.backup_id || null;
    const chatId = linked?.id || s.chat_id || null;
    const key = uname || backupId || (chatId ? `ptk_${chatId}` : "") || s.no_induk || s.nama;
    return {
      key,
      nama: s.nama,
      username: uname,
      backup_id: backupId,
      chat_id: chatId,
      no_induk: s.no_induk || linked?.no_induk || null,
      kelas: kelasKey.toUpperCase(),
      rataRata: s["rata-rata"] ?? null,
      huruf: s.huruf || scoreToLetter(s["rata-rata"] ?? null),
      peringkat: s.peringkat ?? null,
      hasPointTarget: Boolean(uname || backupId || chatId),
    };
  }

  router.get("/poin/top3-preview", (req: AuthedRequest, res) => {
    syncNilaiUsernamesFromUsers({ save: true });
    const db = getDb();

    const allowedMatkuls = db.nilai
      .filter((m) => isMatkulAllowedForUser(db, req.adminUser!, m.matkul))
      .map((m) => m.matkul);

    const matkuls = db.nilai.map((m) => {
      const kelasKeys: string[] = [];
      const byKelas: Record<string, ReturnType<typeof buildTop3StudentCandidate>[]> = {};
      const allMap = new Map<string, ReturnType<typeof buildTop3StudentCandidate>>();

      for (const ko of m.kelas || []) {
        for (const [kKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          const cleanK = kKey.toLowerCase();
          if (!kelasKeys.includes(cleanK)) kelasKeys.push(cleanK);
          const rows = arr
            .map((s) => buildTop3StudentCandidate(s, cleanK))
            .sort((a, b) => (b.rataRata ?? -1) - (a.rataRata ?? -1) || a.nama.localeCompare(b.nama, "id"));
          byKelas[cleanK] = rows;
          for (const r of rows) {
            const dedupeKey = (r.no_induk || r.key || r.nama).toLowerCase();
            const existing = allMap.get(dedupeKey);
            if (!existing || (r.rataRata ?? -1) > (existing.rataRata ?? -1)) {
              allMap.set(dedupeKey, r);
            }
          }
        }
      }

      const allSorted = [...allMap.values()].sort(
        (a, b) => (b.rataRata ?? -1) - (a.rataRata ?? -1) || a.nama.localeCompare(b.nama, "id"),
      );

      return {
        matkul: m.matkul,
        dosen: m.dosen,
        allowed: allowedMatkuls.includes(m.matkul),
        kelasKeys,
        byKelas,
        allStudents: allSorted,
      };
    });

    const allStudents = getDaftarSantriGabungan().map((s) => ({
      key: s.key,
      nama: s.nama,
      username: s.username,
      backup_id: s.backup_id,
      chat_id: s.chat_id,
      no_induk: s.no_induk,
      kelas: s.kelas ? s.kelas.toUpperCase() : "-",
      rataRata: null as number | null,
      huruf: null as string | null,
      peringkat: null as number | null,
      hasPointTarget: Boolean(s.username || s.backup_id || s.chat_id),
    }));

    res.json({
      ok: true,
      matkuls,
      allowedMatkuls,
      allStudents,
      groups: db.groups,
      templates: TOP3_ANNOUNCEMENT_TEMPLATES,
      usedTemplateIdsByGroup: db.top3TemplateHistory || {},
      recentAwards: [...(db.top3AwardsLog || [])].sort((a, b) => b.sentAt - a.sentAt).slice(0, 20),
    });
  });

  router.post("/poin/top3-send", async (req: AuthedRequest, res) => {
    const db = getDb();
    const {
      matkul,
      kelasKey,
      groupId,
      templateId,
      pesan,
      winners,
      verified,
      kirimDmPemenang,
    } = req.body || {};

    if (verified !== true) {
      return res.status(400).json({
        ok: false,
        message: "Silakan centang konfirmasi verifikasi daftar Juara 1–3 terlebih dahulu sebelum mengirim.",
      });
    }

    const cleanMatkul = String(matkul || "").trim();
    if (!cleanMatkul) {
      return res.status(400).json({ ok: false, message: "Mata kuliah wajib dipilih." });
    }
    if (!isMatkulAllowedForUser(db, req.adminUser!, cleanMatkul)) {
      return res.status(403).json({
        ok: false,
        message: "Anda hanya dapat memberikan apresiasi Top 3 untuk mata kuliah yang Anda ampu.",
      });
    }

    const numGroupId = Number(groupId);
    const group = db.groups.find((g) => g.id === numGroupId);
    if (!group) {
      return res.status(400).json({ ok: false, message: "Grup Telegram tujuan wajib dipilih dan valid." });
    }

    const cleanTemplateId = String(templateId || "").trim();
    const validTpl = TOP3_ANNOUNCEMENT_TEMPLATES.find((t) => t.id === cleanTemplateId);
    if (!validTpl) {
      return res.status(400).json({ ok: false, message: "Template variasi pengumuman tidak valid." });
    }

    const groupHistoryKey = String(group.id);
    if (!db.top3TemplateHistory) db.top3TemplateHistory = {};
    let usedForGroup = Array.isArray(db.top3TemplateHistory[groupHistoryKey])
      ? [...db.top3TemplateHistory[groupHistoryKey]]
      : [];

    const allTemplateIds = TOP3_ANNOUNCEMENT_TEMPLATES.map((t) => t.id);
    const unusedInGroup = allTemplateIds.filter((id) => !usedForGroup.includes(id));
    let cycleReset = false;
    if (unusedInGroup.length === 0) {
      usedForGroup = [];
      cycleReset = true;
    } else if (usedForGroup.includes(cleanTemplateId)) {
      const suggestion = pickNextTop3TemplateForGroup(usedForGroup).template;
      return res.status(400).json({
        ok: false,
        message: `Variasi "${validTpl.label}" sudah pernah dipakai di grup "${group.title}". Pilih variasi lain (misalnya "${suggestion.label}").`,
      });
    }

    if (!Array.isArray(winners) || winners.length !== 3) {
      return res.status(400).json({ ok: false, message: "Daftar pemenang harus tepat 3 orang (Juara 1, 2, dan 3)." });
    }

    const cleanPesan = String(pesan || "").trim();
    if (!cleanPesan) {
      return res.status(400).json({ ok: false, message: "Isi pengumuman grup tidak boleh kosong." });
    }

    const normalizedWinners: Top3AwardWinner[] = [];
    const seenKeys = new Set<string>();
    for (let idx = 0; idx < 3; idx++) {
      const w = winners[idx] || {};
      const rank = (idx + 1) as 1 | 2 | 3;
      const rawKey = String(w.key || "").trim();
      const rawNama = String(w.nama || "").trim();
      const poinVal = parseInt(w.poin, 10);
      const alasanVal = String(w.alasan || "").trim() || `Juara ${rank} Matkul ${cleanMatkul}`;

      if (!rawNama || (!rawKey && !w.username && !w.backup_id && !w.chat_id)) {
        return res.status(400).json({ ok: false, message: `Data pemenang Juara ${rank} belum lengkap.` });
      }
      if (isNaN(poinVal) || poinVal <= 0 || poinVal > 10000) {
        return res.status(400).json({ ok: false, message: `Poin untuk Juara ${rank} harus antara 1 sampai 10.000.` });
      }
      const dedupeCheck = (rawKey || rawNama).toLowerCase();
      if (seenKeys.has(dedupeCheck)) {
        return res.status(400).json({ ok: false, message: "Santri yang sama tidak boleh menempati lebih dari satu posisi juara." });
      }
      seenKeys.add(dedupeCheck);

      const candidateIdentifier =
        String(w.username || w.backup_id || w.chat_id || rawKey).replace(/^@/, "").trim();
      const botUser = findBotUserByIdentifier(candidateIdentifier) ||
        db.users.find((u) => getUserDisplayName(u).toLowerCase() === rawNama.toLowerCase());

      normalizedWinners.push({
        rank,
        key: botUser ? getCanonicalHandle(botUser) : candidateIdentifier || rawNama,
        nama: rawNama,
        username: botUser?.username || (w.username ? String(w.username).replace(/^@/, "") : null),
        backup_id: botUser ? ensureFallbackIdentity(botUser) : (w.backup_id || null),
        chat_id: botUser?.id || (w.chat_id ? Number(w.chat_id) : null),
        no_induk: w.no_induk || botUser?.no_induk || null,
        kelas: w.kelas ? String(w.kelas) : null,
        rataRata: w.rataRata !== undefined && w.rataRata !== null ? Number(w.rataRata) : null,
        huruf: w.huruf ? String(w.huruf) : null,
        poin: poinVal,
        alasan: alasanVal,
      });
    }

    const creditedResults: Array<{ rank: number; nama: string; total: number; poin: number }> = [];
    for (const w of normalizedWinners) {
      const targetId = w.username || w.backup_id || (w.chat_id ? String(w.chat_id) : "") || w.key;
      const resPoin = tambahPoinInternal(
        targetId,
        w.poin,
        w.alasan,
        req.adminUser!.username,
        w.nama,
        w.no_induk,
      );
      creditedResults.push({ rank: w.rank, nama: w.nama, total: resPoin.total, poin: w.poin });

      if (kirimDmPemenang !== false) {
        const botUser =
          (w.chat_id ? db.users.find((u) => u.id === w.chat_id) : undefined) ||
          findBotUserByIdentifier(targetId);
        if (botUser) {
          const medal = w.rank === 1 ? "🥇" : w.rank === 2 ? "🥈" : "🥉";
          await dispatchTelegramMessage({
            chatId: botUser.id,
            targetLabel: botUser.username ? `@${botUser.username}` : `${w.nama} (${ensureFallbackIdentity(botUser)})`,
            type: "notif",
            text:
              `${medal} <b>Selamat! Kamu Meraih ${escapeTelegramHtml(w.alasan)}</b>\n\n` +
              `🎁 <b>Bonus Poin:</b> +${w.poin} poin\n` +
              `💰 <b>Total Poin Sekarang:</b> ${resPoin.total} poin\n` +
              `👤 <b>Diverifikasi oleh:</b> @${escapeTelegramHtml(req.adminUser!.username)}`,
            userId: botUser.id,
            skipErrorLog: true,
          });
        }
      }
    }

    const broadcastRes = await dispatchTelegramMessage({
      chatId: group.id,
      targetLabel: group.title,
      type: "broadcast",
      text: cleanPesan,
    });

    usedForGroup.push(cleanTemplateId);
    db.top3TemplateHistory[groupHistoryKey] = [...new Set(usedForGroup)];

    const awardRecord = {
      id: `top3_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      matkul: cleanMatkul,
      kelasKey: String(kelasKey || "all"),
      groupId: group.id,
      groupTitle: group.title,
      templateId: cleanTemplateId,
      pesan: cleanPesan,
      winners: normalizedWinners,
      sentBy: req.adminUser!.username,
      sentAt: Date.now(),
      deliveredViaBotApi: broadcastRes.viaBotApi,
    };

    if (!db.top3AwardsLog) db.top3AwardsLog = [];
    db.top3AwardsLog.unshift(awardRecord);
    if (db.top3AwardsLog.length > 100) db.top3AwardsLog = db.top3AwardsLog.slice(0, 100);
    saveDb();

    writeLog(
      "TOP3_APRESIASI",
      `@${req.adminUser!.username} kirim apresiasi Top 3 ${cleanMatkul} ke "${group.title}" (${normalizedWinners.map((w) => `${w.rank}. ${w.nama} +${w.poin}`).join(", ")})`,
    );

    res.json({
      ok: true,
      award: awardRecord,
      creditedResults,
      usedTemplateIds: db.top3TemplateHistory[groupHistoryKey],
      cycleReset,
      deliveredViaBotApi: broadcastRes.viaBotApi,
      broadcastError: broadcastRes.error || null,
    });
  });

  /* ── 3C. KLAIM HADIAH, BUKTI MEDIA & MULTI-USER NOTIFICATIONS ── */
  const KLAIM_UPLOAD_DIR = path.resolve(process.cwd(), "data", "uploads", "klaim");
  const MAX_KLAIM_UPLOAD_BYTES = 20 * 1024 * 1024;
  const ALLOWED_KLAIM_EXTENSIONS: Record<string, { mime: string; kind: "image" | "video" | "file" }> = {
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

  function getSafeBuktiFilePath(fileName: string): string | null {
    if (!/^[a-zA-Z0-9._-]+$/.test(fileName)) return null;
    const ext = path.extname(fileName).toLowerCase();
    if (!ALLOWED_KLAIM_EXTENSIONS[ext]) return null;
    const resolved = path.resolve(KLAIM_UPLOAD_DIR, fileName);
    if (!resolved.startsWith(KLAIM_UPLOAD_DIR + path.sep)) return null;
    return resolved;
  }

  function sanitizeKlaimBuktiInput(rawBukti: unknown, updatedBy: string): KlaimBukti | null {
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

  function getPrimaryAttachmentForBukti(bukti?: KlaimBukti | null): TelegramAttachmentOption | null {
    if (!bukti?.media?.length) return null;
    const first = bukti.media[0];
    const safePath = getSafeBuktiFilePath(first.fileName);
    if (!safePath || !fs.existsSync(safePath)) return null;
    return {
      kind: first.kind,
      filePath: safePath,
      originalName: first.originalName,
      mimeType: first.mimeType,
    };
  }

  async function notifyUsersApprovedKlaim(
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

  router.post("/klaim/upload-bukti", (req: AuthedRequest, res) => {
    const { fileName, dataBase64 } = req.body || {};
    const rawOriginal = String(fileName || "").trim();
    const rawB64 = String(dataBase64 || "").trim();
    if (!rawOriginal || !rawB64) {
      return res.status(400).json({ ok: false, message: "Nama file dan isi file wajib dikirim." });
    }

    const ext = path.extname(rawOriginal).toLowerCase();
    const spec = ALLOWED_KLAIM_EXTENSIONS[ext];
    if (!spec) {
      return res.status(400).json({
        ok: false,
        message: `Format file ${ext || "(tanpa ekstensi)"} tidak diizinkan. Gunakan gambar (JPG/PNG/WEBP/GIF), video (MP4/MOV/WEBM), atau dokumen (PDF/Office/ZIP/TXT).`,
      });
    }

    const cleanedB64 = rawB64.replace(/^data:[^;]+;base64,/, "");
    let buf: Buffer;
    try {
      buf = Buffer.from(cleanedB64, "base64");
    } catch {
      return res.status(400).json({ ok: false, message: "Encoding file tidak valid." });
    }
    if (!buf.length) {
      return res.status(400).json({ ok: false, message: "File kosong tidak dapat diunggah." });
    }
    if (buf.length > MAX_KLAIM_UPLOAD_BYTES) {
      return res.status(400).json({ ok: false, message: "Ukuran file maksimal 20 MB." });
    }

    fs.mkdirSync(KLAIM_UPLOAD_DIR, { recursive: true });
    const storedName = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}${ext}`;
    const targetPath = getSafeBuktiFilePath(storedName);
    if (!targetPath) {
      return res.status(400).json({ ok: false, message: "Nama file penyimpanan tidak valid." });
    }
    fs.writeFileSync(targetPath, buf);

    const safeOriginal = path.basename(rawOriginal).replace(/[\r\n"/\\]/g, "_").slice(0, 120) || storedName;
    const media: KlaimBuktiMedia = {
      id: `bkt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
      kind: spec.kind,
      fileName: storedName,
      originalName: safeOriginal,
      mimeType: spec.mime,
      size: buf.length,
      url: `/api/klaim/bukti-file/${encodeURIComponent(storedName)}`,
      uploadedAt: Date.now(),
    };

    res.json({ ok: true, media });
  });

  router.get("/klaim/bukti-file/:fileName", (req, res) => {
    const fileName = String(req.params.fileName || "").trim();
    const safePath = getSafeBuktiFilePath(fileName);
    if (!safePath || !fs.existsSync(safePath)) {
      return res.status(404).json({ ok: false, message: "File bukti klaim tidak ditemukan." });
    }
    const ext = path.extname(fileName).toLowerCase();
    const spec = ALLOWED_KLAIM_EXTENSIONS[ext];
    if (!spec) {
      return res.status(403).json({ ok: false, message: "Tipe file tidak diizinkan." });
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", spec.mime);
    const isInlineSafe = spec.kind === "image" || spec.kind === "video" || ext === ".pdf";
    res.setHeader(
      "Content-Disposition",
      `${isInlineSafe ? "inline" : "attachment"}; filename="${fileName}"`,
    );
    fs.createReadStream(safePath).pipe(res);
  });

  function findPoinForSessionUser(db: ReturnType<typeof getDb>, user: NonNullable<AuthedRequest["adminUser"]>) {
    const clean = user.username.replace(/^@/, "").toLowerCase();
    let resolvedNoInduk = user.noInduk || null;
    const botUser =
      db.users.find(
        (u) =>
          (user.userId && u.id === user.userId) ||
          (u.username && u.username.toLowerCase() === clean) ||
          (u.backup_id && u.backup_id.toLowerCase() === clean),
      ) || null;
    if (!resolvedNoInduk && botUser?.no_induk) {
      resolvedNoInduk = botUser.no_induk;
    }
    if (!resolvedNoInduk) {
      for (const m of db.nilai) {
        for (const ko of m.kelas || []) {
          for (const arr of Object.values(ko)) {
            if (!Array.isArray(arr)) continue;
            const s = arr.find(
              (x) =>
                (x.username && x.username.toLowerCase() === clean) ||
                (x.backup_id && x.backup_id.toLowerCase() === clean) ||
                (user.userId && x.chat_id === user.userId),
            );
            if (s?.no_induk) {
              resolvedNoInduk = s.no_induk;
              break;
            }
          }
          if (resolvedNoInduk) break;
        }
        if (resolvedNoInduk) break;
      }
    }

    return db.poin.find(
      (p) =>
        (resolvedNoInduk && p.no_induk && p.no_induk.toLowerCase() === resolvedNoInduk.toLowerCase()) ||
        (user.userId && p.chat_id === user.userId) ||
        (user.backupId && p.backup_id && p.backup_id.toLowerCase() === user.backupId.toLowerCase()) ||
        (p.username && p.username.toLowerCase() === clean) ||
        (p.backup_id && p.backup_id.toLowerCase() === clean) ||
        (botUser?.username && p.username.toLowerCase() === botUser.username.toLowerCase()),
    );
  }

  function doesKlaimBelongToUser(
    k: KlaimItem,
    user: NonNullable<AuthedRequest["adminUser"]>,
    poinEntry?: ReturnType<typeof findPoinForSessionUser>,
  ): boolean {
    const clean = user.username.replace(/^@/, "").toLowerCase();
    if (user.userId && k.chat_id === user.userId) return true;
    if (user.backupId && k.backup_id && k.backup_id.toLowerCase() === user.backupId.toLowerCase()) return true;
    if (k.username && k.username.toLowerCase() === clean) return true;
    if (poinEntry) {
      if (poinEntry.chat_id && k.chat_id === poinEntry.chat_id) return true;
      if (poinEntry.backup_id && k.backup_id && k.backup_id.toLowerCase() === poinEntry.backup_id.toLowerCase()) return true;
      if (poinEntry.username && k.username.toLowerCase() === poinEntry.username.toLowerCase()) return true;
    }
    return false;
  }

  router.get("/klaim/feed", (_req, res) => {
    const db = getDb();
    const approved = [...db.klaim]
      .filter((k) => k.status === "disetujui")
      .sort((a, b) => (b.diproseAt || b.at) - (a.diproseAt || a.at))
      .slice(0, 30);
    res.json({ ok: true, items: approved });
  });

  router.get("/klaim/santri", (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.adminUser!;
    const poinEntry = user.isTesterSandbox ? undefined : findPoinForSessionUser(db, user);
    const myPoin = user.isTesterSandbox ? 120 : (poinEntry?.total_poin ?? 0);

    const riwayatSaya = user.isTesterSandbox
      ? []
      : db.klaim
          .filter((k) => doesKlaimBelongToUser(k, user, poinEntry))
          .sort((a, b) => b.at - a.at)
          .slice(0, 30);

    const poinPending = riwayatSaya
      .filter((k) => k.status === "pending")
      .reduce((acc, k) => acc + (Number(k.poin) || 0), 0);
    const poinTersedia = Math.max(0, myPoin - poinPending);

    const giftScenariosById: Record<string, HadiahSkenario[]> = {};
    for (const h of db.hadiah) {
      if (h.skenario && h.skenario.length > 0) {
        giftScenariosById[h.id] = h.skenario;
      }
    }

    const activeHadiah = db.hadiah
      .filter((h) => h.aktif)
      .map((h) => {
        const usedByGift = db.klaim.filter(
          (k) => k.hadiah_id === h.id && (k.status === "pending" || k.status === "disetujui"),
        );
        const klaimGlobalCount = usedByGift.length;
        const klaimSayaCount = user.isTesterSandbox
          ? 0
          : usedByGift.filter((k) => doesKlaimBelongToUser(k, user, poinEntry)).length;

        const maxForMe = h.batas_tipe === "per_santri" ? h.batas : Number.MAX_SAFE_INTEGER;
        const maxGlobal = h.batas_tipe === "global" ? h.batas : (h.batas_global ?? Number.MAX_SAFE_INTEGER);
        const sisaPerSantri = Math.max(0, maxForMe - klaimSayaCount);
        const sisaGlobal = Math.max(0, maxGlobal - klaimGlobalCount);
        const sisaKuota = Math.min(sisaPerSantri, sisaGlobal);

        return {
          ...h,
          klaimSayaCount,
          klaimGlobalCount,
          sisaKuota: Number.isFinite(sisaKuota) ? sisaKuota : null,
        };
      });

    res.json({
      ok: true,
      myPoin,
      poinPending,
      poinTersedia,
      hadiah: activeHadiah,
      riwayatSaya,
      giftScenariosById,
    });
  });

  router.post("/klaim/ajukan", async (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.adminUser!;
    const hadiahId = String(req.body?.hadiah_id || "").trim();
    if (!hadiahId) {
      return res.status(400).json({ ok: false, message: "Pilih hadiah yang ingin diklaim." });
    }
    const hadiah = db.hadiah.find((h) => h.id === hadiahId);
    if (!hadiah || !hadiah.aktif) {
      return res.status(404).json({ ok: false, message: "Hadiah tidak ditemukan atau sedang nonaktif." });
    }

    const poinEntry = findPoinForSessionUser(db, user);
    if (!poinEntry) {
      return res.status(400).json({ ok: false, message: "Akun poin Anda belum tercatat di sistem." });
    }
    if (poinEntry.total_poin < hadiah.poin) {
      return res.status(400).json({
        ok: false,
        message: `Poin belum mencukupi (${poinEntry.total_poin} / ${hadiah.poin} poin).`,
      });
    }

    const myPendingTotal = db.klaim
      .filter((k) => k.status === "pending" && doesKlaimBelongToUser(k, user, poinEntry))
      .reduce((acc, k) => acc + (Number(k.poin) || 0), 0);
    const poinTersedia = Math.max(0, poinEntry.total_poin - myPendingTotal);
    if (poinTersedia < hadiah.poin) {
      return res.status(400).json({
        ok: false,
        message: `Sisa poin tersedia (${poinTersedia} poin) belum cukup karena ${myPendingTotal} poin sedang digunakan pada pengajuan klaim yang masih menunggu persetujuan.`,
      });
    }

    const usedByGift = db.klaim.filter(
      (k) => k.hadiah_id === hadiah.id && (k.status === "pending" || k.status === "disetujui"),
    );
    const klaimGlobalCount = usedByGift.length;
    const klaimSayaCount = usedByGift.filter((k) => doesKlaimBelongToUser(k, user, poinEntry)).length;

    if (hadiah.batas_tipe === "per_santri" && klaimSayaCount >= hadiah.batas) {
      return res.status(400).json({
        ok: false,
        message: `Anda sudah mencapai batas maksimal klaim untuk "${hadiah.nama}" (${hadiah.batas}x).`,
      });
    }
    if (hadiah.batas_tipe === "global" && klaimGlobalCount >= hadiah.batas) {
      return res.status(400).json({
        ok: false,
        message: `Kuota hadiah "${hadiah.nama}" sudah habis.`,
      });
    }
    if (hadiah.batas_global && klaimGlobalCount >= hadiah.batas_global) {
      return res.status(400).json({
        ok: false,
        message: `Kuota global hadiah "${hadiah.nama}" sudah penuh.`,
      });
    }

    const skenarioResult = sanitizeKlaimSkenarioInput(req.body?.skenario, hadiah, "web_santri", true);
    if (!skenarioResult.ok) {
      return res.status(400).json({ ok: false, message: skenarioResult.message });
    }

    const botUser = findBotUserByIdentifier(
      user.userId || poinEntry.chat_id || user.backupId || poinEntry.backup_id || poinEntry.username,
    );
    const newKlaim: KlaimItem = {
      id: `kl_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
      username: poinEntry.username || user.username,
      backup_id: poinEntry.backup_id || user.backupId || null,
      chat_id: poinEntry.chat_id || botUser?.id || user.userId || null,
      nama: poinEntry.nama || user.displayName,
      hadiah_id: hadiah.id,
      hadiah_nama: hadiah.nama,
      poin: hadiah.poin,
      status: "pending",
      at: Date.now(),
      ...(skenarioResult.value ? { skenario: skenarioResult.value } : {}),
    };

    db.klaim.push(newKlaim);
    saveDb();
    const skText = skenarioResult.value ? ` [${formatSkenarioText(skenarioResult.value)}]` : "";
    writeLog("KLAIM_AJUKAN", `${newKlaim.nama} mengajukan klaim ${hadiah.nama} (${hadiah.poin} poin)${skText}`);

    if (newKlaim.chat_id && newKlaim.chat_id >= 1000000) {
      await dispatchTelegramMessage({
        chatId: newKlaim.chat_id,
        targetLabel: newKlaim.username ? `@${newKlaim.username}` : newKlaim.nama,
        type: "klaim",
        text:
          `📝 <b>Pengajuan Klaim Dikirim</b>\n` +
          `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(hadiah.nama)} (${hadiah.poin} poin)` +
          (skenarioResult.value
            ? `\n🎯 <b>Metode/Skenario:</b> ${escapeTelegramHtml(formatSkenarioText(skenarioResult.value))}`
            : "") +
          `\n\nMenunggu persetujuan admin.`,
        userId: newKlaim.chat_id,
        skipErrorLog: true,
      });
    }

    const superAdmins = db.admins.filter((a) => a.level === "superadmin");
    for (const adm of superAdmins) {
      const admUser = findBotUserByIdentifier(adm.username);
      if (!admUser || admUser.id < 1000000) continue;
      await dispatchTelegramMessage({
        chatId: admUser.id,
        targetLabel: `@${adm.username}`,
        type: "klaim",
        text:
          `🎁 <b>Pengajuan Klaim Hadiah Baru</b>\n\n` +
          `👤 <b>Santri:</b> ${escapeTelegramHtml(newKlaim.nama)} (@${escapeTelegramHtml(newKlaim.username)})\n` +
          `🎁 <b>Hadiah:</b> ${escapeTelegramHtml(hadiah.nama)} (${hadiah.poin} poin)` +
          (skenarioResult.value
            ? `\n🎯 <b>Metode/Skenario:</b> ${escapeTelegramHtml(formatSkenarioText(skenarioResult.value))}`
            : "") +
          `\n\nBuka Portal Web → Klaim & Hadiah untuk memproses.`,
        userId: admUser.id,
        skipErrorLog: true,
      });
    }

    res.json({ ok: true, klaim: newKlaim });
  });

  router.post("/klaim/:id/batalkan", (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.adminUser!;
    const idx = db.klaim.findIndex((k) => k.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, message: "Data klaim tidak ditemukan." });

    const klaim = db.klaim[idx];
    const poinEntry = findPoinForSessionUser(db, user);
    if (!doesKlaimBelongToUser(klaim, user, poinEntry)) {
      return res.status(403).json({ ok: false, message: "Anda tidak memiliki akses untuk membatalkan klaim ini." });
    }
    if (klaim.status !== "pending") {
      return res.status(400).json({ ok: false, message: "Klaim yang sudah diproses tidak dapat dibatalkan." });
    }

    const [removed] = db.klaim.splice(idx, 1);
    saveDb();
    writeLog("KLAIM_BATAL", `${removed.nama} membatalkan pengajuan klaim ${removed.hadiah_nama}`);
    res.json({ ok: true });
  });

  router.put("/klaim/:id/skenario-saya", (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.adminUser!;
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Data klaim tidak ditemukan." });

    const poinEntry = findPoinForSessionUser(db, user);
    if (!doesKlaimBelongToUser(klaim, user, poinEntry)) {
      return res.status(403).json({ ok: false, message: "Anda tidak memiliki akses untuk mengubah klaim ini." });
    }
    if (klaim.status !== "pending") {
      return res.status(400).json({ ok: false, message: "Metode klaim tidak dapat diubah setelah diproses admin." });
    }

    const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
    const skResult = sanitizeKlaimSkenarioInput(req.body?.skenario, hadiah, "web_santri", true);
    if (!skResult.ok) {
      return res.status(400).json({ ok: false, message: skResult.message });
    }

    klaim.skenario = skResult.value;
    saveDb();
    writeLog(
      "KLAIM_SKENARIO",
      `${klaim.nama} memperbarui metode klaim ${klaim.hadiah_nama}: ${skResult.value ? formatSkenarioText(skResult.value) : "-"}`,
    );
    res.json({ ok: true, klaim });
  });

  router.get("/klaim", (_req, res) => {
    const db = getDb();
    res.json({
      ok: true,
      pending: db.klaim.filter((k) => k.status === "pending"),
      riwayat: [...db.klaim].sort((a, b) => b.at - a.at).slice(0, 50),
      groups: db.groups,
      hadiah: db.hadiah,
    });
  });

  router.post("/klaim/:id/setuju", async (req: AuthedRequest, res) => {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Klaim tidak ditemukan." });
    if (klaim.status !== "pending") return res.status(400).json({ ok: false, message: "Klaim sudah diproses." });

    const poinEntry = db.poin.find(
      (p) =>
        p.username.toLowerCase() === klaim.username.toLowerCase() ||
        (klaim.backup_id && p.backup_id?.toLowerCase() === klaim.backup_id.toLowerCase()) ||
        (klaim.chat_id && p.chat_id === klaim.chat_id),
    );
    if (!poinEntry || poinEntry.total_poin < klaim.poin) {
      return res.status(400).json({ ok: false, message: "Poin santri tidak mencukupi." });
    }

    if (req.body?.skenario !== undefined) {
      const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
      const skResult = sanitizeKlaimSkenarioInput(req.body.skenario, hadiah, req.adminUser!.username, false);
      if (!skResult.ok) {
        return res.status(400).json({ ok: false, message: skResult.message });
      }
      if (skResult.value) {
        klaim.skenario = skResult.value;
      } else if (req.body.skenario === null) {
        klaim.skenario = null;
      }
    }

    const sanitizedBukti = sanitizeKlaimBuktiInput(req.body?.bukti, req.adminUser!.username);
    const notifSemuaUser = req.body?.notifSemuaUser !== false;
    const kirimKeGrup = Boolean(req.body?.kirimKeGrup);
    const grupId = req.body?.grupId ? Number(req.body.grupId) : null;

    poinEntry.total_poin -= klaim.poin;
    poinEntry.riwayat.push({
      id: `pt_${Date.now()}`,
      poin: -klaim.poin,
      alasan: `Klaim hadiah: ${klaim.hadiah_nama}${klaim.skenario ? ` (${formatSkenarioText(klaim.skenario)})` : ""}`,
      dari: req.adminUser!.username,
      at: Date.now(),
    });
    klaim.status = "disetujui";
    klaim.diproseOleh = req.adminUser!.username;
    klaim.diproseAt = Date.now();
    if (sanitizedBukti) {
      klaim.bukti = sanitizedBukti;
    }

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
      `@${req.adminUser!.username} menyetujui ${klaim.hadiah_nama} untuk ${klaim.nama} (${notifiedUsersCount} notif user${sanitizedBukti ? ", dengan bukti" : ""})`,
    );
    res.json({ ok: true, sisaPoin: poinEntry.total_poin, notifiedUsersCount, klaim });
  });

  router.post("/klaim/:id/skenario", (req: AuthedRequest, res) => {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Klaim tidak ditemukan." });
    const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
    const skResult = sanitizeKlaimSkenarioInput(req.body?.skenario, hadiah, req.adminUser!.username, false);
    if (!skResult.ok) {
      return res.status(400).json({ ok: false, message: skResult.message });
    }
    klaim.skenario = skResult.value;
    saveDb();
    writeLog(
      "KLAIM_SKENARIO",
      `@${req.adminUser!.username} mencatat skenario klaim ${klaim.hadiah_nama} (${klaim.nama}): ${skResult.value ? formatSkenarioText(skResult.value) : "dihapus"}`,
    );
    res.json({ ok: true, klaim });
  });

  router.post("/klaim/:id/tanya-skenario", async (req: AuthedRequest, res) => {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Klaim tidak ditemukan." });
    if (klaim.status !== "pending") {
      return res.status(400).json({ ok: false, message: "Klaim sudah diproses." });
    }
    const hadiah = db.hadiah.find((h) => h.id === klaim.hadiah_id);
    if (!hadiah || !hadiah.skenario?.length) {
      return res.status(400).json({ ok: false, message: "Hadiah ini tidak memiliki daftar skenario." });
    }
    const result = await sendSkenarioPromptToSantri(klaim, hadiah);
    if (!result.ok) {
      return res.status(400).json({ ok: false, message: result.message });
    }
    writeLog(
      "KLAIM_TANYA_SKENARIO",
      `@${req.adminUser!.username} mengirim pilihan skenario ${klaim.hadiah_nama} ke ${klaim.nama}`,
    );
    res.json({ ok: true, viaBotApi: result.viaBotApi });
  });

  router.post("/klaim/:id/bukti", async (req: AuthedRequest, res) => {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Klaim tidak ditemukan." });
    if (klaim.status !== "disetujui") {
      return res.status(400).json({ ok: false, message: "Bukti hanya dapat ditambahkan pada klaim yang sudah disetujui." });
    }

    const sanitizedBukti = sanitizeKlaimBuktiInput(req.body?.bukti, req.adminUser!.username);
    klaim.bukti = sanitizedBukti;

    let notifiedUsersCount = klaim.notifiedUsersCount || 0;
    if (req.body?.kirimNotifUpdate) {
      notifiedUsersCount = await notifyUsersApprovedKlaim(db, klaim, {
        notifSemuaUser: req.body?.notifSemuaUser !== false,
        kirimKeGrup: Boolean(req.body?.kirimKeGrup),
        grupId: req.body?.grupId ? Number(req.body.grupId) : null,
        isProofUpdate: true,
      });
      klaim.notifiedUsersCount = notifiedUsersCount;
    }

    saveDb();
    writeLog("KLAIM_BUKTI", `@${req.adminUser!.username} memperbarui bukti klaim ${klaim.hadiah_nama} (${klaim.nama})`);
    res.json({ ok: true, klaim, notifiedUsersCount });
  });

  router.post("/klaim/:id/tolak", async (req: AuthedRequest, res) => {
    const db = getDb();
    const klaim = db.klaim.find((k) => k.id === req.params.id);
    if (!klaim) return res.status(404).json({ ok: false, message: "Klaim tidak ditemukan." });
    if (klaim.status !== "pending") return res.status(400).json({ ok: false, message: "Klaim sudah diproses." });

    const catatan = req.body?.catatan ? String(req.body.catatan).trim() : null;
    klaim.status = "ditolak";
    klaim.diproseOleh = req.adminUser!.username;
    klaim.diproseAt = Date.now();
    klaim.catatan = catatan;
    saveDb();

    writeLog("KLAIM_TOLAK", `@${req.adminUser!.username} menolak ${klaim.hadiah_nama} (${klaim.username})${catatan ? `: ${catatan}` : ""}`);
    const user = findBotUserByIdentifier(klaim.chat_id || klaim.backup_id || klaim.username);
    if (user) {
      await dispatchTelegramMessage({
        chatId: user.id,
        targetLabel: user.username ? `@${user.username}` : `${klaim.nama} (${ensureFallbackIdentity(user)})`,
        type: "klaim",
        text: `❌ <b>Klaim Hadiah Ditolak</b>\n🎁 ${klaim.hadiah_nama}${catatan ? `\n📝 Alasan: ${catatan}` : ""}\n\nPoin kamu tidak dikurangi.`,
        userId: user.id,
      });
    }
    res.json({ ok: true });
  });

  router.get("/hadiah", (_req, res) => {
    res.json({ ok: true, items: getDb().hadiah });
  });

  router.post("/hadiah", requireSuperAdmin, (req: AuthedRequest, res) => {
    const { nama, deskripsi, poin, batas_tipe, batas, batas_global, skenario } = req.body || {};
    const numPoin = parseInt(poin, 10);
    const numBatas = parseInt(batas, 10) || 1;
    if (!nama || isNaN(numPoin) || numPoin <= 0) {
      return res.status(400).json({ ok: false, message: "Nama hadiah dan poin > 0 wajib diisi." });
    }
    const cleanSkenario: HadiahSkenario[] = sanitizeHadiahSkenarioList(skenario);
    const db = getDb();
    const item = {
      id: `h_${Date.now()}`,
      nama: String(nama).trim(),
      deskripsi: String(deskripsi || "").trim(),
      poin: numPoin,
      batas_tipe: (batas_tipe === "global" ? "global" : "per_santri") as "global" | "per_santri",
      batas: numBatas,
      batas_global: batas_global ? parseInt(batas_global, 10) : null,
      aktif: true,
      ...(cleanSkenario.length > 0 ? { skenario: cleanSkenario } : {}),
    };
    db.hadiah.push(item);
    saveDb();
    writeLog(
      "HADIAH_TAMBAH",
      `@${req.adminUser!.username} menambah hadiah ${item.nama} (${item.poin} poin${cleanSkenario.length ? `, ${cleanSkenario.length} skenario` : ""})`,
    );
    res.json({ ok: true, hadiah: item });
  });

  router.put("/hadiah/:id", requireSuperAdmin, (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.hadiah.find((h) => h.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, message: "Hadiah tidak ditemukan." });

    const { nama, deskripsi, poin, batas_tipe, batas, batas_global, skenario } = req.body || {};
    if (nama !== undefined) {
      const cleanNama = String(nama).trim();
      if (!cleanNama) return res.status(400).json({ ok: false, message: "Nama hadiah wajib diisi." });
      item.nama = cleanNama;
    }
    if (deskripsi !== undefined) {
      item.deskripsi = String(deskripsi || "").trim();
    }
    if (poin !== undefined) {
      const numPoin = parseInt(poin, 10);
      if (isNaN(numPoin) || numPoin <= 0) {
        return res.status(400).json({ ok: false, message: "Poin harus lebih dari 0." });
      }
      item.poin = numPoin;
    }
    if (batas_tipe !== undefined) {
      item.batas_tipe = batas_tipe === "global" ? "global" : "per_santri";
    }
    if (batas !== undefined) {
      item.batas = parseInt(batas, 10) || 1;
    }
    if (batas_global !== undefined) {
      item.batas_global = batas_global ? parseInt(batas_global, 10) : null;
    }
    if (skenario !== undefined) {
      const cleanSkenario = sanitizeHadiahSkenarioList(skenario);
      if (cleanSkenario.length > 0) {
        item.skenario = cleanSkenario;
      } else {
        delete item.skenario;
      }
    }

    saveDb();
    writeLog("HADIAH_EDIT", `@${req.adminUser!.username} memperbarui hadiah ${item.nama}`);
    res.json({ ok: true, hadiah: item });
  });

  router.post("/hadiah/:id/toggle", requireSuperAdmin, (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.hadiah.find((h) => h.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, message: "Hadiah tidak ditemukan." });
    item.aktif = !item.aktif;
    saveDb();
    writeLog("HADIAH_TOGGLE", `@${req.adminUser!.username} ${item.aktif ? "mengaktifkan" : "menonaktifkan"} ${item.nama}`);
    res.json({ ok: true, hadiah: item });
  });

  router.delete("/hadiah/:id", requireSuperAdmin, (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.hadiah.findIndex((h) => h.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, message: "Hadiah tidak ditemukan." });
    const [removed] = db.hadiah.splice(idx, 1);
    saveDb();
    writeLog("HADIAH_HAPUS", `@${req.adminUser!.username} menghapus hadiah ${removed.nama}`);
    res.json({ ok: true });
  });

  /* ── 4. PRESENSI ── */
  router.get("/presensi", (_req, res) => {
    const db = getDb();
    const today = todayWibKey();
    const detected = detectMapelHariIni(today);
    const list = [...db.presensi]
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, 30)
      .map((s) => ({ ...s, rekap: calcRekapPresensi(s.dateKey) }));
    res.json({ ok: true, today, detected, list, santriList: getDaftarSantriGabungan() });
  });

  router.post("/presensi/buka", (req: AuthedRequest, res) => {
    const db = getDb();
    const dateKey = req.body?.dateKey || todayWibKey();
    const mapel = String(req.body?.mapel || "").trim() || detectMapelHariIni(dateKey)?.mapel;
    if (!mapel) {
      return res.status(400).json({ ok: false, message: "Nama mata kuliah wajib diisi." });
    }
    const existing = db.presensi.find((p) => p.dateKey === dateKey);
    if (existing && !existing.ditutup) {
      return res.status(400).json({ ok: false, message: `Sesi presensi ${dateKey} masih aktif.` });
    }
    const now = Date.now();
    const sesi = {
      dateKey,
      mapel,
      dibukaOleh: req.adminUser!.username,
      dibukaAt: now,
      batasAt: now + 3 * 3600000,
      ditutup: false,
      peserta: existing ? existing.peserta : [],
    };
    if (existing) {
      Object.assign(existing, sesi);
    } else {
      db.presensi.unshift(sesi);
    }
    saveDb();
    writeLog("PRESENSI", `@${req.adminUser!.username} membuka presensi ${mapel} (${dateKey})`);
    res.json({ ok: true, sesi, dateKey });
  });

  router.post("/presensi/tutup", (req: AuthedRequest, res) => {
    const db = getDb();
    const dateKey = req.body?.dateKey;
    const sesi = dateKey ? db.presensi.find((p) => p.dateKey === dateKey) : db.presensi.find((p) => !p.ditutup);
    if (!sesi) return res.status(404).json({ ok: false, message: "Sesi presensi tidak ditemukan." });
    sesi.ditutup = true;
    sesi.ditutupAt = Date.now();
    saveDb();
    writeLog("PRESENSI", `@${req.adminUser!.username} menutup presensi ${sesi.mapel} (${sesi.dateKey})`);
    res.json({ ok: true, rekap: calcRekapPresensi(sesi.dateKey) });
  });

  router.post("/presensi/status", (req: AuthedRequest, res) => {
    const { dateKey, username, status } = req.body || {};
    const uname = String(username || "").replace(/^@/, "").trim();
    if (!dateKey || !uname || !["hadir", "terlambat", "izin", "alpha"].includes(status)) {
      return res.status(400).json({ ok: false, message: "Parameter presensi tidak valid." });
    }
    const db = getDb();
    const sesi = db.presensi.find((p) => p.dateKey === dateKey);
    if (!sesi) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });

    const info = cariInfoSantri(uname);
    const botUser = findBotUserByIdentifier(uname);
    const canonical = botUser ? getCanonicalHandle(botUser) : uname;
    const backupId = botUser ? ensureFallbackIdentity(botUser) : info.backupId;
    const existing = sesi.peserta.find(
      (p) =>
        p.username.toLowerCase() === uname.toLowerCase() ||
        p.username.toLowerCase() === canonical.toLowerCase() ||
        (backupId && (p.backup_id || "").toLowerCase() === backupId.toLowerCase()) ||
        (botUser && p.chat_id === botUser.id),
    );
    if (existing) {
      existing.status = status as PresensiStatus;
      existing.oleh = req.adminUser!.username;
      existing.waktu = Date.now();
    } else {
      sesi.peserta.push({
        username: canonical,
        backup_id: backupId,
        chat_id: botUser?.id || info.chatId,
        nama: info.nama,
        status: status as PresensiStatus,
        waktu: Date.now(),
        oleh: req.adminUser!.username,
      });
    }

    if (status === "alpha") {
      kurangiPoinInternal(canonical, 2, `Tidak hadir tanpa izin — ${dateKey}`, "sistem");
    }
    saveDb();
    writeLog("PRESENSI_SET", `@${req.adminUser!.username} set ${canonical} → ${status} (${dateKey})`);
    res.json({ ok: true, rekap: calcRekapPresensi(dateKey) });
  });

  /* ── 5. MENGAJAR TEMAN (/ajar) ── */
  router.get("/ajar", (_req, res) => {
    const list = [...getDb().ajar].sort((a, b) => b.dibuat_at - a.dibuat_at);
    res.json({ ok: true, list });
  });

  router.get("/ajar/:id/csv", (req, res) => {
    const item = getDb().ajar.find((a) => a.id === req.params.id);
    if (!item) return res.status(404).send("Not found");
    const header = "ID,Matkul,Kelas,Pengajar,Username,Murid,Status,Kesimpulan\n";
    const rows = item.murid
      .map((m) =>
        [item.id, item.matkul, item.kelas, item.pengajar.nama, m.username, m.nama, m.status, m.kesimpulan || ""]
          .map((x) => `"${String(x).replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="laporan_ajar_${item.id}.csv"`);
    res.send(header + rows);
  });

  router.post("/ajar/:id/kirim-bukti", async (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.ajar.find((a) => a.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, message: "Permintaan tidak ditemukan." });
    const adminUser = db.users.find((u) => (u.username || "").toLowerCase() === req.adminUser!.username.toLowerCase());
    if (!adminUser) return res.status(400).json({ ok: false, message: "Akun Telegram Anda tidak terdaftar." });

    await dispatchTelegramMessage({
      chatId: adminUser.id,
      targetLabel: `@${req.adminUser!.username}`,
      type: "ajar",
      text: `📎 <b>Bukti Mengajar (${item.id})</b>\nPengajar: ${item.pengajar.nama}\nMatkul: ${item.matkul}\nLampiran: ${item.bukti.join(", ") || "Tidak ada"}`,
    });
    res.json({ ok: true, message: "Bukti mengajar dikirim ke DM Telegram Anda." });
  });

  router.post("/ajar/:id/setuju", async (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.ajar.find((a) => a.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, message: "Tidak ditemukan." });
    if (item.status === "disetujui" || item.status === "ditolak") {
      return res.status(400).json({ ok: false, message: "Permintaan sudah diputuskan." });
    }

    const jumlah = parseInt(req.body?.poin, 10);
    const catatan = String(req.body?.catatan || "").trim();
    const paksa = Boolean(req.body?.paksa);
    if (isNaN(jumlah) || jumlah <= 0) {
      return res.status(400).json({ ok: false, message: "Poin harus lebih dari 0." });
    }
    const yaCount = item.murid.filter((m) => m.status === "ya").length;
    if (yaCount === 0 && !paksa) {
      return res.status(400).json({
        ok: false,
        message: "Belum ada murid yang membenarkan. Centang 'Paksa Setujui' jika tetap ingin melanjutkan.",
      });
    }

    const alasan = `Mengajar teman (${item.matkul}): ${item.materi.slice(0, 75)}${catatan ? ` — ${catatan}` : ""}`;
    const r = tambahPoinInternal(
      item.pengajar.username,
      jumlah,
      alasan,
      req.adminUser!.username,
      item.pengajar.nama,
      item.pengajar.no_induk,
    );

    item.status = "disetujui";
    item.keputusan = { oleh: req.adminUser!.username, at: Date.now(), poin: jumlah, catatan };
    saveDb();
    writeLog("AJAR_SETUJU", `@${req.adminUser!.username} menyetujui ${item.id} (+${jumlah} poin)`);

    if (item.pengajar.chat_id) {
      await dispatchTelegramMessage({
        chatId: item.pengajar.chat_id,
        targetLabel: `@${item.pengajar.username}`,
        type: "ajar",
        text: `🎉 <b>Permintaan Mengajar Disetujui!</b>\n🆔 <code>${item.id}</code>\n📖 ${item.matkul}\n💎 <b>+${jumlah} poin</b> (Total: ${r.total})${catatan ? `\n💬 ${catatan}` : ""}`,
      });
    }
    res.json({ ok: true, total: r.total });
  });

  router.post("/ajar/:id/tolak", async (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.ajar.find((a) => a.id === req.params.id);
    if (!item) return res.status(404).json({ ok: false, message: "Tidak ditemukan." });
    if (item.status === "disetujui" || item.status === "ditolak") {
      return res.status(400).json({ ok: false, message: "Permintaan sudah diputuskan." });
    }

    const alasan = String(req.body?.alasan || "").trim();
    item.status = "ditolak";
    item.keputusan = { oleh: req.adminUser!.username, at: Date.now(), poin: 0, catatan: alasan };
    saveDb();
    writeLog("AJAR_TOLAK", `@${req.adminUser!.username} menolak ${item.id}${alasan ? `: ${alasan}` : ""}`);

    if (item.pengajar.chat_id) {
      await dispatchTelegramMessage({
        chatId: item.pengajar.chat_id,
        targetLabel: `@${item.pengajar.username}`,
        type: "ajar",
        text: `❌ <b>Permintaan Mengajar Belum Disetujui</b>\n🆔 <code>${item.id}</code>\n📖 ${item.matkul}${alasan ? `\n💬 ${alasan}` : ""}`,
      });
    }
    res.json({ ok: true });
  });

  /* ── 6. KELOMPOK & PEER REVIEW ── */
  router.get("/kelompok", (_req, res) => {
    const db = getDb();
    const sesiList = db.kelompok.map((s) => {
      const peer_rekap = s.kelompok.map((k) => ({
        nama: k.nama,
        anggota: k.anggota.map((a) => {
          const received = s.peer_reviews.filter((pr) => pr.untuk_nama === a.nama);
          const given = s.peer_reviews.filter((pr) => pr.dari_username === a.username);
          const rata = received.length
            ? +(received.reduce((acc, x) => acc + x.skor, 0) / received.length).toFixed(1)
            : null;
          return {
            nama: a.nama,
            rata_peer: rata,
            sudah_nilai: given.length,
            wajib_nilai: Math.max(0, k.anggota.length - 1),
          };
        }),
      }));
      return { ...s, peer_rekap };
    });

    res.json({
      ok: true,
      sesiList,
      kelasList: getKelasTersedia(),
      matkulList: db.nilai.map((m) => m.matkul),
    });
  });

  router.post("/kelompok", async (req: AuthedRequest, res) => {
    const { nama_tugas, mode, jumlah_kelompok, kelas, matkul, bobotNilai, bobotPoin, kirimNotifPeer } = req.body || {};
    const jml = parseInt(jumlah_kelompok, 10);
    if (!nama_tugas || !["manual", "santri", "acak"].includes(mode) || isNaN(jml) || jml < 2 || jml > 20) {
      return res.status(400).json({ ok: false, message: "Nama tugas, mode, dan jumlah kelompok (2–20) wajib valid." });
    }

    let kelompok = Array.from({ length: jml }, (_, i) => ({ no: i + 1, nama: `Kelompok ${i + 1}`, anggota: [] as any[] }));
    if (mode === "acak") {
      const hasil = bagiKelompokSnakeDraft(
        kelas || "ppw",
        matkul || null,
        jml,
        bobotNilai !== undefined ? Number(bobotNilai) : 0.7,
        bobotPoin !== undefined ? Number(bobotPoin) : 0.3,
      );
      if (!hasil.kelompok.some((k) => k.anggota.length > 0)) {
        return res.status(400).json({ ok: false, message: "Tidak ada data santri di kelas ini." });
      }
      kelompok = hasil.kelompok;
    }

    const db = getDb();
    const sesi = {
      id: `klp_${Date.now()}`,
      nama_tugas: String(nama_tugas).trim(),
      matkul: matkul || null,
      kelas: kelas || null,
      mode,
      jumlah_kelompok: jml,
      kelompok,
      peer_reviews: [],
      dibuat_oleh: req.adminUser!.username,
      dibuat_at: Date.now(),
    };
    db.kelompok.unshift(sesi);
    saveDb();
    writeLog("KELOMPOK", `@${req.adminUser!.username} membuat sesi ${sesi.nama_tugas} (${mode}, ${jml} kelompok)`);

    if (kirimNotifPeer && mode !== "santri") {
      const grup = db.groups[0];
      if (grup) {
        await dispatchTelegramMessage({
          chatId: grup.id,
          targetLabel: grup.title,
          type: "notif",
          text: `👥 <b>Pembagian Kelompok & Peer Review Dibuka</b>\nTugas: <b>${sesi.nama_tugas}</b>\nKetik /peer untuk menilai rekan satu kelompok.`,
        });
      }
    }
    res.json({ ok: true, sesi });
  });

  router.delete("/kelompok/:id", (req: AuthedRequest, res) => {
    const db = getDb();
    const idx = db.kelompok.findIndex((k) => k.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    const [removed] = db.kelompok.splice(idx, 1);
    saveDb();
    writeLog("KELOMPOK", `@${req.adminUser!.username} menghapus sesi kelompok ${removed.nama_tugas}`);
    res.json({ ok: true });
  });

  /* ── 7. ASSESMEN & ANTRIAN ── */
  router.get("/assesmen", (_req, res) => {
    const db = getDb();
    res.json({
      ok: true,
      sesiList: db.assesmen,
      groups: db.groups,
      kelasList: getKelasTersedia(),
      matkulList: db.nilai.map((m) => m.matkul),
      daftarSantri: getDaftarSantriGabungan(),
    });
  });

  router.post("/assesmen", (req: AuthedRequest, res) => {
    const { nama_materi, kapasitas, mode, kelas, matkul } = req.body || {};
    const kap = parseInt(kapasitas, 10);
    if (!nama_materi || isNaN(kap) || kap < 1 || kap > 500) {
      return res.status(400).json({ ok: false, message: "Nama materi & kapasitas (1–500) wajib valid." });
    }

    let peserta: Array<{
      no: number;
      username: string | null;
      backup_id?: string | null;
      chat_id?: number | null;
      nama: string;
      waktu: number;
      skor?: number;
    }> = [];
    if (mode === "acak") {
      const santri = getSantriDenganNilai(kelas || "ppw", matkul || null);
      for (const s of santri) s.skor = +(s.nilai_rata * 0.7 + s.poin_normal * 0.3).toFixed(1);
      santri.sort((a, b) => b.skor - a.skor);
      peserta = santri.slice(0, kap).map((s, i) => ({
        no: i + 1,
        username: s.username || null,
        backup_id: s.backup_id || null,
        chat_id: s.chat_id || null,
        nama: s.nama,
        waktu: Date.now(),
        skor: s.skor,
      }));
    }

    const db = getDb();
    const sesi = {
      id: `asm_${Date.now()}`,
      nama_materi: String(nama_materi).trim(),
      kapasitas: kap,
      mode: (mode === "acak" ? "acak" : "manual") as "acak" | "manual",
      kelas: mode === "acak" ? kelas || "ppw" : null,
      matkul_acuan: mode === "acak" ? matkul || null : null,
      status: "aktif" as const,
      grup_id: db.groups[0]?.id || null,
      peserta,
      antrian: { status: "belum" as const, no_sekarang: null },
      dibuat_oleh: req.adminUser!.username,
      dibuat_at: Date.now(),
    };
    db.assesmen.unshift(sesi);
    saveDb();
    writeLog("ASSESMEN", `@${req.adminUser!.username} membuat sesi ${sesi.nama_materi} (${sesi.mode})`);
    res.json({ ok: true, sesi });
  });

  router.post("/assesmen/:id/grup", (req, res) => {
    const db = getDb();
    const s = db.assesmen.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    s.grup_id = Number(req.body?.grupId) || null;
    saveDb();
    res.json({ ok: true });
  });

  router.post("/assesmen/:id/peserta", (req, res) => {
    const db = getDb();
    const s = db.assesmen.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    const { noUrutan, username, nama } = req.body || {};
    const rawKey = username ? String(username).replace(/^@/, "").trim() : null;
    const botUser = rawKey ? findBotUserByIdentifier(rawKey) : undefined;
    const info = rawKey ? cariInfoSantri(rawKey) : null;
    let finalNama = String(nama || "").trim();
    if (info && !finalNama) finalNama = info.nama;
    if (!finalNama) return res.status(400).json({ ok: false, message: "Nama atau identitas santri wajib diisi." });

    const targetNo = parseInt(noUrutan, 10) || s.peserta.length + 1;
    if (s.peserta.some((p) => p.no === targetNo)) {
      return res.status(400).json({ ok: false, message: `Urutan #${targetNo} sudah terisi.` });
    }
    s.peserta.push({
      no: targetNo,
      username: botUser ? botUser.username || null : info?.username || rawKey,
      backup_id: botUser ? ensureFallbackIdentity(botUser) : info?.backupId || null,
      chat_id: botUser?.id || info?.chatId || null,
      nama: finalNama,
      waktu: Date.now(),
    });
    s.peserta.sort((a, b) => a.no - b.no);
    saveDb();
    res.json({ ok: true, sesi: s });
  });

  router.post("/assesmen/:id/batal-peserta", (req, res) => {
    const db = getDb();
    const s = db.assesmen.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    const { username, nama } = req.body || {};
    s.peserta = s.peserta.filter((p) => !(p.nama === nama && (p.username || "") === (username || "")));
    saveDb();
    res.json({ ok: true, sesi: s });
  });

  router.post("/assesmen/:id/toggle-status", (req, res) => {
    const db = getDb();
    const s = db.assesmen.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    s.status = s.status === "aktif" ? "tutup" : "aktif";
    saveDb();
    res.json({ ok: true, sesi: s });
  });

  router.post("/assesmen/:id/antrian", async (req, res) => {
    const db = getDb();
    const s = db.assesmen.find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ ok: false, message: "Sesi tidak ditemukan." });
    const { action } = req.body || {};
    const sorted = [...s.peserta].sort((a, b) => a.no - b.no);

    if (action === "ulang") {
      s.antrian = { status: "belum", no_sekarang: null };
      saveDb();
      return res.json({ ok: true, sesi: s, message: "Antrian direset ke awal." });
    }

    if (!sorted.length) return res.status(400).json({ ok: false, message: "Belum ada peserta di sesi ini." });

    let nextIdx = 0;
    if (action === "lanjut" && s.antrian.no_sekarang !== null) {
      const curIdx = sorted.findIndex((p) => p.no === s.antrian.no_sekarang);
      nextIdx = curIdx + 1;
    }

    if (nextIdx >= sorted.length) {
      s.antrian = { status: "selesai", no_sekarang: null };
      saveDb();
      if (s.grup_id) {
        const grup = db.groups.find((g) => g.id === s.grup_id);
        await dispatchTelegramMessage({
          chatId: s.grup_id,
          targetLabel: grup?.title || String(s.grup_id),
          type: "antrian",
          text: `🏁 <b>${s.nama_materi}</b>\n\nAntrian assesmen sudah selesai semua. Terima kasih!`,
        });
      }
      return res.json({ ok: true, selesai: true, sesi: s, message: "Seluruh antrian selesai!" });
    }

    const peserta = sorted[nextIdx];
    const berikutnya = sorted[nextIdx + 1] || null;
    s.antrian = { status: "berjalan", no_sekarang: peserta.no };
    saveDb();

    const u = findBotUserByIdentifier(peserta.chat_id || peserta.backup_id || peserta.username);
    if (u) {
      await dispatchTelegramMessage({
        chatId: u.id,
        targetLabel: u.username ? `@${u.username}` : `${peserta.nama} (${ensureFallbackIdentity(u)})`,
        type: "antrian",
        text: `🔔 <b>Giliranmu Tiba!</b>\n📝 Assesmen: <b>${s.nama_materi}</b>\n🔢 Urutan: ke-<b>${peserta.no}</b>`,
        userId: u.id,
      });
    }

    if (s.grup_id) {
      const grup = db.groups.find((g) => g.id === s.grup_id);
      await dispatchTelegramMessage({
        chatId: s.grup_id,
        targetLabel: grup?.title || String(s.grup_id),
        type: "antrian",
        text:
          `📢 <b>${s.nama_materi}</b>\n👉 Giliran sekarang: <b>${peserta.nama}</b> (#${peserta.no}) — ` +
          formatTelegramMention(u, peserta.username ? `@${peserta.username}` : peserta.backup_id || peserta.nama) +
          (berikutnya ? `\n⏭ Bersiap: <b>${berikutnya.nama}</b> (#${berikutnya.no})` : ""),
      });
    }

    res.json({ ok: true, peserta, berikutnya, sesi: s });
  });

  router.delete("/assesmen/:id", (req, res) => {
    const db = getDb();
    const idx = db.assesmen.findIndex((x) => x.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, message: "Tidak ditemukan." });
    db.assesmen.splice(idx, 1);
    saveDb();
    res.json({ ok: true });
  });

  /* ── 8. BROADCAST & TERJADWAL (Superadmin) ── */
  router.get("/broadcast", requireSuperAdmin, (_req, res) => {
    const db = getDb();
    res.json({ ok: true, users: db.users, groups: db.groups, queue: db.broadcastQueue });
  });

  router.post("/broadcast/send", requireSuperAdmin, async (req: AuthedRequest, res) => {
    const { target, targetId, text, photoBase64 } = req.body || {};
    if (!text && !photoBase64) {
      return res.status(400).json({ ok: false, message: "Isi pesan atau lampiran gambar wajib diisi." });
    }
    const db = getDb();
    let targets: Array<{ id: number; label: string }> = [];
    if (target === "users") targets = db.users.map((u) => ({ id: u.id, label: `@${u.username || u.first_name}` }));
    else if (target === "groups") targets = db.groups.map((g) => ({ id: g.id, label: g.title }));
    else if (target === "user_id") targets = db.users.filter((u) => u.id === Number(targetId)).map((u) => ({ id: u.id, label: `@${u.username || u.first_name}` }));
    else if (target === "group_id") targets = db.groups.filter((g) => g.id === Number(targetId)).map((g) => ({ id: g.id, label: g.title }));
    else targets = [...db.users.map((u) => ({ id: u.id, label: `@${u.username || u.first_name}` })), ...db.groups.map((g) => ({ id: g.id, label: g.title }))];

    let successCount = 0;
    let failCount = 0;
    for (const t of targets) {
      const r = await dispatchTelegramMessage({
        chatId: t.id,
        targetLabel: t.label,
        type: "broadcast",
        text: text || "",
        photoBase64: photoBase64 || null,
      });
      if (r.ok) successCount++;
      else failCount++;
    }

    writeLog("BROADCAST", `@${req.adminUser!.username} → ${target} (${successCount} terkirim, ${failCount} gagal)`);
    res.json({ ok: true, successCount, failCount });
  });

  router.post("/broadcast/schedule", requireSuperAdmin, (req: AuthedRequest, res) => {
    const { target, targetId, label, text, waktuIso } = req.body || {};
    const waktu = new Date(waktuIso).getTime();
    if (!text || isNaN(waktu) || waktu <= Date.now()) {
      return res.status(400).json({ ok: false, message: "Isi pesan dan waktu masa depan yang valid." });
    }
    const db = getDb();
    const item = {
      id: `bc_${Date.now()}`,
      target: target || "all",
      targetId: targetId ? Number(targetId) : null,
      label: label || target || "all",
      konten: { text },
      waktu,
      createdBy: req.adminUser!.username,
      createdAt: Date.now(),
    };
    db.broadcastQueue.push(item);
    saveDb();
    writeLog("BROADCAST_JADWAL", `@${req.adminUser!.username} menjadwalkan broadcast ke ${item.label}`);
    res.json({ ok: true, item });
  });

  router.delete("/broadcast/schedule/:id", requireSuperAdmin, (req, res) => {
    const db = getDb();
    const idx = db.broadcastQueue.findIndex((x) => x.id === req.params.id);
    if (idx === -1) return res.status(404).json({ ok: false, message: "Jadwal tidak ditemukan." });
    db.broadcastQueue.splice(idx, 1);
    saveDb();
    res.json({ ok: true });
  });

  /* ── 9. SANTRI, JURUSAN, IDENTITAS CADANGAN, ADMIN & JADWAL ── */
  router.get("/users", (_req, res) => {
    syncNilaiUsernamesFromUsers({ save: true });
    const db = getDb();
    for (const u of db.users) ensureFallbackIdentity(u);
    const santriNilaiMap = new Map<string, { no_induk: string; nama: string; kelas: string; username: string | null; chat_id: number | null }>();
    for (const m of db.nilai) {
      for (const ko of m.kelas || []) {
        for (const [kelasKey, arr] of Object.entries(ko)) {
          if (!Array.isArray(arr)) continue;
          for (const s of arr) {
            const key = `${s.no_induk || ""}::${s.nama.toLowerCase()}`;
            if (!santriNilaiMap.has(key)) {
              santriNilaiMap.set(key, {
                no_induk: s.no_induk,
                nama: s.nama,
                kelas: kelasKey,
                username: s.username || null,
                chat_id: s.chat_id || null,
              });
            }
          }
        }
      }
    }
    res.json({
      ok: true,
      users: db.users,
      groups: db.groups,
      jurusanMap: KELAS_KE_JURUSAN,
      settings: db.settings || { dailyUsernameReminderEnabled: true },
      santriNilaiOptions: [...santriNilaiMap.values()].sort((a, b) => a.nama.localeCompare(b.nama)),
    });
  });

  router.post("/users/sync-nilai", (req: AuthedRequest, res) => {
    const { syncedRows, updatedUsernames } = syncNilaiUsernamesFromUsers({ save: true });
    if (syncedRows > 0) {
      writeLog(
        "SYNC_NILAI_USERNAME",
        `@${req.adminUser!.username} menyinkronkan identitas & username nilai (${syncedRows} baris, ${updatedUsernames} username diperbarui)`,
      );
    }
    res.json({
      ok: true,
      syncedRows,
      updatedUsernames,
      message:
        syncedRows > 0
          ? `Sinkronisasi selesai: ${syncedRows} baris nilai disinkronkan (${updatedUsernames} username diperbarui dari data santri Telegram).`
          : "Seluruh username & identitas nilai sudah sinkron dengan data santri.",
    });
  });

  router.post("/users/set-jurusan", requireSuperAdmin, async (req: AuthedRequest, res) => {
    const identifier = req.body?.userId || req.body?.username;
    const kode = String(req.body?.kode || "").toLowerCase();
    const jurusan = KELAS_KE_JURUSAN[kode];
    if (!identifier || !jurusan) return res.status(400).json({ ok: false, message: "Identitas user atau kode jurusan tidak valid." });

    const user = findBotUserByIdentifier(identifier);
    if (!user) return res.status(404).json({ ok: false, message: "User belum terdaftar di bot." });

    user.jurusan = jurusan;
    saveDb();
    const label = user.username ? `@${user.username}` : `${getUserDisplayName(user)} (${ensureFallbackIdentity(user)})`;
    writeLog("SET_JURUSAN", `@${req.adminUser!.username} mengubah jurusan ${label} → ${jurusan}`);

    await dispatchTelegramMessage({
      chatId: user.id,
      targetLabel: label,
      type: "notif",
      text: `📚 <b>Jurusan kamu telah diset oleh admin.</b>\nJurusan: <b>${jurusan}</b>`,
      userId: user.id,
    });
    res.json({ ok: true, jurusan });
  });

  router.post("/users/simulate-start", async (req: AuthedRequest, res) => {
    const first_name = String(req.body?.first_name || "").trim();
    const last_name = String(req.body?.last_name || "").trim() || undefined;
    const username = String(req.body?.username || "").replace(/^@/, "").trim() || undefined;
    const city = String(req.body?.city || "").trim() || undefined;
    if (!first_name) return res.status(400).json({ ok: false, message: "Nama depan wajib diisi." });

    const db = getDb();
    const customId = Number(req.body?.id) || Math.max(200010, ...db.users.map((u) => u.id)) + 1;
    const result = await registerOrSyncTelegramUser({
      id: customId,
      first_name,
      last_name,
      username,
    });
    if (city) {
      result.user.city = city;
      saveDb();
    }
    writeLog(
      "USER_START",
      `@${req.adminUser!.username} mendaftarkan /start user ${getUserDisplayName(result.user)} (${result.user.username ? `@${result.user.username}` : result.backupId})`,
    );
    res.json({ ok: true, user: result.user, backupId: result.backupId });
  });

  router.post("/users/reminder-settings", requireSuperAdmin, (req: AuthedRequest, res) => {
    const db = getDb();
    const enabled = Boolean(req.body?.dailyUsernameReminderEnabled);
    db.settings = { ...(db.settings || {}), dailyUsernameReminderEnabled: enabled };
    saveDb();
    writeLog("REMINDER_SETTINGS", `@${req.adminUser!.username} mengubah pengingat username harian → ${enabled ? "AKTIF" : "NONAKTIF"}`);
    res.json({ ok: true, settings: db.settings });
  });

  router.post("/users/send-username-reminders", async (req: AuthedRequest, res) => {
    const force = Boolean(req.body?.force);
    const summary = await runDailyUsernameReminders({
      force,
      triggeredBy: req.adminUser!.username,
    });
    res.json({ ok: true, ...summary });
  });

  router.post("/users/:id/send-username-reminder", async (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const db = getDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user) return res.status(404).json({ ok: false, message: "User tidak ditemukan." });
    if (user.username) return res.status(400).json({ ok: false, message: `@${user.username} sudah memiliki username.` });

    const r = await sendUsernameReminderToUser(user, { force: true, triggeredBy: req.adminUser!.username });
    if (!r.sent) {
      const reason = String(r.reason || "");
      const friendly =
        /chat not found|dispatch_failed/i.test(reason)
          ? "Notifikasi belum dapat dikirim karena santri ini belum memulai chat (/start) dengan bot Telegram."
          : /blocked|deactivated/i.test(reason)
            ? "Notifikasi tidak terkirim karena bot Telegram sedang diblokir oleh santri ini."
            : "Notifikasi Telegram belum dapat dikirim saat ini. Pastikan bot aktif dan santri sudah mengirim /start.";
      return res.status(500).json({ ok: false, message: friendly });
    }
    res.json({ ok: true, user });
  });

  router.post("/users/:id/dismiss-username-notif", async (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const r = await dismissUsernameReminder(userId, req.body?.by || `@${req.adminUser!.username}`);
    if (!r.ok) return res.status(404).json({ ok: false, message: "User tidak ditemukan." });
    res.json({ ok: true, user: r.user });
  });

  router.post("/users/:id/restore-username-notif", (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const r = restoreUsernameReminder(userId, req.adminUser!.username);
    if (!r.ok) return res.status(404).json({ ok: false, message: "User tidak ditemukan." });
    res.json({ ok: true, user: r.user });
  });

  router.post("/users/:id/set-username", async (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const r = await assignUsernameAndSync(userId, req.body?.username, `@${req.adminUser!.username}`);
    if (!r.ok) return res.status(400).json({ ok: false, message: r.message });
    res.json({ ok: true, user: r.user });
  });

  router.post("/users/:id/link-santri", (req: AuthedRequest, res) => {
    const userId = Number(req.params.id);
    const noInduk = String(req.body?.no_induk || "").trim();
    if (!noInduk) return res.status(400).json({ ok: false, message: "No. Induk santri wajib dipilih." });
    const r = linkUserToSantriNilai(userId, noInduk, req.adminUser!.username);
    if (!r.ok) return res.status(400).json({ ok: false, message: r.message });
    res.json({ ok: true, santriNama: r.santriNama });
  });

  router.get("/admins", requireSuperAdmin, (_req, res) => {
    const db = getDb();
    res.json({
      ok: true,
      admins: db.admins.map((a) => ({ ...a, levelLabel: labelLevel(a.level) })),
    });
  });

  router.post("/admins", requireSuperAdmin, (req: AuthedRequest, res) => {
    const uname = String(req.body?.username || "").replace(/^@/, "").trim();
    const level = req.body?.level === "superadmin" ? "superadmin" : req.body?.level === "dosen" ? "dosen" : null;
    if (!uname || !level) return res.status(400).json({ ok: false, message: "Username dan level wajib valid." });

    const db = getDb();
    const existing = db.admins.find((a) => a.username.toLowerCase() === uname.toLowerCase());
    if (existing) {
      existing.level = level;
    } else {
      db.admins.push({ username: uname, level, fromConfig: false, addedAt: Date.now() });
    }
    saveDb();
    writeLog("ADMIN_UPDATE", `@${req.adminUser!.username} mengatur @${uname} sebagai ${level}`);
    res.json({ ok: true });
  });

  router.delete("/admins/:username", requireSuperAdmin, (req: AuthedRequest, res) => {
    const target = req.params.username;
    if (target.toLowerCase() === req.adminUser!.username.toLowerCase()) {
      return res.status(400).json({ ok: false, message: "Tidak bisa menghapus akun sendiri." });
    }
    const db = getDb();
    const idx = db.admins.findIndex((a) => a.username.toLowerCase() === target.toLowerCase());
    if (idx === -1) return res.status(404).json({ ok: false, message: "Admin tidak ditemukan." });
    if (db.admins[idx].fromConfig) {
      return res.status(400).json({ ok: false, message: "Super admin utama dari config tidak bisa dihapus." });
    }
    db.admins.splice(idx, 1);
    saveDb();
    writeLog("ADMIN_HAPUS", `@${req.adminUser!.username} menghapus admin @${target}`);
    res.json({ ok: true });
  });

  router.get("/jadwal", (_req, res) => {
    res.json({ ok: true, data: getDb().jadwal });
  });

  /* ── 10. IMPORT CSV & LIVE GOOGLE SHEETS ── */
  router.get("/nilai/sheets", (req: AuthedRequest, res) => {
    const db = getDb();
    const sheets = (db.nilaiSheetSources || []).filter((s) =>
      isMatkulAllowedForUser(db, req.adminUser!, s.matkul),
    );
    res.json({ ok: true, sheets });
  });

  router.post("/nilai/sheets/inspect", async (req: AuthedRequest, res) => {
    const { sheetUrl, headerRowHint } = req.body || {};
    const parsedHint =
      headerRowHint !== undefined && headerRowHint !== null && headerRowHint !== ""
        ? Number(headerRowHint)
        : undefined;
    if (parsedHint !== undefined && (!Number.isInteger(parsedHint) || parsedHint < 1 || parsedHint > 30)) {
      return res.status(400).json({ ok: false, message: "Nomor baris header harus berupa angka 1–30." });
    }

    const fetched = await fetchGoogleSheetCsv(String(sheetUrl || ""));
    if (!fetched.ok) {
      return res.status(fetched.status).json({ ok: false, message: fetched.message });
    }

    const parsed = parseSpreadsheetCsv(fetched.csvText, { headerRowHint: parsedHint });
    if (!parsed.headers.length) {
      return res.status(400).json({
        ok: false,
        message: "Spreadsheet kosong atau header tabel tidak dapat dibaca.",
      });
    }

    const suggestedMapping = autoDetectNilaiMapping(parsed.headers, parsed.rows, {
      tugasWeightHint: parsed.tugasWeightHint,
    });
    res.json({
      ok: true,
      exportCsvUrl: fetched.exportCsvUrl,
      headers: parsed.headers,
      rows: parsed.rows.slice(0, 6),
      totalRows: parsed.rows.length,
      rawPreviewRows: parsed.rawPreviewRows,
      detectedHeaderRow: parsed.detectedHeaderRow,
      suggestedMapping,
      ...(suggestedMapping.suggestedBobot ? { suggestedBobot: suggestedMapping.suggestedBobot } : {}),
      metadata: parsed.metadata,
    });
  });

  router.post("/nilai/sheets", async (req: AuthedRequest, res) => {
    const {
      id,
      matkul,
      kelasKey,
      dosen,
      sheetUrl,
      autoSyncMinutes,
      kirimNotif,
      headerRowHint,
      mapping,
      enabled,
      syncNow,
    } = req.body || {};

    const targetMatkul = String(matkul || "").trim();
    const targetKelas = String(kelasKey || "").trim().toLowerCase();
    const rawUrl = String(sheetUrl || "").trim();
    if (!targetMatkul || !targetKelas || !rawUrl) {
      return res.status(400).json({
        ok: false,
        message: "Mata kuliah, kelas, dan link Google Sheets wajib diisi.",
      });
    }

    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, targetMatkul)) {
      return res.status(403).json({
        ok: false,
        message:
          "Anda hanya dapat menautkan spreadsheet untuk mata kuliah yang Anda ampu. Tambahkan terlebih dahulu di daftar Mata Kuliah yang Diampu (/matkulku).",
      });
    }

    const normalized = normalizeGoogleSheetCsvUrl(rawUrl);
    if (!normalized.ok) {
      return res.status(400).json({ ok: false, message: normalized.message });
    }

    const reqMapping = (mapping || {}) as Partial<NilaiSheetColumnMapping>;
    const namaCol = String(reqMapping.namaCol || "").trim();
    if (!namaCol) {
      return res.status(400).json({
        ok: false,
        message: "Kolom Nama Santri wajib dipilih di pemetaan kolom.",
      });
    }

    const cleanPertemuanMap = Array.isArray(reqMapping.pertemuanMap)
      ? reqMapping.pertemuanMap
          .map((item) => ({
            header: String(item?.header || "").trim(),
            pKey: String(item?.pKey || "").replace(/^p/i, "").trim(),
          }))
          .filter((item) => item.header && /^\d{1,2}$/.test(item.pKey))
      : [];

    const cleanUjianMap = Array.isArray(reqMapping.ujianMap)
      ? reqMapping.ujianMap
          .map((item) => ({
            header: String(item?.header || "").trim(),
            key: String(item?.key || "")
              .toLowerCase()
              .replace(/[^a-z0-9_]+/g, "_")
              .replace(/^_+|_+$/g, ""),
            label: String(item?.label || "").trim() || undefined,
          }))
          .filter((item) => item.header && item.key)
      : [];

    const findUjianHeader = (k: string, fallback?: string) =>
      cleanUjianMap.find((u) => u.key === k)?.header || (fallback ? String(fallback).trim() : undefined);

    const utsQuizCol = findUjianHeader("uts_quiz", reqMapping.utsQuizCol);
    const utsPraktikCol = findUjianHeader("uts_praktik", reqMapping.utsPraktikCol);
    const uasQuizCol = findUjianHeader("uas_quiz", reqMapping.uasQuizCol);
    const uasPraktikCol = findUjianHeader("uas_praktik", reqMapping.uasPraktikCol);

    const cleanMapping: NilaiSheetColumnMapping = {
      namaCol,
      ...(reqMapping.noCol ? { noCol: String(reqMapping.noCol).trim() } : {}),
      ...(reqMapping.noIndukCol ? { noIndukCol: String(reqMapping.noIndukCol).trim() } : {}),
      ...(reqMapping.usernameCol ? { usernameCol: String(reqMapping.usernameCol).trim() } : {}),
      ...(reqMapping.komentarCol ? { komentarCol: String(reqMapping.komentarCol).trim() } : {}),
      ...(utsQuizCol ? { utsQuizCol } : {}),
      ...(utsPraktikCol ? { utsPraktikCol } : {}),
      ...(uasQuizCol ? { uasQuizCol } : {}),
      ...(uasPraktikCol ? { uasPraktikCol } : {}),
      ...(cleanUjianMap.length ? { ujianMap: cleanUjianMap } : {}),
      pertemuanMap: cleanPertemuanMap,
    };

    const parsedHint =
      headerRowHint !== undefined && headerRowHint !== null && headerRowHint !== ""
        ? Number(headerRowHint)
        : null;
    const validIntervals = new Set([0, 5, 15, 30, 60]);
    const intervalNum = Number(autoSyncMinutes);
    const cleanInterval = validIntervals.has(intervalNum) ? intervalNum : 15;

    if (!Array.isArray(db.nilaiSheetSources)) db.nilaiSheetSources = [];
    const existingById = id ? db.nilaiSheetSources.find((s) => s.id === String(id)) : undefined;
    const existingByPair = db.nilaiSheetSources.find(
      (s) => s.matkul.toLowerCase() === targetMatkul.toLowerCase() && s.kelasKey.toLowerCase() === targetKelas,
    );
    const target = existingById || existingByPair;

    const cleanDosen = resolveDosenDisplayName(db, req.adminUser!, typeof dosen === "string" ? dosen : undefined);
    let savedSource: NilaiSheetSource;

    if (target) {
      target.matkul = targetMatkul;
      target.kelasKey = targetKelas;
      target.dosen = cleanDosen;
      target.sheetUrl = rawUrl;
      target.exportCsvUrl = normalized.exportCsvUrl;
      target.headerRowHint = parsedHint && Number.isInteger(parsedHint) ? parsedHint : null;
      target.mapping = cleanMapping;
      target.autoSyncMinutes = cleanInterval;
      target.enabled = enabled !== false;
      target.kirimNotif = Boolean(kirimNotif);
      target.updatedAt = Date.now();
      savedSource = target;
    } else {
      savedSource = {
        id: `sheet_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        matkul: targetMatkul,
        kelasKey: targetKelas,
        dosen: cleanDosen,
        sheetUrl: rawUrl,
        exportCsvUrl: normalized.exportCsvUrl,
        headerRowHint: parsedHint && Number.isInteger(parsedHint) ? parsedHint : null,
        mapping: cleanMapping,
        autoSyncMinutes: cleanInterval,
        enabled: enabled !== false,
        kirimNotif: Boolean(kirimNotif),
        createdBy: req.adminUser!.username,
        updatedAt: Date.now(),
        lastSyncedAt: null,
        lastSyncStatus: null,
        lastSyncSummary: null,
        lastError: null,
      };
      db.nilaiSheetSources.push(savedSource);
    }

    saveDb();
    writeLog(
      "NILAI_SHEET_SAVE",
      `@${req.adminUser!.username} menautkan Google Sheets untuk ${savedSource.matkul} (${savedSource.kelasKey.toUpperCase()})`,
    );

    let syncResult = null;
    if (syncNow !== false) {
      syncResult = await syncSingleNilaiSheet(savedSource, req.adminUser!.username, req.adminUser!.displayName);
    }

    res.json({
      ok: true,
      sheet: savedSource,
      syncResult,
    });
  });

  router.post("/nilai/sheets/:id/sync", async (req: AuthedRequest, res) => {
    const db = getDb();
    const source = (db.nilaiSheetSources || []).find((s) => s.id === req.params.id);
    if (!source) {
      return res.status(404).json({ ok: false, message: "Tautan spreadsheet tidak ditemukan." });
    }
    if (!isMatkulAllowedForUser(db, req.adminUser!, source.matkul)) {
      return res.status(403).json({ ok: false, message: "Anda tidak memiliki izin untuk menyinkronkan mata kuliah ini." });
    }

    const result = await syncSingleNilaiSheet(source, req.adminUser!.username, req.adminUser!.displayName);
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, message: result.message, sheet: source });
    }
    res.json({ ok: true, sheet: source, syncResult: result });
  });

  router.delete("/nilai/sheets/:id", (req: AuthedRequest, res) => {
    const db = getDb();
    const list = db.nilaiSheetSources || [];
    const idx = list.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ ok: false, message: "Tautan spreadsheet tidak ditemukan." });
    }
    const target = list[idx];
    if (!isMatkulAllowedForUser(db, req.adminUser!, target.matkul)) {
      return res.status(403).json({ ok: false, message: "Anda tidak memiliki izin untuk menghapus tautan mata kuliah ini." });
    }
    list.splice(idx, 1);
    db.nilaiSheetSources = list;
    saveDb();
    writeLog(
      "NILAI_SHEET_DELETE",
      `@${req.adminUser!.username} memutus tautan Google Sheets untuk ${target.matkul} (${target.kelasKey.toUpperCase()})`,
    );
    res.json({ ok: true });
  });

  router.post("/nilai/import-csv", async (req: AuthedRequest, res) => {
    const { matkul, dosen, kelasKey, csvText, kirimNotif, headerRowHint, mapping } = req.body || {};
    const targetMatkul = String(matkul || "").trim();
    const targetKelas = String(kelasKey || "").trim().toLowerCase();
    if (!targetMatkul || !targetKelas || !csvText) {
      return res.status(400).json({ ok: false, message: "Mata kuliah, kelas, dan file CSV wajib diisi." });
    }

    const db = getDb();
    if (!isMatkulAllowedForUser(db, req.adminUser!, targetMatkul)) {
      return res.status(403).json({
        ok: false,
        message:
          "Anda hanya dapat mengimpor nilai untuk mata kuliah yang Anda ampu. Tambahkan terlebih dahulu di daftar Mata Kuliah yang Diampu (/matkulku).",
      });
    }

    const result = await importNilaiFromCsvText({
      db,
      matkul: targetMatkul,
      kelasKey: targetKelas,
      dosen: resolveDosenDisplayName(db, req.adminUser!, typeof dosen === "string" ? dosen : undefined),
      actorUsername: req.adminUser!.username,
      actorDisplayName: req.adminUser!.displayName,
      csvText: String(csvText),
      kirimNotif: Boolean(kirimNotif),
      headerRowHint: headerRowHint ? Number(headerRowHint) : undefined,
      mappingOverride: mapping,
      sourceTag: "CSV",
    });

    if (!result.ok) {
      return res.status(result.status).json({ ok: false, message: result.message });
    }

    res.json(result);
  });

  router.post("/jadwal/import-csv", (req: AuthedRequest, res) => {
    const { jurusan, peminatan, csvText, replaceExisting } = req.body || {};
    const targetJurusan = String(jurusan || "PPL").trim();
    const targetPeminatan = String(peminatan || "").trim();
    if (!csvText) {
      return res.status(400).json({ ok: false, message: "File CSV jadwal wajib diisi." });
    }

    const { headers, rows } = parseSpreadsheetCsv(csvText);
    if (!headers.length || !rows.length) {
      return res.status(400).json({ ok: false, message: "File CSV kosong atau tidak valid." });
    }

    const findCol = (candidates: string[]) =>
      headers.find((h) => candidates.includes(h.toLowerCase().trim()));

    const colWeek = findCol(["week", "pekan", "minggu"]);
    const colHari = findCol(["hari", "day"]);
    const colTanggal = findCol(["tanggal", "date", "tgl"]);
    const colMapel = findCol(["mapel", "mata_kuliah", "mata kuliah", "matkul", "materi"]);

    if (!colHari || !colTanggal || !colMapel) {
      return res.status(400).json({
        ok: false,
        message: "Header CSV jadwal harus memiliki kolom: hari, tanggal, dan mapel.",
      });
    }

    const weekMap = new Map<number, Array<{ hari: string; tanggal: string; mapel: string }>>();
    let rowCount = 0;

    for (const row of rows) {
      const hari = (row[colHari] || "").trim();
      const tanggal = (row[colTanggal] || "").trim();
      const mapel = (row[colMapel] || "").trim();
      if (!hari || !tanggal || !mapel) continue;

      const wkNum = colWeek ? parseInt(row[colWeek], 10) || 1 : 1;
      if (!weekMap.has(wkNum)) weekMap.set(wkNum, []);
      weekMap.get(wkNum)!.push({ hari, tanggal, mapel });
      rowCount++;
    }

    if (!rowCount) {
      return res.status(400).json({ ok: false, message: "Tidak ada baris jadwal yang valid di CSV." });
    }

    const jadwalMingguan = [...weekMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([week, jadwal_harian]) => ({ week, jadwal_harian }));

    const db = getDb();
    const existing = db.jadwal.find(
      (j) =>
        j.jurusan.toLowerCase() === targetJurusan.toLowerCase() &&
        (j.peminatan || "").toLowerCase() === targetPeminatan.toLowerCase(),
    );

    if (existing) {
      if (replaceExisting) {
        existing.jadwal_mingguan = jadwalMingguan;
      } else {
        for (const newW of jadwalMingguan) {
          const oldW = existing.jadwal_mingguan.find((w) => w.week === newW.week);
          if (oldW) {
            for (const h of newW.jadwal_harian) {
              const idx = oldW.jadwal_harian.findIndex((x) => x.tanggal === h.tanggal);
              if (idx >= 0) oldW.jadwal_harian[idx] = h;
              else oldW.jadwal_harian.push(h);
            }
          } else {
            existing.jadwal_mingguan.push(newW);
          }
        }
        existing.jadwal_mingguan.sort((a, b) => a.week - b.week);
      }
    } else {
      db.jadwal.push({
        jurusan: targetJurusan,
        peminatan: targetPeminatan || undefined,
        jadwal_mingguan: jadwalMingguan,
      });
    }

    saveDb();
    writeLog(
      "JADWAL_IMPORT_CSV",
      `@${req.adminUser!.username} mengimpor CSV jadwal ${targetJurusan}${targetPeminatan ? ` - ${targetPeminatan}` : ""} (${rowCount} entri)`,
    );
    res.json({ ok: true, weekCount: jadwalMingguan.length, rowCount });
  });

  /* ── 10. ERROR LOGS & GEMINI AI AGENT (WITH SENSITIVE APPROVAL GATE) ── */
  router.post("/errors/report-client", (req: AuthedRequest, res) => {
    const { message, stack, route, severity, componentStack } = req.body || {};
    const cleanMsg = String(message || "").trim();
    if (!cleanMsg) {
      return res.status(400).json({ ok: false, message: "Pesan error tidak boleh kosong." });
    }
    const lowerNoise = `${cleanMsg}\n${typeof stack === "string" ? stack : ""}`.toLowerCase();
    if (
      lowerNoise.includes("websocket closed without opened") ||
      lowerNoise.includes("failed to connect to websocket") ||
      lowerNoise.includes("resizeobserver loop")
    ) {
      return res.json({ ok: true, id: null, ignored: true });
    }
    const entry = recordError({
      source: "client",
      severity: severity === "critical" || severity === "warn" ? severity : "error",
      code: "CLIENT_RUNTIME_ERROR",
      route: typeof route === "string" ? route.slice(0, 200) : "/",
      method: "UI",
      message: cleanMsg,
      stack: typeof stack === "string" ? stack : undefined,
      context: {
        actor: req.adminUser?.username,
        role: req.adminUser?.level,
        componentStack: typeof componentStack === "string" ? componentStack.slice(0, 1200) : undefined,
      },
    });
    res.json({ ok: true, id: entry?.id || null });
  });

  router.get("/errors", requireStaff, (req, res) => {
    const status = String(req.query.status || "all");
    const source = String(req.query.source || "all");
    const store = readErrorStore();
    const filtered = store.errors.filter((e) => {
      if (status === "open" && e.resolved) return false;
      if (status === "resolved" && !e.resolved) return false;
      if (source !== "all" && e.source !== source) return false;
      return true;
    });
    res.json({
      ok: true,
      errors: filtered,
      stats: {
        total: store.errors.length,
        open: store.errors.filter((e) => !e.resolved).length,
        resolved: store.errors.filter((e) => e.resolved).length,
        critical: store.errors.filter((e) => !e.resolved && e.severity === "critical").length,
      },
    });
  });

  router.post("/errors/:id/resolve", requireStaff, (req: AuthedRequest, res) => {
    const updated = resolveErrorEntry(String(req.params.id), req.adminUser!.username);
    if (!updated) return res.status(404).json({ ok: false, message: "Error log tidak ditemukan." });
    writeLog("ERROR_RESOLVE", `@${req.adminUser!.username} menandai error ${updated.id} selesai`);
    res.json({ ok: true, entry: updated });
  });

  router.post("/errors/:id/reopen", requireStaff, (req: AuthedRequest, res) => {
    const updated = reopenErrorEntry(String(req.params.id));
    if (!updated) return res.status(404).json({ ok: false, message: "Error log tidak ditemukan." });
    res.json({ ok: true, entry: updated });
  });

  router.delete("/errors/resolved", requireSuperAdmin, (req: AuthedRequest, res) => {
    const removed = clearResolvedErrorEntries();
    writeLog("ERROR_PRUNE", `@${req.adminUser!.username} membersihkan ${removed} error berstatus selesai`);
    res.json({ ok: true, removed });
  });

  router.get("/errors/export", requireStaff, (req, res) => {
    const format = String(req.query.format || "json").toLowerCase();
    if (format === "md" || format === "markdown") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      return res.send(buildHandoffMarkdown());
    }
    res.json(buildHandoffPayload());
  });

  router.get("/ai-agent/state", requireStaff, (_req, res) => {
    const aiStore = readAiAgentStore();
    const errorStore = readErrorStore();
    let patternsGuide = "";
    try {
      const p = path.resolve(process.cwd(), "AI_AGENT_PATTERNS.md");
      if (fs.existsSync(p)) patternsGuide = fs.readFileSync(p, "utf-8");
    } catch {
      patternsGuide = "";
    }
    res.json({
      ok: true,
      health: inspectSystemHealth(),
      runs: aiStore.runs,
      approvals: aiStore.approvals,
      errors: errorStore.errors,
      patternsGuide,
      geminiConfigured: Boolean(
        (process.env.GEMINI_API_KEY || "").trim() &&
          process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY",
      ),
    });
  });

  router.post("/ai-agent/analyze", requireStaff, async (req: AuthedRequest, res) => {
    const { prompt, errorId } = req.body || {};
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt && !errorId) {
      return res.status(400).json({ ok: false, message: "Masukkan pertanyaan atau pilih error yang ingin dianalisis." });
    }
    const result = await runAiAgentAnalysis({
      actor: req.adminUser!.username,
      prompt: cleanPrompt || `Analisis akar masalah dan solusi untuk error ${errorId}`,
      errorId: typeof errorId === "string" && errorId ? errorId : undefined,
    });
    if (!result.ok) {
      const rawErr = String(result.error || "");
      const friendlyAiMsg = /GEMINI_API_KEY|API_KEY_INVALID|API key/i.test(rawErr)
        ? "Layanan AI belum siap digunakan karena konfigurasi API key di server belum lengkap. Silakan hubungi admin."
        : /quota|429|RESOURCE_EXHAUSTED/i.test(rawErr)
          ? "Layanan AI sedang mencapai batas permintaan. Silakan coba lagi beberapa saat lagi."
          : "Maaf, analisis AI sedang mengalami gangguan. Silakan coba lagi nanti.";
      return res.status(502).json({
        ok: false,
        message: friendlyAiMsg,
        run: result.run,
      });
    }
    res.json(result);
  });

  router.post("/ai-agent/approvals/:id/decide", requireSuperAdmin, async (req: AuthedRequest, res) => {
    const decision = req.body?.decision === "approve" ? "approve" : req.body?.decision === "reject" ? "reject" : null;
    if (!decision) {
      return res.status(400).json({ ok: false, message: "Keputusan harus 'approve' atau 'reject'." });
    }
    const result = await decideApprovalRequest({
      approvalId: String(req.params.id),
      decision,
      adminUsername: req.adminUser!.username,
      note: typeof req.body?.note === "string" ? req.body.note.slice(0, 400) : undefined,
    });
    res.status(result.ok ? 200 : result.statusCode || 400).json(result);
  });

  router.get("/ai-agent/export", requireStaff, (req, res) => {
    const format = String(req.query.format || "json").toLowerCase();
    if (format === "md" || format === "markdown") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      return res.send(buildHandoffMarkdown());
    }
    res.json(buildHandoffPayload());
  });

  return router;
}
