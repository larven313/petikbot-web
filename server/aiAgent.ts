import fs from "fs";
import path from "path";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { getDb, normalizeDatabase, recalcAllNilai, saveDb, writeLog } from "./store";
import {
  attachAiDiagnosis,
  clearResolvedErrorEntries,
  readAiAgentStore,
  readErrorStore,
  recordError,
  resolveErrorEntry,
  writeAiAgentStore,
} from "./errorLogger";
import { dispatchTelegramMessage } from "./telegram";
import type {
  AiAgentLogEntry,
  AiApprovalRequest,
  AiSensitiveActionType,
  ErrorLogEntry,
} from "./types";

const AGENT_MODEL = "gemini-4-hydrogen";

function readPatternsGuide(): string {
  try {
    const p = path.resolve(process.cwd(), "AI_AGENT_PATTERNS.md");
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, "utf-8").slice(0, 7500);
    }
  } catch {
    // ignore read error
  }
  return "PeTIK Bot Admin Web: Express + Vite React, multi-file JSON storage in DATA_DIR.";
}

export function inspectSystemHealth() {
  const db = getDb();
  const errorStore = readErrorStore();

  let brokenHurufCount = 0;
  let unlinkedSantriCount = 0;
  for (const m of db.nilai) {
    for (const ko of m.kelas || []) {
      for (const arr of Object.values(ko)) {
        if (!Array.isArray(arr)) continue;
        for (const s of arr) {
          if (s.huruf === "#ERROR!" || (s["rata-rata"] === null && Object.values(s.nilai_pertemuan || {}).some((v) => v?.nilai !== null))) {
            brokenHurufCount++;
          }
          if (!s.username && !s.backup_id && !s.chat_id) {
            unlinkedSantriCount++;
          }
        }
      }
    }
  }

  const snapshotDesync = JSON.stringify(db.nilai) !== JSON.stringify(db.snapshotNilai);
  const missingBackupUsers = db.users.filter((u) => !u.username && !u.backup_id).length;
  const openErrors = errorStore.errors.filter((e) => !e.resolved);
  const failedOutbox = db.outbox.filter((o) => o.error && !o.deliveredViaBotApi).slice(0, 8);

  return {
    totalUsers: db.users.length,
    usersWithoutUsername: db.users.filter((u) => !u.username).length,
    missingBackupUsers,
    matkulCount: db.nilai.length,
    brokenHurufCount,
    unlinkedSantriCount,
    snapshotDesync,
    pendingKlaim: db.klaim.filter((k) => k.status === "pending").length,
    openErrorsCount: openErrors.length,
    resolvedErrorsCount: errorStore.errors.length - openErrors.length,
    openErrorsSample: openErrors.slice(0, 8).map((e) => ({
      id: e.id,
      source: e.source,
      severity: e.severity,
      route: e.route,
      message: e.message,
      occurrences: e.occurrences,
    })),
    recentFailedOutbox: failedOutbox.map((o) => ({
      target: o.targetLabel,
      type: o.type,
      error: o.error,
    })),
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY belum dikonfigurasi di Secrets / environment server.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const VALID_ACTIONS: Set<AiSensitiveActionType> = new Set([
  "recalculate_nilai_ranks",
  "sync_snapshot_nilai",
  "repair_fallback_identities",
  "resolve_error_entries",
  "send_admin_alert_telegram",
  "prune_resolved_errors",
]);

interface AgentGeminiJson {
  diagnosis: string;
  rootCause: string;
  suggestedSolution: string;
  affectedFiles: string[];
  needsSensitiveAction: boolean;
  sensitiveAction: {
    actionType: AiSensitiveActionType;
    title: string;
    problem: string;
    solution: string;
    impact: string;
    riskLevel: "sedang" | "tinggi";
    targetErrorId?: string;
    alertMessage?: string;
  } | null;
}

export async function runAiAgentAnalysis(params: {
  actor: string;
  prompt: string;
  errorId?: string;
}): Promise<{ ok: boolean; run: AiAgentLogEntry; approval?: AiApprovalRequest; error?: string }> {
  const now = Date.now();
  const actionsTaken: string[] = [
    "Membaca panduan pola website (AI_AGENT_PATTERNS.md)",
    "Menginspeksi kesehatan data JSON (read-only)",
  ];

  const health = inspectSystemHealth();
  const errorStore = readErrorStore();
  let targetError: ErrorLogEntry | undefined;
  if (params.errorId) {
    targetError = errorStore.errors.find((e) => e.id === params.errorId);
    if (targetError) {
      actionsTaken.push(`Memuat detail error ${targetError.id} (${targetError.source})`);
    }
  }

  const patternsGuide = readPatternsGuide();
  const systemInstruction =
    `Kamu adalah AI Agent Gemini resmi untuk sistem PeTIK Bot Admin Web.\n` +
    `Tugasmu: menganalisis error sistem, memeriksa inkonsistensi file .json bot, dan merancang solusi yang akurat sesuai arsitektur website ini.\n` +
    `ATURAN KETAT:\n` +
    `1. Ikuti pola arsitektur dari AI_AGENT_PATTERNS.md di bawah ini.\n` +
    `2. JANGAN pernah menganggap aksi perubahan file .json, sinkronisasi nilai, penghapusan log, atau pengiriman pesan Telegram sebagai aksi aman — semua itu adalah AKSI SENSITIF.\n` +
    `3. Jika suatu perbaikan membutuhkan perubahan data/state di server, set needsSensitiveAction = true dan isi sensitiveAction dengan jelas dalam Bahasa Indonesia (problem, solution, impact, riskLevel) agar admin bisa menyetujui atau menolak terlebih dahulu.\n` +
    `4. Pilihan actionType yang tersedia hanya: "recalculate_nilai_ranks", "sync_snapshot_nilai", "repair_fallback_identities", "resolve_error_entries", "send_admin_alert_telegram", "prune_resolved_errors". Jika masalahnya berada di kode program atau eksternal dan tidak cocok dengan aksi otomatis di atas, set needsSensitiveAction = false dan jelaskan langkah perbaikan kode di suggestedSolution.\n\n` +
    `--- PANDUAN POLA WEBSITE ---\n${patternsGuide}`;

  const userPayload = JSON.stringify(
    {
      pertanyaanAdmin: params.prompt,
      targetError: targetError || null,
      systemHealthSnapshot: health,
    },
    null,
    2,
  );

  try {
    actionsTaken.push(`Memanggil model Gemini (${AGENT_MODEL}) untuk diagnosis terstruktur`);
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: AGENT_MODEL,
      contents: userPayload,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            diagnosis: { type: Type.STRING, description: "Ringkasan diagnosis masalah atau kondisi sistem." },
            rootCause: { type: Type.STRING, description: "Akar penyebab teknis berdasarkan log dan pola website." },
            suggestedSolution: { type: Type.STRING, description: "Solusi konkret langkah demi langkah." },
            affectedFiles: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Daftar file kode atau file .json yang relevan.",
            },
            needsSensitiveAction: {
              type: Type.BOOLEAN,
              description: "True jika AI Agent mengusulkan aksi sensitif yang memodifikasi data atau mengirim pesan.",
            },
            sensitiveAction: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                actionType: { type: Type.STRING },
                title: { type: Type.STRING },
                problem: { type: Type.STRING },
                solution: { type: Type.STRING },
                impact: { type: Type.STRING },
                riskLevel: { type: Type.STRING },
                targetErrorId: { type: Type.STRING },
                alertMessage: { type: Type.STRING },
              },
            },
          },
          required: ["diagnosis", "rootCause", "suggestedSolution", "affectedFiles", "needsSensitiveAction"],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "{}").trim()) as AgentGeminiJson;

    let createdApproval: AiApprovalRequest | undefined;
    if (
      parsed.needsSensitiveAction &&
      parsed.sensitiveAction &&
      VALID_ACTIONS.has(parsed.sensitiveAction.actionType)
    ) {
      const sa = parsed.sensitiveAction;
      createdApproval = {
        id: `apr_${now}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        isoTime: new Date(now).toISOString(),
        requestedBy: params.actor,
        errorId: sa.targetErrorId || targetError?.id,
        actionType: sa.actionType,
        title: sa.title || sa.actionType,
        problem: sa.problem || parsed.diagnosis,
        solution: sa.solution || parsed.suggestedSolution,
        impact: sa.impact || "Memodifikasi berkas data JSON di folder bot.",
        riskLevel: sa.riskLevel === "tinggi" ? "tinggi" : "sedang",
        params: {
          targetErrorId: sa.targetErrorId || targetError?.id || null,
          alertMessage: sa.alertMessage || null,
        },
        status: "pending",
      };
      actionsTaken.push(`Mengajukan izin aksi sensitif (${createdApproval.actionType}) ke admin`);
    }

    const runEntry: AiAgentLogEntry = {
      id: `ai_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      isoTime: new Date(now).toISOString(),
      actor: params.actor,
      model: AGENT_MODEL,
      mode: targetError ? "error_analysis" : params.prompt.toLowerCase().includes("audit") ? "system_audit" : "chat_inspect",
      prompt: params.prompt,
      errorId: targetError?.id,
      actionsTaken,
      diagnosis: `${parsed.diagnosis}${parsed.rootCause ? `\n\nAkar Masalah: ${parsed.rootCause}` : ""}`,
      proposedSolution:
        parsed.suggestedSolution +
        (parsed.affectedFiles?.length ? `\n\nFile terkait: ${parsed.affectedFiles.join(", ")}` : ""),
      sensitiveActionProposed: createdApproval
        ? {
            approvalId: createdApproval.id,
            actionType: createdApproval.actionType,
            title: createdApproval.title,
            problem: createdApproval.problem,
            solution: createdApproval.solution,
            impact: createdApproval.impact,
            riskLevel: createdApproval.riskLevel,
          }
        : null,
      status: createdApproval ? "awaiting_approval" : "completed",
    };

    const store = readAiAgentStore();
    store.runs.unshift(runEntry);
    if (createdApproval) {
      store.approvals.unshift(createdApproval);
    }
    writeAiAgentStore(store);

    if (targetError) {
      attachAiDiagnosis(targetError.id, {
        analyzedAt: now,
        summary: parsed.diagnosis,
        rootCause: parsed.rootCause,
        suggestedFix: parsed.suggestedSolution,
        model: AGENT_MODEL,
        relatedLogId: runEntry.id,
      });
    }

    writeLog(
      "AI_AGENT",
      `@${params.actor} menjalankan AI Agent (${runEntry.mode})${createdApproval ? ` — menunggu persetujuan aksi ${createdApproval.actionType}` : ""}`,
    );

    return { ok: true, run: runEntry, approval: createdApproval };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Gagal menghubungi Gemini API";
    actionsTaken.push(`Gagal memanggil Gemini API: ${errMsg}`);
    recordError({
      source: "ai_agent",
      severity: "error",
      route: "/api/ai-agent/analyze",
      method: "POST",
      message: errMsg,
      stack: err instanceof Error ? err.stack : undefined,
      context: { actor: params.actor, errorId: params.errorId || null },
    });

    const failedRun: AiAgentLogEntry = {
      id: `ai_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      isoTime: new Date(now).toISOString(),
      actor: params.actor,
      model: AGENT_MODEL,
      mode: targetError ? "error_analysis" : "chat_inspect",
      prompt: params.prompt,
      errorId: targetError?.id,
      actionsTaken,
      diagnosis: "Eksekusi AI Agent terhenti karena kegagalan pemanggilan Gemini API.",
      proposedSolution: "Periksa GEMINI_API_KEY di panel Secrets atau kuota API, lalu ulangi analisis.",
      sensitiveActionProposed: null,
      status: "error",
      errorDetail: errMsg,
    };
    const store = readAiAgentStore();
    store.runs.unshift(failedRun);
    writeAiAgentStore(store);

    return { ok: false, run: failedRun, error: errMsg };
  }
}

export async function decideApprovalRequest(params: {
  approvalId: string;
  decision: "approve" | "reject";
  adminUsername: string;
  note?: string;
}): Promise<{ ok: boolean; statusCode?: number; message: string; approval?: AiApprovalRequest }> {
  const store = readAiAgentStore();
  const approval = store.approvals.find((a) => a.id === params.approvalId);
  if (!approval) {
    return { ok: false, statusCode: 404, message: "Permintaan persetujuan tidak ditemukan." };
  }
  if (approval.status !== "pending") {
    return { ok: false, statusCode: 400, message: `Permintaan ini sudah diputuskan (${approval.status}).` };
  }

  const now = Date.now();
  approval.decidedBy = params.adminUsername;
  approval.decidedAt = now;
  approval.decisionNote = params.note || undefined;

  if (params.decision === "reject") {
    approval.status = "rejected";
    approval.executionResult = "Ditolak oleh Super Admin. Tidak ada file yang diubah.";
    store.runs.unshift({
      id: `ai_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      isoTime: new Date(now).toISOString(),
      actor: params.adminUsername,
      model: AGENT_MODEL,
      mode: "sensitive_execution",
      prompt: `Penolakan aksi sensitif: ${approval.title}`,
      errorId: approval.errorId,
      actionsTaken: [`Super Admin @${params.adminUsername} menolak aksi ${approval.actionType}`],
      diagnosis: approval.problem,
      proposedSolution: approval.solution,
      sensitiveActionProposed: null,
      status: "rejected",
    });
    writeAiAgentStore(store);
    writeLog("AI_AGENT", `@${params.adminUsername} menolak aksi sensitif ${approval.actionType}`);
    return { ok: true, message: "Aksi sensitif ditolak dan dicatat ke log.", approval };
  }

  // Execute approved whitelisted action
  let resultSummary = "";
  try {
    const db = getDb();
    switch (approval.actionType) {
      case "recalculate_nilai_ranks": {
        recalcAllNilai(db.nilai);
        saveDb();
        resultSummary = `Berhasil menghitung ulang rata-rata, huruf mutu, dan peringkat pada ${db.nilai.length} mata kuliah.`;
        break;
      }
      case "sync_snapshot_nilai": {
        db.snapshotNilai = JSON.parse(JSON.stringify(db.nilai));
        saveDb();
        resultSummary = `Berhasil menyinkronkan nilai_snapshot.json dengan nilai.json (${db.nilai.length} mata kuliah).`;
        break;
      }
      case "repair_fallback_identities": {
        normalizeDatabase(db);
        saveDb();
        resultSummary = `Berhasil menormalisasi identitas cadangan (user_/ptk_) untuk ${db.users.length} pengguna.`;
        break;
      }
      case "resolve_error_entries": {
        const targetId = String(approval.params?.targetErrorId || approval.errorId || "");
        if (targetId) {
          const resolved = resolveErrorEntry(targetId, `ai_approved:${params.adminUsername}`);
          resultSummary = resolved
            ? `Error ${targetId} ditandai selesai setelah persetujuan admin.`
            : `Error ${targetId} tidak ditemukan atau sudah selesai.`;
        } else {
          const errStore = readErrorStore();
          let cnt = 0;
          for (const e of errStore.errors) {
            if (!e.resolved) {
              resolveErrorEntry(e.id, `ai_approved:${params.adminUsername}`);
              cnt++;
            }
          }
          resultSummary = `Menandai ${cnt} error terbuka sebagai selesai.`;
        }
        break;
      }
      case "prune_resolved_errors": {
        const removed = clearResolvedErrorEntries();
        resultSummary = `Menghapus ${removed} error berstatus selesai dari error_logs.json.`;
        break;
      }
      case "send_admin_alert_telegram": {
        const adminUser = db.users.find(
          (u) => (u.username || "").toLowerCase() === params.adminUsername.toLowerCase(),
        );
        const targetChatId = adminUser?.id || Number(process.env.ADMIN_CHAT_ID || 0);
        if (!targetChatId) {
          throw new Error("Chat ID admin tidak ditemukan untuk mengirim peringatan Telegram.");
        }
        const msgText =
          String(approval.params?.alertMessage || "").trim() ||
          `⚠️ <b>Notifikasi AI Agent PeTIK</b>\nMasalah: ${approval.problem}\nSolusi: ${approval.solution}`;
        const sent = await dispatchTelegramMessage({
          chatId: targetChatId,
          targetLabel: `@${params.adminUsername}`,
          type: "system",
          text: msgText,
          userId: adminUser?.id,
        });
        resultSummary = sent.viaBotApi
          ? `Pesan peringatan Telegram terkirim ke @${params.adminUsername}.`
          : `Pesan peringatan dicatat ke outbox (live Telegram tidak aktif atau chat_id placeholder).`;
        break;
      }
    }

    approval.status = "approved";
    approval.executionResult = resultSummary;
    store.runs.unshift({
      id: `ai_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      isoTime: new Date(now).toISOString(),
      actor: params.adminUsername,
      model: AGENT_MODEL,
      mode: "sensitive_execution",
      prompt: `Persetujuan aksi sensitif: ${approval.title}`,
      errorId: approval.errorId,
      actionsTaken: [
        `Super Admin @${params.adminUsername} menyetujui ${approval.actionType}`,
        resultSummary,
      ],
      diagnosis: approval.problem,
      proposedSolution: approval.solution,
      sensitiveActionProposed: null,
      status: "executed",
    });
    writeAiAgentStore(store);
    writeLog("AI_AGENT", `@${params.adminUsername} menyetujui & menjalankan ${approval.actionType}: ${resultSummary}`);
    return { ok: true, message: resultSummary, approval };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Gagal mengeksekusi aksi sensitif";
    approval.executionResult = `Gagal: ${errMsg}`;
    recordError({
      source: "ai_agent",
      severity: "error",
      route: "/api/ai-agent/approvals/decide",
      method: "POST",
      message: errMsg,
      stack: err instanceof Error ? err.stack : undefined,
      context: { approvalId: approval.id, actionType: approval.actionType },
    });
    writeAiAgentStore(store);
    return { ok: false, statusCode: 500, message: errMsg, approval };
  }
}
