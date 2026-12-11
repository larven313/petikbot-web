import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DATA_DIR } from "./dataDir";
import type { AiAgentLogEntry, AiApprovalRequest, ErrorLogEntry } from "./types";

const ERROR_LOGS_FILE = path.join(DATA_DIR, "error_logs.json");
const AI_LOGS_FILE = path.join(DATA_DIR, "ai_agent_logs.json");
const AI_HANDOFF_JSON_FILE = path.join(DATA_DIR, "AI_HANDOFF_REPORT.json");

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath: string, payload: unknown): void {
  ensureDir();
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
}

export function readErrorStore(): { errors: ErrorLogEntry[] } {
  const parsed = readJsonSafe<{ errors?: ErrorLogEntry[] }>(ERROR_LOGS_FILE, { errors: [] });
  return { errors: Array.isArray(parsed.errors) ? parsed.errors : [] };
}

export function writeErrorStore(data: { errors: ErrorLogEntry[] }): void {
  const trimmed = data.errors.slice(0, 300);
  writeJsonSafe(ERROR_LOGS_FILE, { errors: trimmed });
  syncAiHandoffFile();
}

export function readAiAgentStore(): { runs: AiAgentLogEntry[]; approvals: AiApprovalRequest[] } {
  const parsed = readJsonSafe<{ runs?: AiAgentLogEntry[]; approvals?: AiApprovalRequest[] }>(AI_LOGS_FILE, {
    runs: [],
    approvals: [],
  });
  return {
    runs: Array.isArray(parsed.runs) ? parsed.runs : [],
    approvals: Array.isArray(parsed.approvals) ? parsed.approvals : [],
  };
}

export function writeAiAgentStore(data: { runs: AiAgentLogEntry[]; approvals: AiApprovalRequest[] }): void {
  writeJsonSafe(AI_LOGS_FILE, {
    runs: data.runs.slice(0, 200),
    approvals: data.approvals.slice(0, 100),
  });
  syncAiHandoffFile();
}

export interface RecordErrorInput {
  source: ErrorLogEntry["source"];
  severity?: ErrorLogEntry["severity"];
  code?: string;
  route?: string;
  method?: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
}

