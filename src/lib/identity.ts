import type { SessionUser } from "../types";

export interface IdentityCandidate {
  username?: string | null;
  backup_id?: string | null;
  no_induk?: string | null;
  chat_id?: number | null;
  id?: number | string | null;
  nama?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  key?: string | null;
}

function cleanHandle(raw?: string | null): string {
  return String(raw || "").replace(/^@/, "").trim().toLowerCase();
}

function normalizeName(raw?: string | null): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function isSelfUsername(currentUser: SessionUser | undefined | null, rawHandle?: string | null): boolean {
  if (!currentUser || !rawHandle) return false;
  const target = cleanHandle(rawHandle);
  if (!target) return false;

  const selfHandles = new Set<string>();
  if (currentUser.username) selfHandles.add(cleanHandle(currentUser.username));
  if (currentUser.backupId) selfHandles.add(cleanHandle(currentUser.backupId));
  if (currentUser.userId) {
    selfHandles.add(`ptk_${currentUser.userId}`);
    selfHandles.add(`user_${currentUser.userId}`);
  }
  return selfHandles.has(target);
}

export function isCurrentUserRecord(
  currentUser: SessionUser | undefined | null,
  record: IdentityCandidate | undefined | null,
): boolean {
  if (!currentUser || !record) return false;

  // 1. Numeric Telegram/Bot User ID match
  if (currentUser.userId) {
    if (record.chat_id && record.chat_id === currentUser.userId) return true;
    if (typeof record.id === "number" && record.id === currentUser.userId) return true;
  }

  // 2. NIM / No. Induk match
  if (currentUser.noInduk && record.no_induk) {
    if (record.no_induk.trim().toLowerCase() === currentUser.noInduk.trim().toLowerCase()) {
      return true;
    }
  }

  // 3. Username / Backup ID / Key match
  if (isSelfUsername(currentUser, record.username)) return true;
  if (isSelfUsername(currentUser, record.backup_id)) return true;
  if (isSelfUsername(currentUser, record.key)) return true;

  // 4. Exact normalized display name fallback when identifiers don't contradict
  const selfName = normalizeName(currentUser.displayName);
  const recordName = normalizeName(
    record.nama || [record.first_name, record.last_name].filter(Boolean).join(" "),
  );
  if (selfName && recordName && selfName === recordName) {
    // Guard against different non-matching no_induk or different explicit username
    if (
      currentUser.noInduk &&
      record.no_induk &&
      record.no_induk.trim().toLowerCase() !== currentUser.noInduk.trim().toLowerCase()
    ) {
      return false;
    }
    if (
      currentUser.username &&
      record.username &&
      cleanHandle(record.username) !== cleanHandle(currentUser.username)
    ) {
      return false;
    }
    return true;
  }

  return false;
}

export function scrollToMarkedElement(elementId: string): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById(elementId);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}
