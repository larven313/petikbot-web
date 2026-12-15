export type AdminLevel = "superadmin" | "dosen";
export type SessionRole = "superadmin" | "dosen" | "santri";

export interface AdminEntry {
  username: string;
  level: AdminLevel;
  fromConfig?: boolean;
  addedAt: number;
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
  joinedAt: number;
  usernameReminder?: UsernameReminderState;
}

export interface BotGroup {
  id: number;
  title: string;
  type: "group" | "supergroup";
  jurusan?: string;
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

export type NotifMode = "user_dan_grup" | "user_saja" | "grup_saja" | "tidak";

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
  batas_global?: number | null;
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
  diproseOleh?: string | null;
  diproseAt?: number | null;
  catatan?: string | null;
  skenario?: KlaimSkenarioDipilih | null;
  bukti?: KlaimBukti | null;
  notifiedUsersCount?: number;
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

export type PresensiStatus = "hadir" | "terlambat" | "izin" | "alpha";

export interface PresensiEntri {
  username: string;
  backup_id?: string | null;
  chat_id?: number | null;
  nama: string;
  status: PresensiStatus;
  waktu: number;
  oleh?: string;
}

export interface PresensiSesi {
  dateKey: string;
  mapel: string;
  dibukaOleh: string;
  dibukaAt: number;
  batasAt: number;
  ditutup: boolean;
  ditutupAt?: number;
  peserta: PresensiEntri[];
}

export interface AjarMurid {
  username: string;
  nama: string;
  status: "menunggu" | "ya" | "tidak";
  kesimpulan?: string;
  at?: number;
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
    chat_id?: number;
  };
  murid: AjarMurid[];
  bukti: string[];
  keputusan?: {
    oleh: string;
    at: number;
    poin: number;
    catatan: string;
  };
}

export interface KelompokAnggota {
  no_induk?: string | null;
  username?: string | null;
  backup_id?: string | null;
  chat_id?: number | null;
  nama: string;
  nilai_rata?: number;
  matkul_sumber?: string;
  total_poin?: number;
  poin?: number;
  poin_normal?: number;
  skor?: number;
}

export interface KelompokGroup {
  no: number;
  nama: string;
  anggota: KelompokAnggota[];
}

export interface PeerReviewScore {
  dari_username: string;
  untuk_nama: string;
  skor: number;
  catatan?: string;
}

export interface KelompokSesi {
  id: string;
  nama_tugas: string;
  matkul: string | null;
  kelas: string | null;
  mode: "acak" | "santri" | "manual";
  jumlah_kelompok: number;
  kelompok: KelompokGroup[];
  peer_reviews: PeerReviewScore[];
  dibuat_oleh: string;
  dibuat_at: number;
  status?: string;
}

export interface AssesmenPeserta {
  no: number;
  username: string | null;
  backup_id?: string | null;
  chat_id?: number | null;
  nama: string;
  waktu: number;
  skor?: number;
}

export interface AssesmenSesi {
  id: string;
  nama_materi: string;
  kapasitas: number;
  mode: "manual" | "acak";
  kelas: string | null;
  matkul_acuan: string | null;
  status: "aktif" | "tutup";
  grup_id: number | null;
  peserta: AssesmenPeserta[];
  antrian: {
    status: "belum" | "berjalan" | "selesai";
    no_sekarang: number | null;
  };
  dibuat_oleh: string;
  dibuat_at: number;
}

export interface BroadcastQueueItem {
  id: string;
  target: "all" | "users" | "groups" | "group_id" | "user_id";
  targetId: number | null;
  label: string;
  konten: {
    text: string;
    photoName?: string | null;
  };
  waktu: number;
  createdBy: string;
  createdAt: number;
}

export interface JadwalHarian {
  hari: string;
  tanggal: string;
  mapel: string;
}

export interface JadwalMingguan {
  week: number;
  jadwal_harian: JadwalHarian[];
}

export interface JadwalJurusan {
  jurusan: string;
  peminatan?: string;
  jadwal_mingguan: JadwalMingguan[];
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

export interface BotSettings {
  dailyUsernameReminderEnabled: boolean;
  eligibleGiftNotifMap?: Record<string, string[]>;
  initialGiftEligibilitySweepDoneAt?: number | null;
}

export interface BotDatabase {
  admins: AdminEntry[];
  users: BotUser[];
  groups: BotGroup[];
  nilai: MatkulNilai[];
  snapshotNilai: MatkulNilai[];
  matkulAmpu: Record<string, string[]>;
  poin: PoinSantri[];
  poinNotifMode: Record<string, NotifMode>;
  hadiah: HadiahItem[];
  klaim: KlaimItem[];
  presensi: PresensiSesi[];
  ajar: AjarRequest[];
  kelompok: KelompokSesi[];
  assesmen: AssesmenSesi[];
  broadcastQueue: BroadcastQueueItem[];
  jadwal: JadwalJurusan[];
  logs: string[];
  outbox: TelegramOutboxMessage[];
  settings?: BotSettings;
  nilaiSheetSources?: NilaiSheetSource[];
  top3TemplateHistory?: Record<string, string[]>;
  top3AwardsLog?: Top3AwardRecord[];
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
