import { useState, type FormEvent } from "react";
import { ShieldCheck, Send, ArrowLeft, KeyRound, Sun, Moon } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { SessionUser } from "../types";

interface LoginScreenProps {
  onSuccess: (user: SessionUser) => void;
  dark: boolean;
  onToggleTheme: () => void;
}

export function LoginScreen({ onSuccess, dark, onToggleTheme }: LoginScreenProps) {
  const [username, setUsername] = useState("sukmax31");
  const [otpCode, setOtpCode] = useState("");
  const [step, setStep] = useState<"username" | "otp">("username");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        message: string;
        username: string;
        previewOtp?: string;
      }>("/api/auth/request-otp", {
        method: "POST",
        body: JSON.stringify({ username }),
      });
      setUsername(res.username);
      setInfoMessage(res.message);
      setPreviewOtp(res.previewOtp || null);
      if (res.previewOtp) setOtpCode(res.previewOtp);
      setStep("otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim OTP");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: SessionUser }>("/api/auth/verify-otp", {
        method: "POST",
        body: JSON.stringify({ username, code: otpCode }),
      });
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verifikasi OTP gagal");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-8 dark:bg-slate-950">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          <span>PeTIK Bot Portal</span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          <span>{dark ? "Mode Terang" : "Mode Gelap"}</span>
        </button>
      </div>

      <div className="mx-auto my-8 w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Masuk ke Portal PeTIK Bot
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            Autentikasi 2-langkah via Telegram untuk Admin, Dosen, dan Santri / User.
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}

        {step === "username" ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div>
              <label
                htmlFor="otp-username"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Username Telegram, ID Cadangan (user_/ptk_), atau NIM
              </label>
              <input
                id="otp-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="@sukmax31 atau @abdirahman_678"
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-4 w-4" />
              <span>{loading ? "Mengirim OTP..." : "Kirim Kode OTP via Telegram"}</span>
            </button>

            <div className="border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <p className="font-medium text-slate-700 dark:text-slate-300">Akun cepat untuk uji peran:</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <button
                  type="button"
                  onClick={() => setUsername("sukmax31")}
                  className="font-mono text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  @sukmax31
                </button>
                <span aria-hidden="true">·</span>
                <span>Super Admin</span>
                <span aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setUsername("abdirahman_678")}
                  className="font-mono text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  @abdirahman_678
                </button>
                <span aria-hidden="true">·</span>
                <span>Santri</span>
                <span aria-hidden="true">/</span>
                <button
                  type="button"
                  onClick={() => setUsername("ptk_200008")}
                  className="font-mono text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  ptk_200008
                </button>
                <span aria-hidden="true">·</span>
                <span>Cadangan</span>
              </div>
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
              <p>{infoMessage}</p>
              {previewOtp && (
                <p className="mt-1.5 font-mono text-sm font-semibold">
                  Kode OTP Preview: <span className="tabular-nums">{previewOtp}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="otp-code"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Kode OTP 6 Digit untuk {username}
              </label>
              <input
                id="otp-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="123456"
                required
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-center font-mono text-lg font-semibold tracking-widest text-slate-900 tabular-nums focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <KeyRound className="h-4 w-4" />
              <span>{loading ? "Memverifikasi..." : "Verifikasi & Masuk"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep("username");
                setOtpCode("");
                setError("");
                setPreviewOtp(null);
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Ganti akun atau kirim ulang</span>
            </button>
          </form>
        )}
      </div>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-slate-500 dark:text-slate-500">
        Pesantren Teknologi Informasi &amp; Komunikasi (PeTIK) · Portal Bot Telegram
      </footer>
    </div>
  );
}
