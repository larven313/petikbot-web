export type AdminLevel = "superadmin" | "dosen";
export type SessionRole = "superadmin" | "dosen" | "santri";

export interface SessionUser {
  username: string;
  displayName?: string;
  level: SessionRole;
  levelLabel: string;
  isSuperAdmin: boolean;
  isDosen?: boolean;
  isSantri?: boolean;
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

export type TabId =
  | "overview"
  | "nilai"
  | "poin"
  | "klaim"
  | "presensi"
  | "ajar"
  | "kelompok"
  | "assesmen"
  | "broadcast"
  | "directory"
  | "ai-agent"
  | "deploy";

export interface MatkulStat {
  matkul: string;
  dosen: string;
  totalSantri: number;
  sudahTautkan: number;
  nilaiTerisi: number;
  nilaiTotal: number;
}

export interface PoinLeaderboardItem {
  rank: number;
  key: string;
  username: string | null;
  backup_id: string | null;
  nama: string;
  no_induk: string | null;
  total_poin: number;
  riwayatCount: number;
  isSelf: boolean;
}

export interface MatkulChampion {
  matkul: string;
  dosen: string;
  isTaughtByUser: boolean;
  topSantriNama: string;
  topHandle: string;
  topRataRata: number | null;
  topHuruf: string | null;
  classAverage: number | null;
  totalSantri: number;
}

export interface TopStudentRow {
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
}

export interface PersonalMatkulBreakdown {
  key: string;
  label: string;
  score: number | null;
  classAvg: number | null;
  komentar: string;
  status: "bagus" | "cukup" | "kurang" | "kosong";
}

export interface PersonalMatkulStat {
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
  breakdown: PersonalMatkulBreakdown[];
}

export interface PersonalSantriStats {
  santri: {
    nama: string;
    no_induk: string | null;
    handle: string;
    kelas: string | null;
    totalPoin: number;
    poinRank: number | null;
    totalPoinParticipants: number;
  };
  overallRataRata: number | null;
  overallHuruf: string | null;
  bestMatkul: { matkul: string; rataRata: number | null; huruf: string | null; gapVsClass: number | null } | null;
  weakestMatkul: { matkul: string; rataRata: number | null; huruf: string | null; gapVsClass: number | null } | null;
  strengthSummary: string[];
  weaknessSummary: string[];
  matkuls: PersonalMatkulStat[];
}

export interface TelegramOutboxButton {
  text: string;
  callback_data: string;
}

export interface TelegramOutboxMessage {
  id: string;
  chatId: number | string;
  targetLabel: string;
  type: "otp" | "notif" | "broadcast" | "antrian" | "klaim" | "ajar" | "username_reminder" | "system";
  text: string;
  hasPhoto?: boolean;
  attachmentName?: string;
  attachmentKind?: "image" | "video" | "file";
  buttons?: TelegramOutboxButton[];
  userId?: number;
  deliveredViaBotApi: boolean;
  error?: string;
  at: number;
}

export interface OverviewResponse {
  ok: boolean;
  role: SessionRole;
  liveTelegramConfigured: boolean;
  users: {
    total: number;
    username: number;
    tanpaUsername: number;
    reminderAktif: number;
    reminderDismissed: number;
    jurusan: number;
    kota: number;
  };
  groups: number;
  matkulStats: MatkulStat[];
  pendingKlaim: number;
  ajarTerbuka: number;
  presensiAktif: { dateKey: string; mapel: string } | null;
  kelompokAktif: number;
  assesmenAktif: number;
  broadcastQueue: number;
  poinLeaderboard: PoinLeaderboardItem[];
  scoreBoard: {
    selectedMatkul: string;
    defaultMatkul: string;
    taughtMatkuls: string[];
    availableMatkuls: string[];
    matkulChampions: MatkulChampion[];
    topStudents: TopStudentRow[];
  };
  personalStats: PersonalSantriStats | null;
  santriDirectory: Array<{ key: string; nama: string; no_induk: string | null }>;
  errorSummary: {
    openCount: number;
    criticalCount: number;
    pendingApprovalsCount: number;
  } | null;
  recentKlaimNotifs?: KlaimItem[];
  logs: string[];
  outbox: TelegramOutboxMessage[];
}

export interface ErrorAiDiagnosis {
  analyzedAt: number;
  summary: string;
  rootCause: string;
  suggestedFix: string;
  model: string;
  relatedLogId?: string;
}

export interface ErrorLogEntry {
  id: string;
  timestamp: number;
  isoTime: string;
  source: "server" | "client" | "telegram" | "storage" | "ai_agent";
  severity: "error" | "warn" | "critical";
  code?: string;
  route?: string;
  method?: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
  fingerprint: string;
  occurrences: number;
  lastSeenAt: number;
  resolved: boolean;
  resolvedAt?: number;
  resolvedBy?: string;
  aiDiagnosis?: ErrorAiDiagnosis;
}

export type AiSensitiveActionType =
  | "recalculate_nilai_ranks"
  | "sync_snapshot_nilai"
  | "repair_fallback_identities"
  | "resolve_error_entries"
  | "send_admin_alert_telegram"
  | "prune_resolved_errors";

export interface AiApprovalRequest {
  id: string;
  createdAt: number;
  isoTime: string;
  requestedBy: string;
  errorId?: string;
  actionType: AiSensitiveActionType;
  title: string;
  problem: string;
  solution: string;
  impact: string;
  riskLevel: "sedang" | "tinggi";
  params?: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
  decidedBy?: string;
  decidedAt?: number;
  decisionNote?: string;
  executionResult?: string;
}

export interface AiAgentLogEntry {
  id: string;
  timestamp: number;
  isoTime: string;
  actor: string;
  model: string;
  mode: "error_analysis" | "system_audit" | "chat_inspect" | "sensitive_execution";
  prompt: string;
  errorId?: string;
  actionsTaken: string[];
  diagnosis: string;
  proposedSolution: string;
  sensitiveActionProposed?: {
    approvalId: string;
    actionType: AiSensitiveActionType;
    title: string;
    problem: string;
    solution: string;
    impact: string;
    riskLevel: "sedang" | "tinggi";
  } | null;
  status: "completed" | "awaiting_approval" | "executed" | "rejected" | "error";
  errorDetail?: string;
}

export interface AiAgentStateResponse {
  ok: boolean;
  geminiConfigured: boolean;
  health: {
    totalUsers: number;
    usersWithoutUsername: number;
    missingBackupUsers: number;
    matkulCount: number;
    brokenHurufCount: number;
    unlinkedSantriCount: number;
    snapshotDesync: boolean;
    pendingKlaim: number;
    openErrorsCount: number;
    resolvedErrorsCount: number;
  };
  runs: AiAgentLogEntry[];
  approvals: AiApprovalRequest[];
  errors: ErrorLogEntry[];
  patternsGuide: string;
}

export interface PertemuanNilai {
  nilai: number | null;
  komentar: string;
}

export interface SantriUjian {
  uts_quiz?: number | null;
  uts_praktik?: number | null;
  uas_quiz?: number | null;
  uas_praktik?: number | null;
  [key: string]: number | null | undefined;
}

export interface SantriNilai {
  no: number;
  no_induk: string;
  nama: string;
  username?: string | null;
  backup_id?: string | null;
  chat_id?: number | null;
  nilai_pertemuan: Record<string, PertemuanNilai>;
  ujian?: SantriUjian;
  uts_quiz?: number | null;
  uts_praktik?: number | null;
  uas_quiz?: number | null;
  uas_praktik?: number | null;
  "rata-rata"?: number | null;
  huruf?: string | null;
  peringkat?: number | null;
}

export interface BobotNilaiMatkul {
  mode: "rata_rata_semua" | "tugas_dan_ujian_avg" | "per_komponen";
  tugasPersen: number;
  ujianAvgPersen?: number;
  komponenUjianPersen?: Record<string, number>;
  bulatkanTugas?: boolean;
  desimal?: number;
  kosongSebagaiNol?: boolean;
}

export interface MatkulNilai {
  matkul: string;
  dosen: string;
  jumlah_pertemuan?: number;
  ujian_labels?: Record<string, string>;
  bobot_nilai?: BobotNilaiMatkul;
  kelas: Record<string, SantriNilai[]>[];
}

export interface PoinRiwayat {
  id: string;
  poin: number;
  alasan: string;
  dari: string;
  at: number;
}

export interface PoinSantri {
  username: string;
  backup_id?: string | null;
  chat_id?: number | null;
  nama: string;
  no_induk?: string | null;
  total_poin: number;
  riwayat: PoinRiwayat[];
}

export interface SantriOption {
  key: string;
  nama: string;
  username: string | null;
  backup_id: string | null;
  chat_id: number | null;
  no_induk: string | null;
  kelas: string | null;
  hasUsername: boolean;
  total_poin?: number;
}

export interface HadiahSkenario {
  id: string;
  nama: string;
  deskripsi?: string;
  opsi_lanjutan?: string[];
  butuh_input?: boolean;
  label_input?: string;
  placeholder_input?: string;
}

export interface HadiahItem {
  id: string;
  nama: string;
  deskripsi: string;
  poin: number;
  batas_tipe: "per_santri" | "global";
  batas: number;
  batas_global: number | null;
  aktif: boolean;
  skenario?: HadiahSkenario[];
}

export interface KlaimBuktiMedia {
  id: string;
  kind: "image" | "video" | "file";
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  uploadedAt: number;
}

export interface KlaimBukti {
  teks?: string | null;
  media: KlaimBuktiMedia[];
  updatedAt: number;
  updatedBy: string;
}

export interface KlaimSkenarioDipilih {
  skenario_id: string;
  skenario_nama: string;
  opsi_lanjutan?: string | null;
  detail_input?: string | null;
  diisiOleh?: string;
  diisiAt?: number;
}

export interface KlaimItem {
  id: string;
  username: string;
  backup_id?: string | null;
  chat_id?: number | null;
  nama: string;
  hadiah_id: string;
  hadiah_nama: string;
  poin: number;
  status: "pending" | "disetujui" | "ditolak";
  at: number;
  diproseOleh?: string;
  diproseAt?: number;
  catatan?: string | null;
  skenario?: KlaimSkenarioDipilih | null;
  bukti?: KlaimBukti | null;
  notifiedUsersCount?: number;
}

export interface Top3CandidateStudent {
  key: string;
  nama: string;
  username: string | null;
  backup_id: string | null;
  chat_id: number | null;
  no_induk: string | null;
  kelas: string;
  rataRata: number | null;
  huruf: string | null;
  peringkat: number | null;
  hasPointTarget: boolean;
}

export interface Top3AwardWinner {
  rank: 1 | 2 | 3;
  key: string;
  nama: string;
  username?: string | null;
  backup_id?: string | null;
  chat_id?: number | null;
  no_induk?: string | null;
  kelas?: string | null;
  rataRata?: number | null;
  huruf?: string | null;
  poin: number;
  alasan: string;
}

export interface Top3AwardRecord {
  id: string;
  matkul: string;
  kelasKey: string;
  groupId: number;
  groupTitle: string;
  templateId: string;
  pesan: string;
  winners: Top3AwardWinner[];
  sentBy: string;
  sentAt: number;
  deliveredViaBotApi: boolean;
}

export interface PresensiEntri {
  username: string;
  nama: string;
  status: "hadir" | "terlambat" | "izin" | "alpha";
  waktu: number;
  oleh?: string;
}

export interface PresensiSesi {
  dateKey: string;
  mapel: string;
  dibukaOleh: string;
  dibukaAt: number;
  ditutup: boolean;
  rekap: {
    hadir: number;
    terlambat: number;
    izin: number;
    alpha: number;
    list: PresensiEntri[];
  };
}

export interface AjarRequest {
  id: string;
  matkul: string;
  kelas: string;
  materi: string;
  status: "menunggu_konfirmasi" | "menunggu_keputusan" | "disetujui" | "ditolak";
  dibuat_at: number;
  pengajar: {
    username: string;
    nama: string;
    no_induk?: string;
  };
  murid: Array<{
    username: string;
    nama: string;
    status: "menunggu" | "ya" | "tidak";
    kesimpulan?: string;
  }>;
  bukti: string[];
  keputusan?: {
    oleh: string;
    at: number;
    poin: number;
    catatan: string;
  };
}

export interface KelompokSesi {
  id: string;
  nama_tugas: string;
  matkul: string | null;
  kelas: string | null;
  mode: "acak" | "santri" | "manual";
  jumlah_kelompok: number;
  dibuat_oleh: string;
  dibuat_at: number;
  kelompok: Array<{
    no: number;
    nama: string;
    anggota: Array<{
      username?: string | null;
      nama: string;
      nilai_rata?: number;
      poin?: number;
    }>;
  }>;
  peer_rekap: Array<{
    nama: string;
    anggota: Array<{
      nama: string;
      rata_peer: number | null;
      sudah_nilai: number;
      wajib_nilai: number;
    }>;
  }>;
}

export interface AssesmenSesi {
  id: string;
  nama_materi: string;
  kapasitas: number;
  mode: "manual" | "acak";
  kelas: string | null;
  status: "aktif" | "tutup";
  grup_id: number | null;
  peserta: Array<{
    no: number;
    username: string | null;
    backup_id?: string | null;
    chat_id?: number | null;
    nama: string;
    waktu: number;
    skor?: number;
  }>;
  antrian: {
    status: "belum" | "berjalan" | "selesai";
    no_sekarang: number | null;
  };
  dibuat_oleh: string;
}

export interface UsernameReminderState {
  enabled: boolean;
  dismissedAt?: number | null;
  lastSentAt?: number | null;
  lastSentDateKey?: string | null;
  totalSent: number;
}

export interface BotUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  backup_id?: string;
  no_induk?: string | null;
  city?: string;
  jurusan?: string;
  joinedAt?: number;
  usernameReminder?: UsernameReminderState;
}