export function recordError(input: RecordErrorInput): ErrorLogEntry | null {
  try {
    const cleanMsg = String(input.message || "Unknown error").slice(0, 1200);
    const severity: ErrorLogEntry["severity"] = input.severity || "error";
    const fingerprint = crypto
      .createHash("sha1")
      .update(`${input.source}|${input.route || ""}|${input.code || ""}|${cleanMsg.slice(0, 200)}`)
      .digest("hex")
      .slice(0, 12);

    const store = readErrorStore();
    const now = Date.now();
    const existing = store.errors.find((e) => !e.resolved && e.fingerprint === fingerprint);
    if (existing) {
      existing.occurrences += 1;
      existing.lastSeenAt = now;
      if (input.stack && !existing.stack) existing.stack = String(input.stack).slice(0, 4000);
      if (input.context) existing.context = { ...(existing.context || {}), ...input.context };
      writeErrorStore(store);
      return existing;
    }

    const entry: ErrorLogEntry = {
      id: `err_${now}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
      isoTime: new Date(now).toISOString(),
      source: input.source,
      severity,
      code: input.code,
      route: input.route,
      method: input.method,
      message: cleanMsg,
      stack: input.stack ? String(input.stack).slice(0, 4000) : undefined,
      context: input.context,
      fingerprint,
      occurrences: 1,
      lastSeenAt: now,
      resolved: false,
    };
    store.errors.unshift(entry);
    writeErrorStore(store);
    return entry;
  } catch {
    return null;
  }
}

export function resolveErrorEntry(id: string, resolvedBy: string): ErrorLogEntry | null {
  const store = readErrorStore();
  const entry = store.errors.find((e) => e.id === id);
  if (!entry) return null;
  entry.resolved = true;
  entry.resolvedAt = Date.now();
  entry.resolvedBy = resolvedBy;
  writeErrorStore(store);
  return entry;
}

export function reopenErrorEntry(id: string): ErrorLogEntry | null {
  const store = readErrorStore();
  const entry = store.errors.find((e) => e.id === id);
  if (!entry) return null;
  entry.resolved = false;
  entry.resolvedAt = undefined;
  entry.resolvedBy = undefined;
  writeErrorStore(store);
  return entry;
}

export function attachAiDiagnosis(
  errorId: string,
  diagnosis: NonNullable<ErrorLogEntry["aiDiagnosis"]>,
): ErrorLogEntry | null {
  const store = readErrorStore();
  const entry = store.errors.find((e) => e.id === errorId);
  if (!entry) return null;
  entry.aiDiagnosis = diagnosis;
  writeErrorStore(store);
  return entry;
}

export function clearResolvedErrorEntries(): number {
  const store = readErrorStore();
  const before = store.errors.length;
  store.errors = store.errors.filter((e) => !e.resolved);
  const removed = before - store.errors.length;
  if (removed > 0) writeErrorStore(store);
  return removed;
}

export function buildHandoffPayload() {
  const errorStore = readErrorStore();
  const aiStore = readAiAgentStore();
  const openErrors = errorStore.errors.filter((e) => !e.resolved);
  const resolvedErrors = errorStore.errors.filter((e) => e.resolved);
  const pendingApprovals = aiStore.approvals.filter((a) => a.status === "pending");

  return {
    schema: "petik-ai-handoff/v1",
    generatedAt: new Date().toISOString(),
    project: "PeTIK Telegram Bot & Web Admin Dashboard",
    patternGuideFile: "AI_AGENT_PATTERNS.md",
    dataDirectory: path.basename(DATA_DIR),
    architectureSummary: {
      stack: "React 19 + Vite + Tailwind v4 (src/) & Express + TypeScript (server/)",
      storage: "Multi-file native bot JSON store with mtimeMs auto-reload (server/store.ts)",
      roles: ["superadmin", "dosen", "santri"],
      fallbackIdentities: "user_<telegram_id> or ptk_<id> for users without public @username",
      sensitiveActionPolicy:
        "Any state-mutating AI recommendation requires explicit Super Admin approval with Problem, Solution, and Impact fields before execution.",
    },
    stats: {
      totalErrors: errorStore.errors.length,
      openErrors: openErrors.length,
      resolvedErrors: resolvedErrors.length,
      aiAgentRuns: aiStore.runs.length,
      pendingApprovals: pendingApprovals.length,
    },
    openErrors,
    recentlyResolvedErrors: resolvedErrors.slice(0, 15),
    pendingApprovals,
    aiAgentRuns: aiStore.runs.slice(0, 30),
  };
}

export function buildHandoffMarkdown(): string {
  const payload = buildHandoffPayload();
  const lines: string[] = [
    `# PeTIK AI Handoff Report (${payload.schema})`,
    `Generated: ${payload.generatedAt}`,
    `Pattern Guide: \`${payload.patternGuideFile}\``,
    "",
    `## Ringkasan Status`,
    `- Open Errors: ${payload.stats.openErrors}`,
    `- Resolved Errors: ${payload.stats.resolvedErrors}`,
    `- AI Agent Runs: ${payload.stats.aiAgentRuns}`,
    `- Pending Sensitive Approvals: ${payload.stats.pendingApprovals}`,
    "",
    `## Open Errors`,
  ];

  if (!payload.openErrors.length) {
    lines.push("_Tidak ada error terbuka saat ini._");
  } else {
    for (const err of payload.openErrors) {
      lines.push(`### [${err.severity.toUpperCase()}] ${err.id} (${err.source})`);
      lines.push(`- Time: ${err.isoTime} (Last seen: ${new Date(err.lastSeenAt).toISOString()}, Occurrences: ${err.occurrences})`);
      if (err.route) lines.push(`- Route: \`${err.method || "GET"} ${err.route}\``);
      if (err.code) lines.push(`- Code: \`${err.code}\``);
      lines.push(`- Message: ${err.message}`);
      if (err.stack) {
        lines.push("```text");
        lines.push(err.stack.split("\n").slice(0, 10).join("\n"));
        lines.push("```");
      }
      if (err.aiDiagnosis) {
        lines.push(`- **AI Diagnosis (${err.aiDiagnosis.model})**: ${err.aiDiagnosis.summary}`);
        lines.push(`- **Root Cause**: ${err.aiDiagnosis.rootCause}`);
        lines.push(`- **Suggested Fix**: ${err.aiDiagnosis.suggestedFix}`);
      }
      lines.push("");
    }
  }

  lines.push(`## AI Agent Activity & Proposed Solutions`);
  if (!payload.aiAgentRuns.length) {
    lines.push("_Belum ada riwayat aktivitas AI Agent._");
  } else {
    for (const run of payload.aiAgentRuns.slice(0, 15)) {
      lines.push(`### ${run.id} · ${run.mode} · ${run.status} (${run.isoTime})`);
      lines.push(`- Actor: @${run.actor} | Model: ${run.model}`);
      lines.push(`- Prompt: ${run.prompt}`);
      lines.push(`- Actions Taken: ${run.actionsTaken.join(" -> ")}`);
      lines.push(`- Diagnosis: ${run.diagnosis}`);
      lines.push(`- Proposed Solution: ${run.proposedSolution}`);
      if (run.sensitiveActionProposed) {
        lines.push(
          `- Sensitive Action Proposed: \`${run.sensitiveActionProposed.actionType}\` (${run.sensitiveActionProposed.riskLevel}) — Masalah: ${run.sensitiveActionProposed.problem} | Solusi: ${run.sensitiveActionProposed.solution} | Dampak: ${run.sensitiveActionProposed.impact}`,
        );
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

export function syncAiHandoffFile(): void {
  try {
    const payload = buildHandoffPayload();
    writeJsonSafe(AI_HANDOFF_JSON_FILE, payload);
  } catch {
    // non-fatal
  }
}
