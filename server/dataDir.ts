import fs from "fs";
import path from "path";

const BOT_MARKER_FILES = [
  "poin.json",
  "admin.json",
  "nilai_snapshot.json",
  "nilai.json",
  "presensi.json",
  "users.json",
];

function hasBotData(dir: string): boolean {
  return fs.existsSync(dir) && BOT_MARKER_FILES.some((f) => fs.existsSync(path.join(dir, f)));
}

export function resolveDataDir(): string {
  const envDir = (process.env.BOT_DATA_DIR || "").trim();
  const repoDataDir = path.resolve(process.cwd(), "data");
  const botDataDir = path.resolve(process.cwd(), "bot-data");

  if (envDir) {
    const resolvedEnv = path.resolve(process.cwd(), envDir);
    if (hasBotData(resolvedEnv)) {
      return resolvedEnv;
    }
    if (fs.existsSync(resolvedEnv) && !hasBotData(repoDataDir) && !hasBotData(botDataDir)) {
      return resolvedEnv;
    }
  }

  if (hasBotData(repoDataDir)) {
    return repoDataDir;
  }
  if (hasBotData(botDataDir)) {
    return botDataDir;
  }
  if (envDir) {
    return path.resolve(process.cwd(), envDir);
  }
  return botDataDir;
}

export const DATA_DIR = resolveDataDir();