export interface BotSettings {
  dailyUsernameReminderEnabled: boolean;
}

export interface SantriNilaiOption {
  no_induk: string;
  nama: string;
  kelas: string;
  username: string | null;
  chat_id: number | null;
}

export interface BotGroup {
  id: number;
  title: string;
  type: string;
  jurusan?: string;
}

export interface AdminEntry {
  username: string;
  level: AdminLevel;
  levelLabel: string;
  fromConfig?: boolean;
}

export interface BroadcastQueueItem {
  id: string;
  target: string;
  targetId: number | null;
  label: string;
  konten: { text: string };
  waktu: number;
  createdBy: string;
}

export interface JadwalJurusan {
  jurusan: string;
  peminatan?: string;
  jadwal_mingguan: Array<{
    week: number;
    jadwal_harian: Array<{
      hari: string;
      tanggal: string;
      mapel: string;
    }>;
  }>;
}

export interface NilaiSheetColumnMapping {
  namaCol: string;
  noCol?: string;
  noIndukCol?: string;
  usernameCol?: string;
  komentarCol?: string;
  utsQuizCol?: string;
  utsPraktikCol?: string;
  uasQuizCol?: string;
  uasPraktikCol?: string;
  ujianMap?: Array<{ header: string; key: string; label?: string }>;
  pertemuanMap: Array<{ header: string; pKey: string }>;
}

export interface NilaiSheetSource {
  id: string;
  matkul: string;
  kelasKey: string;
  dosen?: string;
  sheetUrl: string;
  exportCsvUrl: string;
  autoSyncMinutes: number;
  kirimNotif: boolean;
  headerRowHint?: number | null;
  mapping: NilaiSheetColumnMapping;
  enabled: boolean;
  lastSyncedAt?: number | null;
  lastSyncStatus?: "ok" | "error" | null;
  lastSyncSummary?: string | null;
  lastError?: string | null;
  createdBy: string;
  updatedAt: number;
}
